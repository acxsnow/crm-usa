"""Foto de referencia de un artículo de bodega: búsqueda en Openverse, descarga
y reducción a miniatura.

Solo se guarda una miniatura (máx. 400 px de lado y WAREHOUSE_IMAGE_MAX_KB), no
el original. Licencias: por defecto solo CC0 y dominio público (`cc0,pdm`), que
no exigen mostrar atribución.
"""
import io
import ipaddress
import socket
from urllib.parse import urlparse

import httpx
import structlog

from app.core.config import get_settings

logger = structlog.get_logger(__name__)

OPENVERSE_URL = "https://api.openverse.org/v1/images/"
# Antifalsificación de petición del lado del servidor (SSRF): solo se descarga
# del propio host de Openverse (la miniatura), por HTTPS, y se rechaza cualquier
# IP privada/local tanto antes de conectar como en cada redirección.
ALLOWED_IMAGE_HOSTS = {"api.openverse.org"}
MAX_REDIRECTS = 3
MAX_SIDE = 400
MAX_DOWNLOAD_BYTES = 8 * 1024 * 1024
MAX_IMAGE_PIXELS = 40_000_000  # ~40 MP: frena bombas de descompresión
TIMEOUT = httpx.Timeout(8.0, connect=4.0)


def _url_is_safe(url: str) -> bool:
    """HTTPS, host permitido de Openverse y que NO resuelva a una IP privada/local."""
    try:
        p = urlparse(url)
    except ValueError:
        return False
    if p.scheme != "https" or not p.hostname:
        return False
    if p.hostname not in ALLOWED_IMAGE_HOSTS:
        return False
    try:
        infos = socket.getaddrinfo(p.hostname, p.port or 443, proto=socket.IPPROTO_TCP)
    except socket.gaierror:
        return False
    for info in infos:
        ip = ipaddress.ip_address(info[4][0])
        if ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_reserved or ip.is_multicast:
            return False
    return True


def build_query(item) -> str:
    """El texto de búsqueda sale SOLO de nombre, marca y número del fabricante.
    Privacidad: nunca se manda a un servicio externo nada de clientes,
    proyectos, direcciones, costos ni notas."""
    partes = [item.name, item.brand, item.manufacturer_part]
    return " ".join(p.strip() for p in partes if p and p.strip())


def _headers() -> dict:
    return {"User-Agent": "crm-usa-warehouse/1.0"}


def _auth_headers_token(token: str | None) -> dict:
    return {**_headers(), **({"Authorization": f"Bearer {token}"} if token else {})}


async def _bearer_token(client: httpx.AsyncClient) -> str | None:
    """Token de Openverse solo si hay credenciales configuradas (opcional)."""
    cfg = get_settings()
    if not (cfg.OPENVERSE_CLIENT_ID and cfg.OPENVERSE_CLIENT_SECRET):
        return None
    try:
        r = await client.post("https://api.openverse.org/v1/auth_tokens/token/", data={
            "grant_type": "client_credentials", "client_id": cfg.OPENVERSE_CLIENT_ID,
            "client_secret": cfg.OPENVERSE_CLIENT_SECRET}, headers=_headers())
        return r.json().get("access_token") if r.status_code == 200 else None
    except (httpx.HTTPError, ValueError):
        return None


async def search_image(query: str) -> dict | None:
    """Primer resultado utilizable o None (sin consulta, 429, error de red o sin resultados)."""
    if not query.strip():
        return None
    licencias = get_settings().WAREHOUSE_IMAGE_LICENSES
    params = {"q": query, "license": licencias, "page_size": 5}
    try:
        async with httpx.AsyncClient(timeout=TIMEOUT) as client:
            token = await _bearer_token(client)
            r = await client.get(OPENVERSE_URL, params=params, headers=_auth_headers_token(token))
            if r.status_code != 200:
                logger.info("warehouse.image_search_status", status=r.status_code)
                return None
            resultados = r.json().get("results") or []
    except (httpx.HTTPError, ValueError) as exc:
        logger.info("warehouse.image_search_error", error=type(exc).__name__)
        return None
    for res in resultados:
        url = res.get("thumbnail") or res.get("url")
        if not url:
            continue
        return {"image_url": url, "foreign_landing_url": res.get("foreign_landing_url"),
                "license": (res.get("license") or "")[:40] or None, "attribution": res.get("attribution")}
    return None


def shrink_image(data: bytes, max_kb: int | None = None) -> bytes | None:
    """Reduce a JPEG de máx. 400 px de lado y <= max_kb. None si no es una imagen válida."""
    from PIL import Image, UnidentifiedImageError

    tope = (max_kb or get_settings().WAREHOUSE_IMAGE_MAX_KB) * 1024
    Image.MAX_IMAGE_PIXELS = MAX_IMAGE_PIXELS
    try:
        img = Image.open(io.BytesIO(data))
        if img.width * img.height > MAX_IMAGE_PIXELS:  # antes de load(): bomba de descompresión
            return None
        img.draft("RGB", (MAX_SIDE, MAX_SIDE))
        img.load()
    except (UnidentifiedImageError, OSError, ValueError, Image.DecompressionBombError):
        return None
    if img.mode in ("RGBA", "LA", "P"):
        img = img.convert("RGBA")
        fondo = Image.new("RGB", img.size, (255, 255, 255))
        fondo.paste(img, mask=img.split()[-1])
        img = fondo
    else:
        img = img.convert("RGB")
    img.thumbnail((MAX_SIDE, MAX_SIDE))
    calidad, salida = 85, b""
    while calidad >= 40:
        buf = io.BytesIO()
        img.save(buf, format="JPEG", quality=calidad, optimize=True)
        salida = buf.getvalue()
        if len(salida) <= tope:
            return salida
        calidad -= 15
    lado = MAX_SIDE
    while lado > 100:  # último recurso: achicar más hasta que quepa
        lado = int(lado * 0.75)
        img.thumbnail((lado, lado))
        buf = io.BytesIO()
        img.save(buf, format="JPEG", quality=40, optimize=True)
        salida = buf.getvalue()
        if len(salida) <= tope:
            return salida
    return None


async def download_image(url: str, max_kb: int | None = None) -> bytes | None:
    """Baja la imagen (con tope de bytes) y la devuelve ya reducida, o None.

    Solo del host de Openverse, por HTTPS, validando la IP antes de conectar y
    en cada redirección (no se sigue a ciegas): defensa contra SSRF."""
    actual = url
    try:
        async with httpx.AsyncClient(timeout=TIMEOUT, follow_redirects=False) as client:
            for _ in range(MAX_REDIRECTS + 1):
                if not _url_is_safe(actual):
                    return None
                async with client.stream("GET", actual, headers=_headers()) as r:
                    if r.status_code in (301, 302, 303, 307, 308):
                        destino = r.headers.get("location")
                        if not destino:
                            return None
                        actual = httpx.URL(actual).join(destino).__str__()
                        continue
                    if r.status_code != 200:
                        return None
                    partes, total = [], 0
                    async for parte in r.aiter_bytes():
                        total += len(parte)
                        if total > MAX_DOWNLOAD_BYTES:
                            return None
                        partes.append(parte)
                    return shrink_image(b"".join(partes), max_kb)
            return None  # demasiadas redirecciones
    except httpx.HTTPError as exc:
        logger.info("warehouse.image_download_error", error=type(exc).__name__)
        return None
