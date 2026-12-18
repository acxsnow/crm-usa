"""Datos y logo de la empresa en los documentos (pedido del cliente, 17 dic 2026:
el acta decía «Demo Organization» y no tenía logo)."""
import io
import re

from PIL import Image
from sqlalchemy import select

from app.shared.audit_models import AuditEvent
from app.modules.field_ops.models import Attestation
from app.modules.field_ops.service import regenerate_attestation_pdfs
from app.shared.files.storage import absolute_path
from tests.field_helpers import add_equipment_directly, headers_for, ready_to_install_case
from tests.test_attestation_pdf import _texto
from tests.test_billing_pdf import _registries, pdf_text  # noqa: F401  (el fixture autouse del cobro)
from tests.test_billing_claims import _crear, _listo_para_cobrar, _programas
from tests.test_cases_intake import firma_png

API = "/api/v1"


def _png(ancho=2000, alto=1000) -> bytes:
    salida = io.BytesIO()
    Image.new("RGBA", (ancho, alto), (30, 90, 200, 255)).save(salida, format="PNG")
    return salida.getvalue()


def _imagenes(pdf: bytes) -> int:
    return len(re.findall(rb"/Subtype /Image", pdf))


async def _subir_logo(app_client, headers, data: bytes, tipo="image/png"):
    return await app_client.post(f"{API}/organization/logo", files={"file": ("logo.png", data, tipo)},
                                 headers=headers)


async def _datos(app_client, headers, **cambios):
    r = await app_client.patch(f"{API}/organization/settings", json=cambios, headers=headers)
    assert r.status_code == 200, r.text
    return r.json()


async def test_datos_de_la_empresa_se_guardan_limpios_y_el_nombre_es_obligatorio(
        app_client, db, seeded_org, active_admin_user, active_admin_staff_user):
    admin = await headers_for(app_client, active_admin_user.email)
    datos = await _datos(app_client, admin, name="  Delta   HVAC ", primary_address="12707 Foothill Blvd. Unit G, Sylmar, CA 91342",
                         contact_phone="(818) 403-3776", contact_email="office@example.com", license_number=" 1056182 ")
    assert (datos["name"], datos["license_number"], datos["has_logo"]) == ("Delta HVAC", "1056182", False)
    # Vacío = sin dato, salvo el nombre, que no se puede quedar vacío.
    assert (await _datos(app_client, admin, license_number=""))["license_number"] is None
    for vacio in ("", "   ", None):
        r = await app_client.patch(f"{API}/organization/settings", json={"name": vacio}, headers=admin)
        assert r.status_code == 422, (vacio, r.text)
    # La licencia es un dato de la empresa: Administración (sin organization.manage) no la cambia.
    r = await app_client.patch(f"{API}/organization/settings", json={"license_number": "1"},
                               headers=await headers_for(app_client, active_admin_staff_user.email))
    assert r.status_code == 403
    cambios = (await db.execute(select(AuditEvent).where(AuditEvent.action == "organization.settings_updated")
                                )).scalars().all()
    assert any(c.before_data == {"license_number": "1056182"} and c.after_data == {"license_number": None}
               for c in cambios)


async def test_el_logo_se_sube_reducido_y_lo_ve_cualquier_sesion_de_la_empresa(
        app_client, db, seeded_org, active_admin_user, active_technician_user, active_admin_staff_user):
    admin = await headers_for(app_client, active_admin_user.email)
    tecnico = await headers_for(app_client, active_technician_user.email)
    assert (await app_client.get(f"{API}/organization/logo", headers=tecnico)).status_code == 404

    r = await _subir_logo(app_client, admin, _png())
    assert r.status_code == 200, r.text
    assert r.json()["has_logo"] is True
    r = await app_client.get(f"{API}/organization/logo", headers=tecnico)
    assert (r.status_code, r.headers["content-type"]) == (200, "image/png")
    with Image.open(io.BytesIO(r.content)) as img:
        assert max(img.size) == 800

    # Solo quien administra la organización lo cambia o lo quita.
    for quien in (tecnico, await headers_for(app_client, active_admin_staff_user.email)):
        assert (await _subir_logo(app_client, quien, _png())).status_code == 403
        assert (await app_client.delete(f"{API}/organization/logo", headers=quien)).status_code == 403
    # Un archivo que no es imagen no pasa aunque diga ser PNG.
    r = await _subir_logo(app_client, admin, b"esto no es una imagen" * 10)
    assert (r.status_code, r.json()["code"]) == (400, "file_content_mismatch")
    r = await _subir_logo(app_client, admin, b"%PDF-1.4 ...", tipo="application/pdf")
    assert (r.status_code, r.json()["code"]) == (400, "invalid_file_type")

    anterior = (await db.execute(select(AuditEvent).where(AuditEvent.action == "organization.logo_updated"))
                ).scalars().one().after_data["logo_path"]
    r = await app_client.delete(f"{API}/organization/logo", headers=admin)
    assert r.json()["has_logo"] is False
    assert (await app_client.get(f"{API}/organization/logo", headers=tecnico)).status_code == 404
    assert absolute_path(anterior).exists(), "quitar el logo no borra el archivo"


async def test_el_acta_lleva_logo_y_datos_y_las_ya_firmadas_se_regeneran(
        app_client, db, seeded_org, active_admin_user, active_technician_user):
    org_id = seeded_org["org"].id
    _, project = await ready_to_install_case(db, org_id, technician_id=active_technician_user.id)
    await add_equipment_directly(db, project)
    h = await headers_for(app_client, active_technician_user.email)
    base = f"{API}/projects/{project.id}/attestation"
    await app_client.post(f"{base}/technician-sign", json={"signature_base64": firma_png()}, headers=h)
    acta = (await app_client.post(f"{base}/customer-sign",
                                  json={"customer_name": "Marge Simpson", "signature_base64": firma_png()},
                                  headers=h)).json()
    vieja = (await app_client.get(f"{API}/attestations/{acta['id']}/pdf", headers=h)).content
    assert b"Delta HVAC" not in _texto(vieja)
    imagenes_sin_logo = _imagenes(vieja)

    admin = await headers_for(app_client, active_admin_user.email)
    await _datos(app_client, admin, name="Delta HVAC", primary_address="12707 Foothill Blvd. Unit G, Sylmar, CA 91342",
                 contact_phone="(818) 403-3776", license_number="1056182")
    assert (await _subir_logo(app_client, admin, _png())).status_code == 200

    db.expire_all()  # la sesión de la prueba no ve lo que cambió la API (el script usa una nueva)
    # Solo lista: nada cambia.
    filas = await regenerate_attestation_pdfs(db, organization_id=org_id)
    assert [f["resultado"] for f in filas] == ["pending"]
    registro = (await db.execute(select(Attestation).where(Attestation.id == acta["id"]))).scalar_one()
    ruta_vieja = registro.pdf_path
    firmado = registro.customer_signed_at

    filas = await regenerate_attestation_pdfs(db, apply=True, organization_id=org_id)
    assert [f["resultado"] for f in filas] == ["regenerated"], filas
    await db.refresh(registro)
    assert registro.pdf_path != ruta_vieja and absolute_path(ruta_vieja).exists()
    assert registro.customer_signed_at == firmado

    nueva = (await app_client.get(f"{API}/attestations/{acta['id']}/pdf", headers=h)).content
    texto = _texto(nueva)
    for esperado in (b"Delta HVAC", b"Foothill", b"1056182", b"Marge Simpson", project.case_number.encode()):
        assert esperado in texto, esperado
    assert _imagenes(nueva) > imagenes_sin_logo, "falta el logo"
    assert len(re.findall(rb"/Type /Page[^s]", nueva)) == 1, "el acta debe seguir en una hoja"
    assert (await db.execute(select(AuditEvent).where(AuditEvent.action == "attestation.pdf_regenerated"))
            ).scalars().one().before_data == {"pdf_path": ruta_vieja}


async def test_la_factura_lleva_el_logo_salvo_si_factura_otra_entidad(
        app_client, db, seeded_org, active_admin_user, active_admin_staff_user):
    org = seeded_org["org"].id
    admin = await headers_for(app_client, active_admin_user.email)
    await _datos(app_client, admin, license_number="1056182")
    assert (await _subir_logo(app_client, admin, _png())).status_code == 200
    progs = await _programas(db, org)
    _, project = await _listo_para_cobrar(db, org)
    headers = await headers_for(app_client, active_admin_staff_user.email)
    cobro = (await _crear(app_client, headers, project.id, progs["TECH"].id)).json()
    r = await app_client.get(f"{API}/invoices/{cobro['invoice']['id']}/pdf", headers=headers)
    assert r.status_code == 200, r.text
    assert "1056182" in pdf_text(r.content)
    assert _imagenes(r.content) >= 1, "falta el logo"
