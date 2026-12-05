"""Foto de referencia de los artículos de bodega (4 dic 2026). Sin red real:
Openverse y la descarga van con httpx simulado."""
import uuid

import httpx
import pytest
from sqlalchemy import select

from app.core.config import get_settings
from app.modules.warehouse import image_search as search
from app.modules.warehouse import service as wh
from app.modules.warehouse.models import WarehouseItem
from app.shared.files import storage
from tests.field_helpers import headers_for, jpeg_bytes

API = "/api/v1"


@pytest.fixture(autouse=True)
def _sin_cola(monkeypatch):
    """Nada de Celery/Redis en las pruebas: se anotan los encolados."""
    llamadas = []
    monkeypatch.setattr(wh, "enqueue_item_image_fetch",
                        lambda org, item_id, force=False: llamadas.append((str(item_id), force)))
    return llamadas


@pytest.fixture
async def h(app_client, active_admin_user):
    return await headers_for(app_client, active_admin_user.email)


async def _item(app_client, h, **extra) -> dict:
    body = {"name": "Termostato", "sku": "TH-1", "brand": "Honeywell", "manufacturer_part": "TH4110U2005",
            "category": "parts", "unit": "unit", "unit_cost": "10.00", **extra}
    r = await app_client.post(f"{API}/warehouse/items", json=body, headers=h)
    assert r.status_code == 201, r.text
    return r.json()


def _files():
    return {"file": ("foto.jpg", jpeg_bytes(), "image/jpeg")}


async def _upload(app_client, h, item_id):
    return await app_client.post(f"{API}/warehouse/items/{item_id}/image", files=_files(), headers=h)


def _existe(db_path: str) -> bool:
    return storage.absolute_path(db_path).exists()


async def test_por_defecto_sin_foto(app_client, h, _sin_cola):
    item = await _item(app_client, h)
    assert item["has_image"] is False and item["image_status"] == "none" and item["image_url"] is None
    assert "image_path" not in item
    assert _sin_cola and _sin_cola[0][1] is False  # crear encola la búsqueda


async def test_subir_reemplazar_y_quitar(app_client, h, db):
    item = await _item(app_client, h)
    r = await _upload(app_client, h, item["id"])
    assert r.status_code == 200, r.text
    out = r.json()
    assert out["image_status"] == "manual" and out["has_image"] is True
    assert out["image_url"] == f"/warehouse/items/{item['id']}/image" and out["image_license"] is None
    fila = (await db.execute(select(WarehouseItem).where(WarehouseItem.id == uuid.UUID(item["id"])))).scalar_one()
    primera = fila.image_path
    assert _existe(primera)

    r = await _upload(app_client, h, item["id"])  # reemplazar
    await db.refresh(fila)
    assert r.status_code == 200 and fila.image_path != primera
    assert not _existe(primera) and _existe(fila.image_path)

    segunda = fila.image_path
    r = await app_client.delete(f"{API}/warehouse/items/{item['id']}/image", headers=h)
    assert r.status_code == 200
    assert r.json()["has_image"] is False and r.json()["image_status"] == "manual"
    assert not _existe(segunda)
    r = await app_client.get(f"{API}/warehouse/items/{item['id']}/image", headers=h)
    assert r.status_code == 404


async def test_get_imagen_200_y_tipo_invalido(app_client, h):
    item = await _item(app_client, h)
    assert (await app_client.get(f"{API}/warehouse/items/{item['id']}/image", headers=h)).status_code == 404
    await _upload(app_client, h, item["id"])
    r = await app_client.get(f"{API}/warehouse/items/{item['id']}/image", headers=h)
    assert r.status_code == 200 and r.headers["content-type"] == "image/jpeg"
    r = await app_client.post(f"{API}/warehouse/items/{item['id']}/image", headers=h,
                              files={"file": ("x.jpg", b"%PDF-1.4 hola", "image/jpeg")})
    assert r.status_code == 400 and r.json()["code"] == "item_image_type_not_allowed", r.text


async def test_otra_organizacion_404(app_client, h, second_org_admin_user):
    item = await _item(app_client, h)
    await _upload(app_client, h, item["id"])
    h2 = await headers_for(app_client, second_org_admin_user.email)
    assert (await app_client.get(f"{API}/warehouse/items/{item['id']}/image", headers=h2)).status_code == 404
    assert (await _upload(app_client, h2, item["id"])).status_code == 404
    assert (await app_client.delete(f"{API}/warehouse/items/{item['id']}/image", headers=h2)).status_code == 404


async def test_sin_permiso_manage_403(app_client, h, active_technician_user):
    item = await _item(app_client, h)
    ht = await headers_for(app_client, active_technician_user.email)
    assert (await _upload(app_client, ht, item["id"])).status_code == 403
    assert (await app_client.delete(f"{API}/warehouse/items/{item['id']}/image", headers=ht)).status_code == 403
    assert (await app_client.post(f"{API}/warehouse/items/{item['id']}/image/fetch", headers=ht)).status_code == 403
    assert (await app_client.post(f"{API}/warehouse/items/backfill-images", headers=ht)).status_code == 403


def test_query_solo_campos_de_catalogo():
    item = WarehouseItem(name="Termostato", brand="Honeywell", manufacturer_part="TH4110U2005",
                         sku="SECRETO", supplier_name="Proveedor X", notes="Casa de Juan Pérez", unit_cost=5)
    q = search.build_query(item)
    assert q == "Termostato Honeywell TH4110U2005"
    assert "SECRETO" not in q and "Juan" not in q and "Proveedor" not in q


def _mock_httpx(monkeypatch, handler):
    real = httpx.AsyncClient
    monkeypatch.setattr(search.httpx, "AsyncClient",
                        lambda **kw: real(transport=httpx.MockTransport(handler), **kw))


async def test_search_image_params_y_resultado(monkeypatch):
    vistos = []

    def handler(req: httpx.Request):
        vistos.append(req)
        return httpx.Response(200, json={"results": [
            {"thumbnail": "https://img.test/t.jpg", "foreign_landing_url": "https://img.test/p",
             "license": "cc0", "attribution": "x"}]})

    _mock_httpx(monkeypatch, handler)
    r = await search.search_image("Termostato Honeywell")
    assert r == {"image_url": "https://img.test/t.jpg", "foreign_landing_url": "https://img.test/p",
                 "license": "cc0", "attribution": "x"}
    p = vistos[0].url.params
    assert p["license"] == "cc0,pdm" == get_settings().WAREHOUSE_IMAGE_LICENSES
    assert p["q"] == "Termostato Honeywell" and "Authorization" not in vistos[0].headers


@pytest.mark.parametrize("respuesta", [
    lambda req: httpx.Response(429), lambda req: httpx.Response(500),
    lambda req: httpx.Response(200, json={"results": []}),
])
async def test_search_image_sin_resultado(monkeypatch, respuesta):
    _mock_httpx(monkeypatch, respuesta)
    assert await search.search_image("algo") is None


async def test_search_image_timeout(monkeypatch):
    def handler(req):
        raise httpx.ConnectTimeout("lento")

    _mock_httpx(monkeypatch, handler)
    assert await search.search_image("algo") is None


async def test_fetch_vacio_failed_y_exitoso(app_client, h, db, active_admin_user, monkeypatch):
    item = await _item(app_client, h)
    org, iid = active_admin_user.organization_id, uuid.UUID(item["id"])

    async def nada(q):
        return None

    monkeypatch.setattr(search, "search_image", nada)
    assert await wh.fetch_item_image(db, org, iid) == "failed"

    async def algo(q):
        return {"image_url": "https://img.test/t.jpg", "foreign_landing_url": "https://img.test/p",
                "license": "cc0", "attribution": None}

    async def bajar(url, max_kb=None):
        return search.shrink_image(jpeg_bytes())

    monkeypatch.setattr(search, "search_image", algo)
    monkeypatch.setattr(search, "download_image", bajar)
    assert await wh.fetch_item_image(db, org, iid) == "found"
    fila = (await db.execute(select(WarehouseItem).where(WarehouseItem.id == iid))).scalar_one()
    assert fila.image_license == "cc0" and fila.image_path and _existe(fila.image_path)


async def test_fetch_idempotente_no_pisa_manual(app_client, h, db, active_admin_user, monkeypatch):
    item = await _item(app_client, h)
    org, iid = active_admin_user.organization_id, uuid.UUID(item["id"])
    await _upload(app_client, h, item["id"])
    llamadas = []

    async def algo(q):
        llamadas.append(q)
        return {"image_url": "https://img.test/t.jpg", "foreign_landing_url": None, "license": "pdm",
                "attribution": None}

    async def bajar(url, max_kb=None):
        return search.shrink_image(jpeg_bytes())

    monkeypatch.setattr(search, "search_image", algo)
    monkeypatch.setattr(search, "download_image", bajar)
    assert await wh.fetch_item_image(db, org, iid) == "manual" and not llamadas
    # «Quitar foto» a propósito: tampoco se repone sola.
    await app_client.delete(f"{API}/warehouse/items/{item['id']}/image", headers=h)
    assert await wh.fetch_item_image(db, org, iid) == "manual" and not llamadas
    assert await wh.fetch_item_image(db, org, iid, force=True) == "found" and len(llamadas) == 1


async def test_update_encola_solo_si_cambia_nombre_y_no_es_manual(app_client, h, _sin_cola):
    item = await _item(app_client, h)
    _sin_cola.clear()
    body = {"name": "Termostato", "sku": "TH-1", "brand": "Honeywell", "manufacturer_part": "TH4110U2005",
            "category": "parts", "unit": "unit", "unit_cost": "11.00"}
    assert (await app_client.put(f"{API}/warehouse/items/{item['id']}", json=body, headers=h)).status_code == 200
    assert not _sin_cola
    body["name"] = "Termostato digital"
    assert (await app_client.put(f"{API}/warehouse/items/{item['id']}", json=body, headers=h)).status_code == 200
    assert len(_sin_cola) == 1
    await _upload(app_client, h, item["id"])
    _sin_cola.clear()
    body["name"] = "Otro nombre"
    await app_client.put(f"{API}/warehouse/items/{item['id']}", json=body, headers=h)
    assert not _sin_cola


def test_url_segura_solo_openverse_https(monkeypatch):
    # DNS simulado: api.openverse.org resuelve a IP pública; el resto no se consulta.
    monkeypatch.setattr(search.socket, "getaddrinfo",
                        lambda host, port, **kw: [(2, 1, 6, "", ("151.101.0.1", 443))])
    assert search._url_is_safe("https://api.openverse.org/v1/images/x/thumb/") is True
    # Host ajeno (posible SSRF a servicio interno) -> rechazado
    assert search._url_is_safe("https://169.254.169.254/latest/meta-data/") is False
    assert search._url_is_safe("https://evil.test/a.jpg") is False
    # HTTP sin cifrar -> rechazado
    assert search._url_is_safe("http://api.openverse.org/x.jpg") is False


def test_url_segura_rechaza_ip_privada(monkeypatch):
    # Aunque el host esté permitido, si resuelve a IP privada/local -> rechazado
    monkeypatch.setattr(search.socket, "getaddrinfo",
                        lambda host, port, **kw: [(2, 1, 6, "", ("127.0.0.1", 443))])
    assert search._url_is_safe("https://api.openverse.org/x.jpg") is False


def test_shrink_rechaza_bomba_descompresion(monkeypatch):
    from PIL import Image

    class _Fake:
        width = 100_000
        height = 100_000  # 10.000 MP, muy por encima del tope
        def load(self):  # no debe llegar aquí
            raise AssertionError("load() no debe ejecutarse con imagen gigante")
    monkeypatch.setattr(Image, "open", lambda *a, **kw: _Fake())
    assert search.shrink_image(b"loquesea") is None
