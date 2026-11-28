"""Plan de idioma, F4: lo que ve el cliente final y las comunicaciones. El
destinatario define el idioma: usuario interno -> `users.language`; cliente ->
`customers.preferred_language`; sin dato -> el idioma por defecto."""
import json

from sqlalchemy import select

from app.modules.crm import privacy
from app.modules.crm.models import Customer, DataConsent
from app.modules.notifications import campaigns as camp
from app.modules.notifications import email as email_module
from app.modules.notifications import service
from app.modules.notifications.models import Notification, NotificationDelivery
from app.shared.i18n import use_locale
from tests.field_helpers import add_equipment_directly, headers_for, ready_to_install_case
from tests.test_attestation_pdf import _texto
from tests.test_cases_intake import firma_png
from tests.test_notifications import ORG_EVENT, _avisos, _caso

EN_HEADERS = {"Accept-Language": "en"}
ES_HEADERS = {"Accept-Language": "es"}


# --- Correo ---------------------------------------------------------------

def test_los_cinco_correos_salen_en_ingles_y_en_espanol():
    ctx = {"project_title": "Roof job", "signing_link": "https://x/sign", "expires_at": "2026-12-01",
           "quote_number": "Q-1", "company": "Acme", "customer_name": "Ned", "total": "$100.00",
           "quote_link": "https://x/q", "valid_until": None, "invite_link": "https://x/i", "reset_link": "https://x/r"}
    esperado = {
        "customer_signature_request": ("Signature needed for your job", "Sign here: https://x/sign"),
        "quote_link": ("Estimate Q-1 from Acme", "no expiration date"),
        "account_invitation": ("Invitation to your account", "https://x/i"),
        "password_reset_request": ("Reset your password", "https://x/r"),
        "password_changed": ("Your password was updated", "contact your administrator"),
    }
    for plantilla, (asunto_en, trozo_en) in esperado.items():
        asunto, cuerpo = email_module._render_template(plantilla, ctx, "en")
        assert asunto == asunto_en and trozo_en in cuerpo
        asunto_es, cuerpo_es = email_module._render_template(plantilla, ctx, "es")
        assert asunto_es != asunto_en and cuerpo_es != cuerpo
    assert email_module._render_template("quote_link", ctx, "es")[0] == "Cotización Q-1 de Acme"
    # Sin dato de idioma, el correo sale en el idioma activo (el de la petición o el por defecto).
    with use_locale("en"):
        assert email_module._render_template("password_changed", {})[0] == "Your password was updated"


# --- Acta en PDF -----------------------------------------------------------

async def _acta(app_client, db, seeded_org, tecnico, idioma):
    _, project = await ready_to_install_case(db, seeded_org["org"].id, technician_id=tecnico.id)
    await add_equipment_directly(db, project)
    cliente = await db.get(Customer, project.customer_id)
    cliente.preferred_language = idioma
    await db.commit()
    h = await headers_for(app_client, "tech@acme-demo.com")
    base = f"/api/v1/projects/{project.id}/attestation"
    await app_client.post(f"{base}/technician-sign", json={"signature_base64": firma_png()}, headers=h)
    acta = (await app_client.post(f"{base}/customer-sign",
                                  json={"customer_name": "Marge Simpson", "signature_base64": firma_png()}, headers=h)).json()
    return _texto((await app_client.get(f"/api/v1/attestations/{acta['id']}/pdf", headers=h)).content)


async def test_el_acta_sale_en_el_idioma_del_cliente(app_client, db, seeded_org, active_technician_user):
    texto = await _acta(app_client, db, seeded_org, active_technician_user, "en")
    assert b"Customer signature" in texto and b"Installation Completion Certificate" in texto
    assert b"Firma del cliente" not in texto


async def test_el_acta_en_espanol_si_el_cliente_lo_prefiere(app_client, db, seeded_org, active_technician_user):
    texto = await _acta(app_client, db, seeded_org, active_technician_user, "es")
    assert b"Firma del cliente" in texto and b"Customer signature" not in texto


# --- Aviso de privacidad ---------------------------------------------------

async def test_el_aviso_de_privacidad_respeta_el_idioma(app_client):
    en = (await app_client.get("/api/v1/privacy/consent-notice", headers=EN_HEADERS)).json()
    es = (await app_client.get("/api/v1/privacy/consent-notice", headers=ES_HEADERS)).json()
    assert (en["language"], es["language"]) == ("en", "es")
    assert en["title"] == "Personal Data Processing Authorization"
    assert "California, Arizona or Nevada" in en["body"] and "seven (7) years" in en["body"]
    assert "California, Arizona o Nevada" in es["body"]
    assert en["version"] == es["version"] == privacy.DOCUMENT_VERSION
    # Mismos siete puntos en los dos idiomas.
    assert [l[:2] for l in en["body"].split("\n\n")[1:]] == [l[:2] for l in es["body"].split("\n\n")[1:]]


async def test_la_constancia_guarda_el_idioma_y_el_texto_que_vio_el_cliente(app_client, active_admin_user, db):
    h = {**await headers_for(app_client, "admin@acme-demo.com"), **EN_HEADERS}
    r = await app_client.post("/api/v1/customers", json={"legal_name": "Ned", "data_consent_accepted": True}, headers=h)
    assert r.status_code == 201, r.text
    r = await app_client.post("/api/v1/customers", json={"legal_name": "Flanders", "data_consent_accepted": True},
                              headers={**h, **ES_HEADERS})
    assert r.status_code == 201, r.text
    filas = {c.customer_name: c for c in (await db.execute(select(DataConsent))).scalars()}
    assert filas["Ned"].document_language == "en" and filas["Ned"].document_text == privacy.notice("en")["body"]
    assert filas["Flanders"].document_language == "es" and filas["Flanders"].document_text == privacy.DOCUMENT_BODY


# --- Idioma preferido del cliente ------------------------------------------

async def test_el_cliente_acepta_y_devuelve_preferred_language(app_client, active_admin_user):
    h = await headers_for(app_client, "admin@acme-demo.com")
    c = (await app_client.post("/api/v1/customers", json={"legal_name": "Ned", "data_consent_accepted": True,
                                                         "preferred_language": "es"}, headers=h)).json()
    assert c["preferred_language"] == "es"
    r = await app_client.patch(f"/api/v1/customers/{c['id']}", json={"preferred_language": "en"}, headers=h)
    assert r.status_code == 200 and r.json()["preferred_language"] == "en"  # no pide el aviso de datos
    assert (await app_client.patch(f"/api/v1/customers/{c['id']}", json={"preferred_language": "fr"}, headers=h)).status_code == 422
    sin = (await app_client.post("/api/v1/customers", json={"legal_name": "Otro", "data_consent_accepted": True}, headers=h)).json()
    assert sin["preferred_language"] == "en"


# --- Avisos de notificación -------------------------------------------------

async def _devuelto(db, seeded_org, vendedor):
    org = seeded_org["org"].id
    case = await _caso(db, org, vendedor.id)
    case.stage_reason = "Falta la foto"
    await db.commit()
    await service.process_event(db, "case.substatus_changed", ORG_EVENT(org, case_id=str(case.id), substatus="returned"))
    return case, (await _avisos(db, vendedor.id))[0]


async def test_el_aviso_se_crea_en_el_idioma_de_quien_lo_recibe(db, seeded_org, active_salesperson_user):
    active_salesperson_user.language = "en"
    await db.commit()
    case, aviso = await _devuelto(db, seeded_org, active_salesperson_user)
    assert aviso.title == f"Project sent back: {case.case_number}"
    assert aviso.body.startswith("Office staff sent back the project for") and "Fix it and submit it again." in aviso.body
    envio = (await db.execute(select(NotificationDelivery).where(NotificationDelivery.notification_id == aviso.id))).scalars().one()
    assert envio.channel == "email" and envio.subject == aviso.title and "Open it in PAP.CRM:" in envio.body


async def test_el_aviso_en_espanol_si_el_usuario_lo_prefiere(db, seeded_org, active_salesperson_user):
    active_salesperson_user.language = "es"
    await db.commit()
    case, aviso = await _devuelto(db, seeded_org, active_salesperson_user)
    assert aviso.title == f"Expediente devuelto: {case.case_number}"
    envio = (await db.execute(select(NotificationDelivery).where(NotificationDelivery.notification_id == aviso.id))).scalars().one()
    assert "Ábrelo en PAP.CRM:" in envio.body


async def test_la_plantilla_editada_vale_solo_para_su_idioma(app_client, db, seeded_org, active_admin_user, active_salesperson_user):
    h = await headers_for(app_client, "admin@acme-demo.com")
    r = await app_client.put("/api/v1/notifications/templates/case.returned/in_app?language=es", headers=h,
                             json={"subject": "Corrige {{expediente}}", "body": "Motivo: {{motivo}}"})
    assert r.status_code == 200 and r.json()["language"] == "es"
    # La lista en inglés sigue mostrando el texto de fábrica; la de español, el editado.
    en = {t["code"]: t for t in (await app_client.get("/api/v1/notifications/templates?language=en", headers={**h, **EN_HEADERS})).json()}
    es = {t["code"]: t for t in (await app_client.get("/api/v1/notifications/templates?language=es", headers=h)).json()}
    assert en["case.returned"]["channels"]["in_app"]["customized"] is False
    assert en["case.returned"]["label"] == "Project sent back to the sales rep"
    assert es["case.returned"]["channels"]["in_app"]["subject"] == "Corrige {{expediente}}"
    # Quien recibe en inglés no usa la plantilla en español: le llega la de fábrica traducida.
    active_salesperson_user.language = "en"
    await db.commit()
    case, aviso = await _devuelto(db, seeded_org, active_salesperson_user)
    assert aviso.title == f"Project sent back: {case.case_number}"
    assert (await app_client.put("/api/v1/notifications/templates/case.returned/in_app?language=fr", headers=h,
                                 json={"body": "x"})).status_code == 400
    assert (await db.execute(select(Notification).where(Notification.user_id == active_salesperson_user.id))).scalars().all()


# --- Campañas: baja ---------------------------------------------------------

def test_la_linea_de_baja_sale_en_el_idioma_del_contacto():
    assert camp.with_footer("Offer.", "en") == "Offer. Reply STOP to opt out."
    assert camp.with_footer("Oferta.", "es") == f"Oferta. {camp.OPT_OUT_FOOTER}"
    assert camp.with_footer("Offer. Reply STOP to opt out") == "Offer. Reply STOP to opt out"
    # Sin dato, el idioma por defecto, no el de quien arma la campaña.
    with use_locale("es"):
        assert camp.with_footer("Oferta.") == f"Oferta. {camp.OPT_OUT_FOOTER}"  # en pruebas el defecto es es


async def test_la_pagina_de_baja_va_en_el_idioma_del_navegador(app_client):
    en = await app_client.get("/api/v1/unsubscribe/token-cualquiera-12345", headers=EN_HEADERS)
    es = await app_client.get("/api/v1/unsubscribe/token-cualquiera-12345", headers=ES_HEADERS)
    assert 'lang="en"' in en.text and "Yes, unsubscribe me" in en.text
    assert 'lang="es"' in es.text and "Sí, darme de baja" in es.text
    malo = await app_client.post("/api/v1/unsubscribe/no-existe-este-token-xx", headers=EN_HEADERS)
    assert malo.status_code == 404 and "Invalid link" in malo.text


def test_el_pie_del_correo_de_campana_va_en_el_idioma_del_contacto():
    from app.modules.notifications import marketing_email

    en = marketing_email.build_message(to="a@b.com", subject="Hi", body="Offer", unsubscribe_token="tok", language="en")
    es = marketing_email.build_message(to="a@b.com", subject="Hi", body="Oferta", unsubscribe_token="tok", language="es")
    assert "Unsubscribe" in en.get_body(("html",)).get_content() and "You are receiving this email" in en.get_body(("plain",)).get_content()
    assert "Darme de baja" in es.get_body(("html",)).get_content()


# --- Catálogo ---------------------------------------------------------------

def test_los_avisos_de_fabrica_estan_traducidos():
    from app.modules.notifications.catalog import NOTICES, default_text

    with use_locale("en"):
        for code in NOTICES:
            asunto, cuerpo = default_text(code, "email")
            assert asunto and cuerpo
            assert not any(c in (asunto + cuerpo) for c in "áéíóúñ¿¡"), code
    with use_locale("es"):
        assert default_text("case.approved", "sms") == ("", "Expediente aprobado: {{expediente}}")


def test_el_catalogo_json_es_valido():
    from tests.test_i18n_catalog import APP

    json.loads((APP / "locales" / "en.json").read_text(encoding="utf-8"))


# --- Cobro: correo y SMS al cliente ------------------------------------------

async def _cobro(app_client, monkeypatch, idioma):
    from app.modules.notifications import email as correo
    from app.modules.notifications import sms

    enviados = {}

    async def fake_email(*, to, subject, body):
        enviados["email"] = (subject, body)

    async def fake_sms(*, to, message, custom=None):
        enviados["sms"] = message

    monkeypatch.setattr(correo, "send_text_email", fake_email)
    monkeypatch.setattr(sms, "send_sms", fake_sms)
    h = await headers_for(app_client, "admin@acme-demo.com")
    c = (await app_client.post("/api/v1/customers", json={
        "legal_name": "Dueña", "email": "d@example.com", "main_phone": "+16025550101", "data_consent_accepted": True,
        "preferred_language": idioma}, headers=h)).json()
    p = await app_client.post("/api/v1/projects", json={"customer_id": c["id"], "title": "Cambio de AC"}, headers=h)
    inv = (await app_client.post("/api/v1/invoices", json={"project_id": p.json()["id"], "amount": 1500}, headers=h)).json()
    r = await app_client.post(f"/api/v1/invoices/{inv['id']}/payment-links", headers=h,
                              json={"send_email": True, "send_sms": True})
    assert r.status_code == 201, r.text
    return inv, enviados


async def test_el_cobro_le_llega_al_cliente_en_su_idioma(app_client, active_admin_user, monkeypatch):
    from app.core.config import get_settings

    monkeypatch.setattr(get_settings(), "FRONTEND_APP_URL", "https://app.example.com")
    inv, en = await _cobro(app_client, monkeypatch, "en")
    asunto, cuerpo = en["email"]
    assert f"invoice {inv['invoice_number']}" in asunto and "is sending you invoice" in cuerpo
    assert "Pay here: https://app.example.com/pagar/" in en["sms"]
    inv, es = await _cobro(app_client, monkeypatch, "es")
    assert "te envía la factura" in es["email"][1] and "Paga aquí:" in es["sms"]


async def test_plaid_se_abre_en_el_idioma_del_usuario(monkeypatch):
    import uuid
    from types import SimpleNamespace

    from app.modules.payments import bankfeed, providers

    cuerpos = []

    async def falso(path, cuerpo):
        cuerpos.append(cuerpo)
        return {"link_token": "link-1"}

    monkeypatch.setattr(providers, "plaid_request", falso)
    await bankfeed.link_token(uuid.uuid4(), SimpleNamespace(language="en"))
    await bankfeed.link_token(uuid.uuid4(), SimpleNamespace(language="es"))
    assert [c["language"] for c in cuerpos] == ["en", "es"]
