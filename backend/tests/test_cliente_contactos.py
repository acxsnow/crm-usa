"""Hasta 4 correos y 3 teléfonos por cliente (pedido del cliente, 17 dic 2026):
el principal más 3 correos y 2 teléfonos adicionales. Son datos personales
(piden la autorización de datos al cambiarlos), se buscan como el principal y
nunca se ven desde otra organización."""
from sqlalchemy import select

from app.modules.crm.models import DataConsent
from tests.field_helpers import headers_for

API = "/api/v1"


async def _crear(app_client, h, **datos):
    return await app_client.post(f"{API}/customers", headers=h,
                                 json={"legal_name": "Jesus Ruiz", "data_consent_accepted": True, **datos})


async def test_se_guardan_limpios_y_con_tope(app_client, active_admin_user):
    h = await headers_for(app_client, active_admin_user.email)
    r = await _crear(app_client, h, email="jesus@example.com", main_phone="(818) 555-0100",
                     extra_emails=["  trabajo@example.com ", "", "TRABAJO@example.com", "hija@example.com"],
                     extra_phones=["(818) 555-0101", "818 555 0101", "  "])
    assert r.status_code == 201, r.text
    cliente = r.json()
    # Sin vacíos ni repetidos (el correo sin importar mayúsculas, el teléfono por sus dígitos).
    assert cliente["extra_emails"] == ["trabajo@example.com", "hija@example.com"]
    assert cliente["extra_phones"] == ["(818) 555-0101"]

    for cuerpo in ({"extra_emails": ["a@x.co", "b@x.co", "c@x.co", "d@x.co"]},    # 5 correos en total
                   {"extra_phones": ["1", "2", "3"]},                             # 4 teléfonos en total
                   {"extra_emails": ["no-es-un-correo"]}):
        r = await _crear(app_client, h, **cuerpo)
        assert r.status_code == 422, (cuerpo, r.text)

    # Un cliente sin adicionales queda igual que antes (columnas vacías).
    r = await _crear(app_client, h)
    assert (r.json()["extra_emails"], r.json()["extra_phones"]) == (None, None)


async def test_cambiarlos_pide_la_autorizacion_de_datos(app_client, db, active_admin_user):
    h = await headers_for(app_client, active_admin_user.email)
    cliente = (await _crear(app_client, h)).json()
    url = f"{API}/customers/{cliente['id']}"
    r = await app_client.patch(url, json={"extra_phones": ["(818) 555-0199"]}, headers=h)
    assert (r.status_code, r.json()["code"]) == (400, "consent_required")
    r = await app_client.patch(url, json={"extra_phones": ["(818) 555-0199"], "extra_emails": ["otro@example.com"],
                                          "data_consent_accepted": True}, headers=h)
    assert r.status_code == 200, r.text
    assert r.json()["extra_phones"] == ["(818) 555-0199"]
    constancia = (await db.execute(select(DataConsent).where(DataConsent.customer_id == cliente["id"])
                                   .order_by(DataConsent.accepted_at.desc()))).scalars().first()
    assert constancia.contact_snapshot["extra_phones"] == ["(818) 555-0199"]
    # Vaciar la lista deja al cliente sin adicionales.
    r = await app_client.patch(url, json={"extra_phones": [], "data_consent_accepted": True}, headers=h)
    assert r.json()["extra_phones"] is None and r.json()["extra_emails"] == ["otro@example.com"]


async def test_se_buscan_por_los_adicionales_y_no_desde_otra_organizacion(
        app_client, active_admin_user, second_org_admin_user):
    h = await headers_for(app_client, active_admin_user.email)
    await _crear(app_client, h, extra_emails=["oficina.ruiz@example.com"], extra_phones=["(818) 403-9911"])
    for q in ("oficina.ruiz", "403-9911"):
        r = await app_client.get(f"{API}/customers", params={"q": q}, headers=h)
        assert [c["legal_name"] for c in r.json()] == ["Jesus Ruiz"], q
        grupos = {g["key"]: g for g in (await app_client.get(f"{API}/search", params={"q": q}, headers=h)).json()["groups"]}
        assert [x["title"] for x in grupos["customers"]["results"]] == ["Jesus Ruiz"], q

    otros = await headers_for(app_client, "admin@otra-demo.com")
    assert (await app_client.get(f"{API}/customers", params={"q": "oficina.ruiz"}, headers=otros)).json() == []
    grupos = {g["key"]: g for g in (await app_client.get(f"{API}/search", params={"q": "oficina.ruiz"},
                                                         headers=otros)).json()["groups"]}
    assert not grupos.get("customers", {}).get("results")
