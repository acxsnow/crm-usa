"""Bodega: inactivar en vez de borrar, avisar al volver a crear un inactivo y la
limpieza de lo que no tiene existencias (pedido del cliente, 30 nov 2026)."""
import uuid

import pytest
from sqlalchemy import select

from app.modules.warehouse import client_catalog
from app.modules.warehouse.item_status import purge_plan, purge_unused
from app.modules.warehouse.models import WarehouseItem
from tests.field_helpers import headers_for

API = "/api/v1"


@pytest.fixture
async def h(app_client, active_admin_user):
    return await headers_for(app_client, active_admin_user.email)


async def _item(app_client, h, nombre="Capacitor 45/5", sku="CAP-455") -> dict:
    r = await app_client.post(f"{API}/warehouse/items", json={
        "name": nombre, "sku": sku, "category": "parts", "unit": "unit", "unit_cost": "10.00"}, headers=h)
    assert r.status_code == 201, r.text
    return r.json()


async def _mover(app_client, h, item_id, tipo, cantidad):
    if tipo == "salida":  # a mano no hay salidas: se deja en cero con un ajuste
        tipo, cantidad, extra = "ajuste", f"-{cantidad}", {"reason": "damaged"}
    else:
        extra = {}
    r = await app_client.post(f"{API}/warehouse/movements", json={
        "item_id": item_id, "movement_type": tipo, "quantity": cantidad, **extra}, headers=h)
    assert r.status_code == 201, r.text


async def test_con_existencias_no_se_inactiva_y_sin_ellas_si(app_client, h):
    item = await _item(app_client, h)
    await _mover(app_client, h, item["id"], "entrada", "5")
    r = await app_client.post(f"{API}/warehouse/items/{item['id']}/deactivate", headers=h)
    assert r.status_code == 409 and r.json()["code"] == "item_has_stock", r.text
    # Tampoco por el formulario de edición (la casilla «Activo»).
    r = await app_client.put(f"{API}/warehouse/items/{item['id']}", json={
        "name": item["name"], "sku": item["sku"], "category": "parts", "unit": "unit",
        "unit_cost": "10.00", "active": False}, headers=h)
    assert r.status_code == 409 and r.json()["code"] == "item_has_stock", r.text

    await _mover(app_client, h, item["id"], "salida", "5")
    r = await app_client.post(f"{API}/warehouse/items/{item['id']}/deactivate", headers=h)
    assert r.status_code == 200 and r.json()["active"] is False, r.text
    activos = (await app_client.get(f"{API}/warehouse/items", params={"active": True}, headers=h)).json()
    assert item["id"] not in [i["id"] for i in activos]
    r = await app_client.post(f"{API}/warehouse/items/{item['id']}/activate", headers=h)
    assert r.status_code == 200 and r.json()["active"] is True


async def test_volver_a_crear_un_inactivo_avisa_en_vez_de_duplicar(app_client, h):
    item = await _item(app_client, h, nombre="Filtro 20x25", sku="F-2025")
    await app_client.post(f"{API}/warehouse/items/{item['id']}/deactivate", headers=h)

    # Por código o por nombre (sin importar mayúsculas ni espacios), la pantalla lo encuentra.
    for params in ({"sku": "F-2025", "name": "otro"}, {"name": "  filtro   20X25 "}):
        r = await app_client.get(f"{API}/warehouse/items/inactive-match", params=params, headers=h)
        assert r.status_code == 200 and r.json()["item"]["id"] == item["id"], (params, r.text)
    r = await app_client.get(f"{API}/warehouse/items/inactive-match", params={"name": "Nada parecido"}, headers=h)
    assert r.json()["item"] is None

    # Si igual intentan crearlo con el mismo código, el servidor lo dice claro.
    r = await app_client.post(f"{API}/warehouse/items", json={
        "name": "Filtro 20x25", "sku": "F-2025", "category": "parts", "unit": "unit", "unit_cost": "1"}, headers=h)
    assert r.status_code == 409 and r.json()["code"] == "inactive_item_exists", r.text


async def test_otro_rol_ni_otra_organizacion_lo_tocan(app_client, h, db, active_admin_user):
    item = await _item(app_client, h, sku="X-1")
    r = await app_client.post(f"{API}/warehouse/items/{item['id']}/deactivate")
    assert r.status_code == 401
    # Un artículo de otra organización responde 404.
    otro = WarehouseItem(organization_id=uuid.uuid4(), name="Ajeno", category="parts", unit="unit")
    db.add(otro)
    await db.commit()
    r = await app_client.post(f"{API}/warehouse/items/{otro.id}/deactivate", headers=h)
    assert r.status_code == 404


async def test_limpieza_borra_lo_que_no_tiene_nada_e_inactiva_lo_que_tiene_historial(app_client, h, db, active_admin_user):
    org = active_admin_user.organization_id
    nunca = await _item(app_client, h, nombre="Creado por error", sku="ERR-1")
    usado = await _item(app_client, h, nombre="Se gastó todo", sku="USADO-1")
    await _mover(app_client, h, usado["id"], "entrada", "3")
    await _mover(app_client, h, usado["id"], "salida", "3")
    con = await _item(app_client, h, nombre="Hay en bodega", sku="HAY-1")
    await _mover(app_client, h, con["id"], "entrada", "2")

    plan = await purge_plan(db, org)
    assert [i.sku for i in plan["delete"]] == ["ERR-1"]
    assert [i.sku for i, _ in plan["deactivate"]] == ["USADO-1"]
    r = await purge_unused(db, organization_id=org, user=active_admin_user, plan=plan)
    assert r == {"deleted": 1, "deactivated": 1}

    db.expire_all()
    quedan = {i.sku: i.active for i in (await db.execute(
        select(WarehouseItem).where(WarehouseItem.organization_id == org))).scalars()}
    assert "ERR-1" not in quedan and quedan["USADO-1"] is False and quedan["HAY-1"] is True
    # Lo que no tiene existencias pero sí historial sigue mostrando sus movimientos.
    movs = (await app_client.get(f"{API}/warehouse/movements", params={"item_id": usado["id"]}, headers=h)).json()
    assert len(movs) == 2


async def test_el_catalogo_del_arranque_no_revive_lo_borrado(db, active_admin_user):
    org = active_admin_user.organization_id
    await client_catalog.apply(db, organization_id=org, user=active_admin_user)
    total = len(client_catalog._filas())
    plan = await purge_plan(db, org)
    await purge_unused(db, organization_id=org, user=active_admin_user, plan=plan)
    borrados = len(plan["delete"])
    assert borrados > 0
    r = await client_catalog.apply(db, organization_id=org, user=active_admin_user)
    assert r["items_created"] == 0
    db.expire_all()
    quedan = (await db.execute(select(WarehouseItem).where(WarehouseItem.organization_id == org))).scalars().all()
    assert len(quedan) == total - borrados
