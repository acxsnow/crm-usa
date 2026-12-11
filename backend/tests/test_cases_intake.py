"""Módulo 2: el vendedor en la puerta (spec `2026-10-04-modulo-2-vendedor-design.md`).

Con el formulario real de TECH Clean (plantilla del módulo 1)."""
import base64
import io

import pytest
from PIL import Image, ImageDraw
from sqlalchemy import func, select

from app.modules.cases import stages
from app.modules.cases.models import CaseStepSubmission
from app.modules.crm.models import Customer
from app.modules.field_ops import case_hooks
from app.modules.programs import service as programs
from app.shared import events as domain_events
from tests.field_helpers import headers_for, jpeg_bytes


@pytest.fixture(autouse=True)
def _clean_registries():
    yield
    stages.clear_guards()
    stages.clear_effects()
    case_hooks._reset_for_tests()
    domain_events.clear_subscribers()


PUERTA = {"address_street": "1200 W Sunrise Dr", "address_unit": "Spc 14", "address_city": "San Fernando",
          "address_state": "CA", "address_zip": "91340", "latitude": 34.28, "longitude": -118.44}


def firma_png() -> str:
    img = Image.new("RGB", (300, 100), "white")
    ImageDraw.Draw(img).line([(10, 80), (90, 20), (180, 70), (290, 15)], fill="black", width=4)
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return "data:image/png;base64," + base64.b64encode(buf.getvalue()).decode()


async def _tech(db, org_id):
    await programs.install_defaults(db, organization_id=org_id)
    return next(p for p in await programs.list_programs(db, organization_id=org_id) if p.code == "TECH_CLEAN_CA")


async def _abrir(app_client, headers, program_id=None, **extra):
    r = await app_client.post("/api/v1/visits", json={**PUERTA, "result": "opened",
                                                     **({"program_id": str(program_id)} if program_id else {}),
                                                     **extra}, headers=headers)
    assert r.status_code == 201, r.text
    return r.json()


async def _subir(app_client, headers, case_id, key, data=None, mime="image/jpeg", name="foto.jpg"):
    r = await app_client.post(f"/api/v1/cases/{case_id}/files", data={"field_key": key, "latitude": "34.28",
                                                                     "longitude": "-118.44"},
                              files={"file": (name, data or jpeg_bytes(), mime)}, headers=headers)
    assert r.status_code == 201, r.text
    return r.json()["id"]


async def _llenar_todo(app_client, headers, case_id):
    """Llena el formulario de TECH completo, como lo haría el vendedor."""
    paso = lambda code, answers: app_client.put(f"/api/v1/cases/{case_id}/steps/{code}",
                                                json={"answers": answers}, headers=headers)
    id_foto = await _subir(app_client, headers, case_id, "customer.id_photo")
    r = await paso("customer", {"customer.full_name": "Marge Simpson", "customer.phone": "(818) 555-0101",
                                "customer.email": "marge@example.com", "customer.address_street": PUERTA["address_street"],
                                "home.unit_number": "Spc 14", "customer.address_city": "San Fernando",
                                "customer.address_state": "CA", "customer.address_zip": "91340",
                                "customer.id_photo": id_foto})
    assert r.status_code == 200, r.text
    assert (await paso("home", {"home.is_homeowner": "yes", "home.residence_type": "mobile_home"})).status_code == 200
    doc = await _subir(app_client, headers, case_id, "eligibility.benefit_document")
    assert (await paso("eligibility", {"eligibility.programs_tech": ["care"],
                                       "eligibility.benefit_document": doc})).status_code == 200
    assert (await paso("technical", {"tech.panel_amperage": "200", "tech.existing_hvac": "none", "home.bedrooms": 2,
                                     "tech.induction_cooktop": "no", "tech.water_heater": "gas",
                                     "tech.heating": "gas_furnace"})).status_code == 200
    docs = {}
    for key in ("docs.electric_bill", "docs.panel_photo", "docs.mobile_home_title_or_decal"):
        docs[key] = await _subir(app_client, headers, case_id, key)
    assert (await paso("documents", docs)).status_code == 200
    assert (await paso("internal", {"internal.result": "preapproved"})).status_code == 200
    r = await app_client.post(f"/api/v1/cases/{case_id}/terms-acceptance",
                              json={"customer_name": "Marge Simpson", "signature": firma_png()}, headers=headers)
    assert r.status_code == 201, r.text


# ---------------------------------------------------------------------------
# Visitas (D2.1)
# ---------------------------------------------------------------------------

async def test_a_door_that_does_not_open_is_still_a_case(app_client, active_salesperson_user):
    headers = await headers_for(app_client, "vendedor@acme-demo.com")
    r = await app_client.post("/api/v1/visits", json={**PUERTA, "result": "no_contact"}, headers=headers)
    assert r.status_code == 201
    assert (r.json()["outcome"], r.json()["case"]["stage_code"]) == ("created", "no_contact")


async def test_cancelar_registro_exige_y_guarda_el_motivo(app_client, db, active_salesperson_user):
    headers = await headers_for(app_client, "vendedor@acme-demo.com")
    sin_motivo = await app_client.post("/api/v1/visits", json={**PUERTA, "result": "cancelled"}, headers=headers)
    assert (sin_motivo.status_code, sin_motivo.json()["code"]) == (400, "cancel_reason_required")

    r = await app_client.post("/api/v1/visits", json={**PUERTA, "result": "cancelled",
                                                       "notes": "El cliente no desea continuar"}, headers=headers)
    assert r.status_code == 201, r.text
    assert r.json()["case"]["stage_code"] == "not_interested"
    assert r.json()["case"]["stage_reason"] == "El cliente no desea continuar"

    visitas = (await app_client.get(f"/api/v1/cases/{r.json()['case']['id']}/visits", headers=headers)).json()
    assert visitas[0]["result"] == "cancelled"
    assert visitas[0]["notes"] == "El cliente no desea continuar"

    otra_puerta = {**PUERTA, "address_street": "1210 W Sunrise Dr", "result": "opened"}
    abierta = await app_client.post("/api/v1/visits", json=otra_puerta, headers=headers)
    assert abierta.status_code == 201
    cancelada = await app_client.post("/api/v1/visits", json={**otra_puerta, "result": "cancelled",
                                                                "notes": "Se arrepintió después de abrir"}, headers=headers)
    assert cancelada.status_code == 201
    assert cancelada.json()["case"]["stage_code"] == "not_interested"


async def test_the_same_door_reuses_its_case_and_reopens_it(app_client, db, active_salesperson_user):
    headers = await headers_for(app_client, "vendedor@acme-demo.com")
    primera = (await app_client.post("/api/v1/visits", json={**PUERTA, "result": "no_contact"}, headers=headers)).json()
    # Misma puerta escrita distinto.
    otra = {**PUERTA, "address_street": "1200 w sunrise dr.", "result": "opened"}
    segunda = (await app_client.post("/api/v1/visits", json=otra, headers=headers)).json()
    assert segunda["case"]["id"] == primera["case"]["id"]
    assert (segunda["outcome"], segunda["case"]["stage_code"]) == ("reopened", "new_prospect")
    visitas = (await app_client.get(f"/api/v1/cases/{primera['case']['id']}/visits", headers=headers)).json()
    assert [v["result"] for v in visitas] == ["no_contact", "opened"]


async def test_the_salesperson_picks_the_program_and_its_published_version(app_client, db, seeded_org,
                                                                          active_salesperson_user):
    tech = await _tech(db, seeded_org["org"].id)
    headers = await headers_for(app_client, "vendedor@acme-demo.com")
    caso = (await _abrir(app_client, headers, tech.id))["case"]
    form = (await app_client.get(f"/api/v1/cases/{caso['id']}/form", headers=headers)).json()
    assert [s["code"] for s in form["definition"]["steps"]][:2] == ["customer", "home"]
    assert form["terms"]["version"] == "2026.1" and form["editable"] is True
    assert form["evaluation"]["can_submit"] is False


# ---------------------------------------------------------------------------
# Formulario (D2.2, D2.3)
# ---------------------------------------------------------------------------

async def test_answers_are_immutable_and_the_latest_wins(app_client, db, seeded_org, active_salesperson_user):
    tech = await _tech(db, seeded_org["org"].id)
    headers = await headers_for(app_client, "vendedor@acme-demo.com")
    caso = (await _abrir(app_client, headers, tech.id))["case"]
    url = f"/api/v1/cases/{caso['id']}/steps/home"
    await app_client.put(url, json={"answers": {"home.is_homeowner": "no"}}, headers=headers)
    r = await app_client.put(url, json={"answers": {"home.is_homeowner": "yes", "home.residence_type": "condominium"}},
                             headers=headers)
    assert r.json()["answers"]["home.is_homeowner"] == "yes"
    total = (await db.execute(select(func.count()).select_from(CaseStepSubmission)
                              .where(CaseStepSubmission.step_code == "home"))).scalar_one()
    assert total == 2


async def test_bad_values_and_foreign_keys_are_rejected(app_client, db, seeded_org, active_salesperson_user):
    tech = await _tech(db, seeded_org["org"].id)
    headers = await headers_for(app_client, "vendedor@acme-demo.com")
    caso = (await _abrir(app_client, headers, tech.id))["case"]
    r = await app_client.put(f"/api/v1/cases/{caso['id']}/steps/customer",
                             json={"answers": {"customer.email": "marge@", "customer.address_zip": "913"}}, headers=headers)
    assert r.status_code == 400 and "correo" in r.json()["detail"] and "ZIP" in r.json()["detail"]
    r = await app_client.put(f"/api/v1/cases/{caso['id']}/steps/customer",
                             json={"answers": {"home.gas_type": "natural_gas"}}, headers=headers)
    assert r.status_code == 400


async def test_customer_data_goes_to_a_real_customer_reusing_the_phone(app_client, db, seeded_org,
                                                                       active_salesperson_user):
    org = seeded_org["org"].id
    tech = await _tech(db, org)
    db.add(Customer(organization_id=org, legal_name="Marjorie Simpson", main_phone="+1 818-555-0101"))
    await db.commit()
    headers = await headers_for(app_client, "vendedor@acme-demo.com")
    caso = (await _abrir(app_client, headers, tech.id))["case"]
    r = await app_client.put(f"/api/v1/cases/{caso['id']}/steps/customer", json={"answers": {
        "customer.full_name": "Marge Simpson", "customer.phone": "(818) 555-0101",
        "customer.address_street": "1200 W Sunrise Dr", "customer.address_city": "San Fernando"}}, headers=headers)
    assert r.status_code == 200, r.text
    clientes = (await db.execute(select(Customer).where(Customer.organization_id == org))).scalars().all()
    assert len(clientes) == 1 and r.json()["case"]["customer_id"] == str(clientes[0].id)


# ---------------------------------------------------------------------------
# Archivos (D2.5)
# ---------------------------------------------------------------------------

async def test_files_are_checked_and_watermarked(app_client, db, seeded_org, active_salesperson_user):
    tech = await _tech(db, seeded_org["org"].id)
    headers = await headers_for(app_client, "vendedor@acme-demo.com")
    caso = (await _abrir(app_client, headers, tech.id))["case"]
    r = await app_client.post(f"/api/v1/cases/{caso['id']}/files", data={"field_key": "docs.panel_photo"},
                              files={"file": ("virus.exe", b"MZ...", "application/octet-stream")}, headers=headers)
    assert r.status_code == 400
    r = await app_client.post(f"/api/v1/cases/{caso['id']}/files", data={"field_key": "home.notes"},
                              files={"file": ("f.jpg", jpeg_bytes(), "image/jpeg")}, headers=headers)
    assert r.status_code == 400
    r = await app_client.post(f"/api/v1/cases/{caso['id']}/files", data={"field_key": "docs.panel_photo"},
                              files={"file": ("panel.jpg", jpeg_bytes(), "image/jpeg")}, headers=headers)
    assert r.status_code == 201 and r.json()["watermarked"] is True
    # Un archivo de otro campo no se puede usar como respuesta.
    r = await app_client.put(f"/api/v1/cases/{caso['id']}/steps/documents",
                             json={"answers": {"docs.electric_bill": r.json()["id"]}}, headers=headers)
    assert r.status_code == 400


async def test_additional_photos_accepts_several_and_single_fields_stay_scalar(
        app_client, db, seeded_org, active_salesperson_user):
    from app.modules.cases.models import CaseFile
    from app.modules.programs.engine import evaluate

    tech = await _tech(db, seeded_org["org"].id)
    headers = await headers_for(app_client, "vendedor@acme-demo.com")
    caso = (await _abrir(app_client, headers, tech.id))["case"]
    cid = caso["id"]
    paso = lambda answers: app_client.put(f"/api/v1/cases/{cid}/steps/documents", json={"answers": answers},
                                          headers=headers)
    form = (await app_client.get(f"/api/v1/cases/{cid}/form", headers=headers)).json()
    campo = next(f for st in form["definition"]["steps"] for f in st["fields"] if f["key"] == "docs.additional_photos")
    assert campo["multiple"] is True and campo["max_files"] == 10
    panel = next(f for st in form["definition"]["steps"] for f in st["fields"] if f["key"] == "docs.panel_photo")
    assert panel["multiple"] is False

    a = await _subir(app_client, headers, cid, "docs.additional_photos")
    b = await _subir(app_client, headers, cid, "docs.additional_photos")
    r = await paso({"docs.additional_photos": [a, b]})
    assert r.status_code == 200, r.text
    form = (await app_client.get(f"/api/v1/cases/{cid}/form", headers=headers)).json()
    assert form["answers"]["docs.additional_photos"] == [a, b]
    # Evaluación con campo requerido: lista con >=1 completa, vacía falta.
    req = {**campo, "requirement": "required"}
    definicion = {"steps": [{"code": "documents", "title": "Docs", "fields": [req]}]}
    ev = evaluate(definicion, {"docs.additional_photos": [a]})
    assert not ev["missing"]
    assert evaluate(definicion, {"docs.additional_photos": []})["missing"]
    # Un id ajeno al campo se rechaza; un escalar en campo múltiple se normaliza a lista de uno.
    otro = await _subir(app_client, headers, cid, "docs.panel_photo")
    assert (await paso({"docs.additional_photos": [a, otro]})).status_code == 400
    assert (await paso({"docs.additional_photos": b})).status_code == 200
    # Campo simple: sigue con escalar.
    assert (await paso({"docs.panel_photo": otro})).status_code == 200
    form = (await app_client.get(f"/api/v1/cases/{cid}/form", headers=headers)).json()
    assert form["answers"]["docs.panel_photo"] == otro

    # Tope por campo: la 11ª foto se rechaza.
    ids = [a, b]
    for _ in range(9):
        ids.append(await _subir(app_client, headers, cid, "docs.additional_photos"))
    assert len(ids) == 11
    r = await paso({"docs.additional_photos": ids})
    assert r.status_code == 400 and r.json()["code"] == "too_many_field_files"
    assert (await paso({"docs.additional_photos": ids[:10]})).status_code == 200

    # Borrar un archivo: el DELETE quita la fila y luego el paso se guarda sin ese id.
    r = await app_client.delete(f"/api/v1/cases/{cid}/files/{ids[0]}", headers=headers)
    assert r.status_code == 204, r.text
    assert await db.get(CaseFile, __import__("uuid").UUID(ids[0])) is None
    assert (await app_client.delete(f"/api/v1/cases/{cid}/files/{ids[0]}", headers=headers)).status_code == 404
    assert (await paso({"docs.additional_photos": ids[1:10]})).status_code == 200
    # Con el id borrado, el paso ya no lo acepta.
    assert (await paso({"docs.additional_photos": ids[:10]})).status_code == 400


async def test_attach_imported_file_appends_to_a_multiple_field(app_client, db, seeded_org, active_salesperson_user):
    import uuid

    from app.modules.cases.models import CaseFile

    tech = await _tech(db, seeded_org["org"].id)
    headers = await headers_for(app_client, "vendedor@acme-demo.com")
    caso = (await _abrir(app_client, headers, tech.id))["case"]
    cid = caso["id"]
    a = await _subir(app_client, headers, cid, "docs.additional_photos")
    r = await app_client.put(f"/api/v1/cases/{cid}/steps/documents",
                             json={"answers": {"docs.additional_photos": [a]}}, headers=headers)
    assert r.status_code == 200, r.text
    original = CaseFile(organization_id=seeded_org["org"].id, case_id=uuid.UUID(cid), field_key="companycam_photo",
                        file_path="cases/x/foto.jpg", original_filename="foto.jpg", mime_type="image/jpeg",
                        size_bytes=10)
    db.add(original)
    await db.commit()
    r = await app_client.post(f"/api/v1/cases/{cid}/imported-files/{original.id}/attach",
                              json={"field_key": "docs.additional_photos"}, headers=headers)
    assert r.status_code == 201, r.text
    form = (await app_client.get(f"/api/v1/cases/{cid}/form", headers=headers)).json()
    assert form["answers"]["docs.additional_photos"] == [a, r.json()["id"]]


# ---------------------------------------------------------------------------
# Términos, firma y envío (D2.6, D2.7)
# ---------------------------------------------------------------------------

async def test_an_incomplete_case_cannot_be_submitted_and_says_what_is_missing(app_client, db, seeded_org,
                                                                                active_salesperson_user):
    tech = await _tech(db, seeded_org["org"].id)
    headers = await headers_for(app_client, "vendedor@acme-demo.com")
    caso = (await _abrir(app_client, headers, tech.id))["case"]
    r = await app_client.post(f"/api/v1/cases/{caso['id']}/submit", headers=headers)
    assert r.status_code == 400
    assert "Nombre completo" in r.json()["detail"] and "Firma del cliente" in r.json()["detail"]


async def test_an_empty_signature_is_rejected(app_client, db, seeded_org, active_salesperson_user):
    tech = await _tech(db, seeded_org["org"].id)
    headers = await headers_for(app_client, "vendedor@acme-demo.com")
    caso = (await _abrir(app_client, headers, tech.id))["case"]
    r = await app_client.post(f"/api/v1/cases/{caso['id']}/terms-acceptance",
                              json={"customer_name": "Marge", "signature": "data:image/png;base64,AAAA"}, headers=headers)
    assert r.status_code == 400


async def test_the_full_door_to_review_flow(app_client, db, seeded_org, active_salesperson_user,
                                            active_admin_staff_user):
    eventos = []
    domain_events.subscribe("case.submitted", lambda n, p: eventos.append(p["resubmitted"]))
    tech = await _tech(db, seeded_org["org"].id)
    headers = await headers_for(app_client, "vendedor@acme-demo.com")
    caso = (await _abrir(app_client, headers, tech.id))["case"]
    await _llenar_todo(app_client, headers, caso["id"])

    form = (await app_client.get(f"/api/v1/cases/{caso['id']}/form", headers=headers)).json()
    assert form["evaluation"]["can_submit"] is True, form["evaluation"]["missing"]
    assert form["acceptance"]["terms_version"] == "2026.1"
    r = await app_client.post(f"/api/v1/cases/{caso['id']}/submit", headers=headers)
    assert r.status_code == 200, r.text
    assert (r.json()["stage_code"], r.json()["substatus_code"]) == ("pending_approval", "pending_review")
    assert eventos == [False]
    # Enviado ya no se edita.
    r = await app_client.put(f"/api/v1/cases/{caso['id']}/steps/home",
                             json={"answers": {"home.is_homeowner": "no"}}, headers=headers)
    assert r.status_code == 409

    # Administración lo devuelve; el vendedor corrige y reenvía.
    admin = await headers_for(app_client, active_admin_staff_user.email)
    r = await app_client.post(f"/api/v1/cases/{caso['id']}/substatus",
                              json={"substatus": "returned", "reason": "Falta el número de habitaciones correcto"},
                              headers=admin)
    assert r.status_code == 200, r.text
    r = await app_client.put(f"/api/v1/cases/{caso['id']}/steps/technical",
                             json={"answers": {"home.bedrooms": 3}}, headers=headers)
    assert r.status_code == 200
    r = await app_client.post(f"/api/v1/cases/{caso['id']}/submit", headers=headers)
    assert (r.json()["stage_code"], r.json()["substatus_code"]) == ("pending_approval", "pending_review")
    assert eventos == [False, True]


# ---------------------------------------------------------------------------
# Dueño, aislamiento y tablero
# ---------------------------------------------------------------------------

async def test_another_salesperson_cannot_see_or_fill_my_case(app_client, db, seeded_org, active_salesperson_user):
    from tests.conftest import _make_role_user

    tech = await _tech(db, seeded_org["org"].id)
    await _make_role_user(db, seeded_org, role_code="salesperson", email="vendedor2@acme-demo.com", full_name="Otro")
    headers = await headers_for(app_client, "vendedor@acme-demo.com")
    caso = (await _abrir(app_client, headers, tech.id))["case"]
    otro = await headers_for(app_client, "vendedor2@acme-demo.com")
    assert (await app_client.get(f"/api/v1/cases/{caso['id']}/form", headers=otro)).status_code == 404
    r = await app_client.put(f"/api/v1/cases/{caso['id']}/steps/home",
                             json={"answers": {"home.is_homeowner": "yes"}}, headers=otro)
    assert r.status_code == 404
    # Tocar la misma puerta no le roba el expediente.
    r = await app_client.post("/api/v1/visits", json={**PUERTA, "result": "opened"}, headers=otro)
    assert r.status_code == 409


async def test_the_board_groups_by_stage_and_hides_early_closes(app_client, db, seeded_org, active_salesperson_user):
    tech = await _tech(db, seeded_org["org"].id)
    headers = await headers_for(app_client, "vendedor@acme-demo.com")
    await _abrir(app_client, headers, tech.id)
    await app_client.post("/api/v1/visits", json={**PUERTA, "address_unit": "Spc 15", "result": "not_interested"},
                          headers=headers)
    columnas = {c["code"]: c for c in (await app_client.get("/api/v1/case-board", headers=headers)).json()}
    assert "not_interested" not in columnas
    assert columnas["new_prospect"]["count"] == 1
    assert columnas["new_prospect"]["cases"][0]["program_name"] == "TECH Clean California"
    todas = {c["code"]: c for c in (await app_client.get("/api/v1/case-board?include_early_closes=true",
                                                         headers=headers)).json()}
    assert todas["not_interested"]["count"] == 1


async def test_returning_is_for_administration_not_the_salesperson(app_client, db, seeded_org, active_salesperson_user):
    tech = await _tech(db, seeded_org["org"].id)
    headers = await headers_for(app_client, "vendedor@acme-demo.com")
    caso = (await _abrir(app_client, headers, tech.id))["case"]
    await _llenar_todo(app_client, headers, caso["id"])
    await app_client.post(f"/api/v1/cases/{caso['id']}/submit", headers=headers)
    r = await app_client.post(f"/api/v1/cases/{caso['id']}/substatus", json={"substatus": "returned"}, headers=headers)
    assert r.status_code == 403


async def test_the_signature_image_can_be_seen_after_signing(app_client, db, seeded_org, active_salesperson_user):
    tech = await _tech(db, seeded_org["org"].id)
    headers = await headers_for(app_client, "vendedor@acme-demo.com")
    caso = (await _abrir(app_client, headers, tech.id))["case"]
    url = f"/api/v1/cases/{caso['id']}/terms-acceptance/signature"
    assert (await app_client.get(url, headers=headers)).status_code == 404
    await app_client.post(f"/api/v1/cases/{caso['id']}/terms-acceptance",
                          json={"customer_name": "Marge Simpson", "signature": firma_png()}, headers=headers)
    r = await app_client.get(url, headers=headers)
    assert r.status_code == 200 and r.content[:4] == b"\x89PNG"


async def test_my_day_shows_only_my_cases_even_for_an_admin(app_client, db, seeded_org, active_salesperson_user,
                                                            active_admin_user):
    tech = await _tech(db, seeded_org["org"].id)
    await _abrir(app_client, await headers_for(app_client, "vendedor@acme-demo.com"), tech.id)
    admin = await headers_for(app_client, "admin@acme-demo.com")
    todos = {c["code"]: c["count"] for c in (await app_client.get("/api/v1/case-board", headers=admin)).json()}
    mios = {c["code"]: c["count"] for c in (await app_client.get("/api/v1/case-board?mine=true", headers=admin)).json()}
    assert (todos["new_prospect"], mios["new_prospect"]) == (1, 0)


async def test_a_phone_alone_does_not_overwrite_another_customer(app_client, db, seeded_org, active_salesperson_user):
    org_id = seeded_org["org"].id
    ajeno = Customer(organization_id=org_id, legal_name="Ned Flanders", main_phone="(818) 555-0101")
    db.add(ajeno)
    await db.commit()
    tech = await _tech(db, org_id)
    headers = await headers_for(app_client, "vendedor@acme-demo.com")
    caso = (await _abrir(app_client, headers, tech.id))["case"]
    r = await app_client.put(f"/api/v1/cases/{caso['id']}/steps/customer", headers=headers, json={"answers": {
        "customer.full_name": "Marge Simpson", "customer.phone": "(818) 555-0101"}})
    assert r.status_code == 200, r.text
    # Se enlaza por teléfono (no duplica), pero no le cambia el nombre.
    assert r.json()["case"]["customer_id"] == str(ajeno.id)
    await db.refresh(ajeno)
    assert ajeno.legal_name == "Ned Flanders"


async def test_without_zones_every_published_program_is_an_option(app_client, db, seeded_org, active_salesperson_user,
                                                                   active_admin_user):
    await _tech(db, seeded_org["org"].id)
    for email in ("vendedor@acme-demo.com", "admin@acme-demo.com"):
        r = (await app_client.get("/api/v1/me/program-options", headers=await headers_for(app_client, email))).json()
        assert r["assigned"] is False
        assert {o["program"]["code"] for o in r["options"]} >= {"TECH_CLEAN_CA", "AZ_EFFICIENCY"}


async def test_the_board_brings_only_the_latest_of_each_stage_but_the_real_total(
    app_client, db, seeded_org, active_salesperson_user
):
    """La base recorta por etapa (antes se cargaban todos los expedientes en
    memoria): cada columna trae sus más recientes y el total real."""
    from app.modules.cases import intake as intake_mod

    tech = await _tech(db, seeded_org["org"].id)
    headers = await headers_for(app_client, "vendedor@acme-demo.com")
    for unidad in ("Spc 1", "Spc 2", "Spc 3"):
        await app_client.post("/api/v1/visits", json={**PUERTA, "address_unit": unidad, "program_id": str(tech.id),
                                                       "result": "opened"}, headers=headers)
    columnas = {c["code"]: c for c in await intake_mod.board(db, organization_id=seeded_org["org"].id,
                                                             user=active_salesperson_user, limit_per_stage=2)}
    assert columnas["new_prospect"]["count"] == 3
    assert len(columnas["new_prospect"]["cases"]) == 2


async def test_see_more_brings_the_next_batch_of_one_column(app_client, db, seeded_org, active_salesperson_user):
    """«Ver más»: la siguiente tanda de una sola columna, sin repetir ni saltar."""
    tech = await _tech(db, seeded_org["org"].id)
    headers = await headers_for(app_client, "vendedor@acme-demo.com")
    for unidad in ("Spc 1", "Spc 2", "Spc 3", "Spc 4", "Spc 5"):
        await app_client.post("/api/v1/visits", json={**PUERTA, "address_unit": unidad, "program_id": str(tech.id),
                                                       "result": "opened"}, headers=headers)
    primera = {c["code"]: c for c in (await app_client.get("/api/v1/case-board?limit=2", headers=headers)).json()}
    assert primera["new_prospect"]["count"] == 5 and len(primera["new_prospect"]["cases"]) == 2
    vistos = [x["id"] for x in primera["new_prospect"]["cases"]]
    for offset in (2, 4):
        r = await app_client.get(f"/api/v1/case-board?limit=2&stage=new_prospect&offset={offset}", headers=headers)
        columnas = r.json()
        assert [c["code"] for c in columnas] == ["new_prospect"] and columnas[0]["count"] == 5
        vistos += [x["id"] for x in columnas[0]["cases"]]
    assert len(vistos) == 5 and len(set(vistos)) == 5


async def test_board_filters_apply_in_the_database_including_totals(
    app_client, db, seeded_org, active_salesperson_user, active_admin_staff_user
):
    """Búsqueda, vendedor y programa se aplican en la base, también a los totales.
    Un vendedor no puede ver los de otro aunque mande `salesperson_id`."""
    from tests.conftest import _make_role_user

    tech = await _tech(db, seeded_org["org"].id)
    otro = await _make_role_user(db, seeded_org, role_code="salesperson", email="v2@acme-demo.com", full_name="Otro")
    vendedor = await headers_for(app_client, "vendedor@acme-demo.com")
    vendedor2 = await headers_for(app_client, "v2@acme-demo.com")
    await app_client.post("/api/v1/visits", headers=vendedor, json={
        **PUERTA, "address_street": "55 Luna Roja Ln", "program_id": str(tech.id), "result": "opened"})
    await app_client.post("/api/v1/visits", headers=vendedor2, json={
        **PUERTA, "address_unit": "Spc 2", "result": "opened"})
    adm = await headers_for(app_client, "admin-staff@acme-demo.com")

    def total(columnas):
        return sum(c["count"] for c in columnas)

    assert total((await app_client.get("/api/v1/case-board", headers=adm)).json()) == 2
    assert total((await app_client.get("/api/v1/case-board?q=luna roja", headers=adm)).json()) == 1
    assert total((await app_client.get(f"/api/v1/case-board?program_id={tech.id}", headers=adm)).json()) == 1
    assert total((await app_client.get(f"/api/v1/case-board?salesperson_id={otro.id}", headers=adm)).json()) == 1
    # El vendedor sigue viendo solo lo suyo aunque pida el de otro.
    r = await app_client.get(f"/api/v1/case-board?salesperson_id={otro.id}", headers=vendedor)
    assert total(r.json()) == 1 and r.json()[0]["cases"][0]["address"].startswith("55 Luna Roja")


async def test_the_id_photo_has_front_and_an_optional_back(app_client, db, seeded_org, active_salesperson_user):
    """El documento de identidad se fotografía por las dos caras (29 oct 2026):
    el frente es obligatorio y el reverso opcional (hay documentos sin datos
    atrás). Las dos fotos quedan en el paso Cliente como documentos aparte."""
    await programs.install_defaults(db, organization_id=seeded_org["org"].id)
    headers = await headers_for(app_client, "vendedor@acme-demo.com")
    for codigo in ("TECH_CLEAN_CA", "AZ_EFFICIENCY"):
        prog = next(p for p in await programs.list_programs(db, organization_id=seeded_org["org"].id)
                    if p.code == codigo)
        caso = (await _abrir(app_client, headers, prog.id,
                             address_street=f"{len(codigo)}{codigo[:2]} ID Photo St"))["case"]
        form = (await app_client.get(f"/api/v1/cases/{caso['id']}/form", headers=headers)).json()
        cliente = next(s for s in form["definition"]["steps"] if s["code"] == "customer")
        campos = {f["key"]: f for f in cliente["fields"]}
        assert campos["customer.id_photo"]["label"].endswith("(frente)")
        # En California (TECH) la foto del documento es opcional (cliente, 5 nov 2026).
        assert campos["customer.id_photo"]["requirement"] == ("optional" if codigo == "TECH_CLEAN_CA" else "required")
        assert campos["customer.email"]["requirement"] == "optional"
        assert campos["customer.id_photo_back"]["requirement"] == "optional"
        assert campos["customer.id_photo_back"]["type"] == "photo"

        frente = await _subir(app_client, headers, caso["id"], "customer.id_photo")
        reverso = await _subir(app_client, headers, caso["id"], "customer.id_photo_back")
        r = await app_client.put(f"/api/v1/cases/{caso['id']}/steps/customer",
                                 json={"answers": {"customer.id_photo": frente, "customer.id_photo_back": reverso}},
                                 headers=headers)
        assert r.status_code == 200, r.text
        faltan = {m["key"] for m in r.json()["evaluation"]["missing"]} if "evaluation" in r.json() else set()
        assert "customer.id_photo_back" not in faltan
        docs = (await app_client.get(f"/api/v1/cases/{caso['id']}/documents", headers=headers)).json()
        assert {"customer.id_photo", "customer.id_photo_back"} <= {d["field_key"] for d in docs}


async def test_the_address_from_the_visit_is_already_answered(app_client, db, seeded_org, active_salesperson_user):
    """Cliente, 11 nov 2026: la dirección ya se escribió al tocar la puerta; el
    formulario la trae como respondida y no la vuelve a pedir."""
    await programs.install_defaults(db, organization_id=seeded_org["org"].id)
    tech = next(p for p in await programs.list_programs(db, organization_id=seeded_org["org"].id)
                if p.code == "TECH_CLEAN_CA")
    headers = await headers_for(app_client, "vendedor@acme-demo.com")
    caso = (await _abrir(app_client, headers, tech.id, address_street="77 Address Visit Rd"))["case"]
    form = (await app_client.get(f"/api/v1/cases/{caso['id']}/form", headers=headers)).json()
    assert form["answers"]["customer.address_street"] == "77 Address Visit Rd"
    assert (form["answers"]["customer.address_city"], form["answers"]["customer.address_zip"]) == ("San Fernando", "91340")
    faltan = {m["key"] for m in form["evaluation"]["missing"]}
    assert not {"customer.address_street", "customer.address_city", "customer.address_zip"} & faltan
