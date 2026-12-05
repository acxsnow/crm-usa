"""Foto de referencia de un artículo de bodega: búsqueda en Openverse, descarga
y reducción a miniatura.

Solo se guarda una miniatura (máx. 400 px de lado y WAREHOUSE_IMAGE_MAX_KB), no
el original. Licencias: por defecto solo CC0 y dominio público (`cc0,pdm`), que
no exigen mostrar atribución.
"""
import io

import httpx
import structlog

from app.core.config import get_settings

logger = structlog.get_logger(__name__)

OPENVERSE_URL = "https://api.openverse.org/v1/images/"
MAX_SIDE = 400
MAX_DOWNLOAD_BYTES = 8 * 1024 * 1024
TIMEOUT = httpx.Timeout(8.0, connect=4.0)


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
    try:
        img = Image.open(io.BytesIO(data))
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
    """Baja la imagen (con tope de bytes) y la devuelve ya reducida, o None."""
    if not url.lower().startswith(("http://", "https://")):
        return None
    try:
        async with httpx.AsyncClient(timeout=TIMEOUT, follow_redirects=True) as client:
            async with client.stream("GET", url, headers=_headers()) as r:
                if r.status_code != 200:
                    return None
                partes, total = [], 0
                async for parte in r.aiter_bytes():
                    total += len(parte)
                    if total > MAX_DOWNLOAD_BYTES:
                        return None
                    partes.append(parte)
    except httpx.HTTPError as exc:
        logger.info("warehouse.image_download_error", error=type(exc).__name__)
        return None
    return shrink_image(b"".join(partes), max_kb)
