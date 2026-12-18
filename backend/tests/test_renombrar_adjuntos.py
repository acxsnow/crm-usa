"""Renombrar adjuntos y la vista «Archivos» (pedido del cliente, 9 y 16 dic 2026).

El cliente quiere cambiarle el nombre a cada archivo dentro de la app, como en
CompanyCam. Es solo el nombre que se ve: la categoría, el archivo y las reglas
que dependen de ellos no cambian."""
from datetime import date, timedelta

import pytest
from sqlalchemy import select

from app.modules.cases import documents, stages
from app.modules.field_ops import case_hooks
from app.shared import events as domain_events
from app.shared.audit_models import AuditEvent
from app.shared.files.display_name import MAX_DISPLAY_NAME, clean_display_name
from tests.field_helpers import approved_case_with_project, headers_for, jpeg_bytes, pdf_bytes
from tests.test_cases_intake import _abrir, _llenar_todo, _tech


@pytest.fixture(autouse=True)
def _registries():
    documents._reset_for_tests()
    documents.register()
    yield
    stages.clear_guards()
    stages.clear_effects()
    case_hooks._reset_for_tests()
    documents._reset_for_tests()
    domain_events.clear_subscribers()


def test_the_name_is_cleaned_and_empty_goes_back_to_the_original():
    assert clean_display_name("  Permiso   HCD\n Langdon  ") == "Permiso HCD Langdon"
    assert clean_display_name("Factura\x00\x07 luz") == "Factura luz"
    assert clean_display_name("   ") is None and clean_display_name(None) is None
    assert len(clean_display_name("x" * 400)) == MAX_DISPLAY_NAME


# --- Obra -------------------------------------------------------------------

async def _subir_obra(app_client, headers, project_id, *, name, data, mime, category):
    r = await app_client.post(f"/api/v1/projects/{project_id}/evidence", headers=headers,
                              files={"file": (name, data, mime)}, data={"category": category})
    assert r.status_code == 201, r.text
    return r.json()


async def test_renaming_a_project_file_changes_only_the_name(app_client, db, seeded_org, active_admin_staff_user,
                                                            active_admin_user):
    _, project = await approved_case_with_project(db, seeded_org["org"].id)
    # Sube el Administrador; renombra Administración (Ricardo), que no sube fotos pero sí lleva la obra.
    jefe = await headers_for(app_client, active_admin_user.email)
    adm = await headers_for(app_client, active_admin_staff_user.email)
    pdf = await _subir_obra(app_client, jefe, project.id, name="HCD_MH_527_10801_Langdon_Ave.pdf", data=pdf_bytes(),
                            mime="application/pdf", category="permit_filed")
    foto = await _subir_obra(app_client, jefe, project.id, name="IMG_2345.jpg", data=jpeg_bytes(),
                             mime="image/jpeg", category="additional_photo")
    assert pdf["display_name"] is None

    r = await app_client.patch(f"/api/v1/evidence/{pdf['id']}", json={"display_name": " Permiso Langdon  firmado "},
                               headers=adm)
    assert r.status_code == 200, r.text
    hecho = r.json()
    # Cambia el nombre que se ve; la categoría y el archivo original quedan igual.
    assert (hecho["display_name"], hecho["category"], hecho["original_filename"]) == (
        "Permiso Langdon firmado", "permit_filed", "HCD_MH_527_10801_Langdon_Ave.pdf")
    evento = (await db.execute(select(AuditEvent).where(AuditEvent.action == "evidence.renamed"))).scalar_one()
    assert evento.before_data["display_name"] is None and evento.after_data["display_name"] == "Permiso Langdon firmado"
    assert (await app_client.get(f"/api/v1/evidence/{pdf['id']}/file", headers=adm)).status_code == 200

    # La vista «Archivos»: pestañas y búsqueda por el nombre nuevo, paginadas.
    url = f"/api/v1/projects/{project.id}/evidence"
    docs = await app_client.get(url, params={"kind": "document"}, headers=adm)
    assert [e["id"] for e in docs.json()] == [pdf["id"]] and docs.headers["x-total-count"] == "1"
    fotos = await app_client.get(url, params={"kind": "photo"}, headers=adm)
    assert [e["id"] for e in fotos.json()] == [foto["id"]]
    assert [e["id"] for e in (await app_client.get(url, params={"q": "langdon"}, headers=adm)).json()] == [pdf["id"]]
    assert [e["id"] for e in (await app_client.get(url, params={"q": "img_23"}, headers=adm)).json()] == [foto["id"]]
    # Sin filtros, todo como antes.
    assert len((await app_client.get(url, headers=adm)).json()) == 2

    # Vacío vuelve al nombre original.
    r = await app_client.patch(f"/api/v1/evidence/{pdf['id']}", json={"display_name": "  "}, headers=adm)
    assert r.status_code == 200 and r.json()["display_name"] is None


async def test_only_who_works_the_project_renames_its_files(app_client, db, seeded_org, active_admin_user,
                                                            active_technician_user, active_salesperson_user,
                                                            second_org_admin_user):
    _, project = await approved_case_with_project(db, seeded_org["org"].id)
    adm = await headers_for(app_client, active_admin_user.email)
    ev = await _subir_obra(app_client, adm, project.id, name="a.pdf", data=pdf_bytes(), mime="application/pdf",
                           category="other_document")
    body = {"display_name": "Nuevo"}
    # El técnico que no va en la obra no la ve; el vendedor no sube archivos de obra.
    tec = await headers_for(app_client, active_technician_user.email)
    assert (await app_client.patch(f"/api/v1/evidence/{ev['id']}", json=body, headers=tec)).status_code == 404
    vend = await headers_for(app_client, active_salesperson_user.email)
    assert (await app_client.patch(f"/api/v1/evidence/{ev['id']}", json=body, headers=vend)).status_code == 403
    # Otra organización no sabe que existe.
    otra = await headers_for(app_client, second_org_admin_user.email)
    assert (await app_client.patch(f"/api/v1/evidence/{ev['id']}", json=body, headers=otra)).status_code == 404
    # Con la obra asignada, el técnico sí.
    project.primary_technician_user_id = active_technician_user.id
    await db.commit()
    r = await app_client.patch(f"/api/v1/evidence/{ev['id']}", json=body, headers=tec)
    assert r.status_code == 200 and r.json()["display_name"] == "Nuevo"
    # Uno borrado ya no se renombra.
    from datetime import datetime, timezone
    import uuid

    from app.modules.field_ops.models import Evidence

    fila = await db.get(Evidence, uuid.UUID(ev["id"]))
    fila.deleted_at = datetime.now(timezone.utc)
    await db.commit()
    assert (await app_client.patch(f"/api/v1/evidence/{ev['id']}", json=body, headers=adm)).status_code == 404


async def test_renaming_does_not_change_what_the_permit_is_missing(app_client, db, seeded_org,
                                                                   active_admin_user):
    """Las reglas miran la categoría, no el nombre: lo que falta del permiso
    es igual antes y después de renombrar."""
    _, project = await approved_case_with_project(db, seeded_org["org"].id)
    adm = await headers_for(app_client, active_admin_user.email)
    ev = await _subir_obra(app_client, adm, project.id, name="permiso.pdf", data=pdf_bytes(),
                           mime="application/pdf", category="permit_filed")
    antes = (await app_client.get(f"/api/v1/projects/{project.id}", headers=adm)).json()
    await app_client.patch(f"/api/v1/evidence/{ev['id']}", json={"display_name": "Otro nombre cualquiera"},
                           headers=adm)
    despues = (await app_client.get(f"/api/v1/projects/{project.id}", headers=adm)).json()
    claves = [k for k in antes if "permit" in k or "missing" in k or "status" in k]
    assert claves and {k: antes[k] for k in claves} == {k: despues[k] for k in claves}
    por_categoria = (await app_client.get(f"/api/v1/projects/{project.id}/evidence", headers=adm)).json()
    assert [e["category"] for e in por_categoria] == ["permit_filed"]


# --- Inspección eléctrica -----------------------------------------------------

async def test_electrical_inspection_files_are_paginated_and_renamed(
        app_client, db, seeded_org, active_admin_staff_user, active_technician_user, second_org_admin_user):
    case, _ = await approved_case_with_project(db, seeded_org["org"].id)
    adm = await headers_for(app_client, active_admin_staff_user.email)
    manana = (date.today() + timedelta(days=1)).isoformat()
    ins = (await app_client.post(f"/api/v1/cases/{case.id}/electrical-inspections", headers=adm, json={
        "technician_user_id": str(active_technician_user.id), "scheduled_date": manana})).json()
    tec = await headers_for(app_client, active_technician_user.email)
    ids = []
    for i in range(3):
        r = await app_client.post(f"/api/v1/electrical-inspections/{ins['id']}/files", headers=tec,
                                  files={"file": (f"panel{i}.pdf", pdf_bytes(), "application/pdf")})
        assert r.status_code == 201, r.text
        ids.append(r.json()["id"])
    url = f"/api/v1/electrical-inspections/{ins['id']}/files"
    pagina = await app_client.get(url, params={"limit": 2}, headers=tec)
    assert pagina.status_code == 200 and len(pagina.json()) == 2 and pagina.headers["x-total-count"] == "3"

    r = await app_client.patch(f"/api/v1/electrical-inspection-files/{ids[0]}", json={"display_name": "Panel 70 A"},
                               headers=tec)
    assert r.status_code == 200 and (r.json()["display_name"], r.json()["original_filename"]) == (
        "Panel 70 A", "panel0.pdf")
    otra = await headers_for(app_client, second_org_admin_user.email)
    assert (await app_client.patch(f"/api/v1/electrical-inspection-files/{ids[0]}", json={"display_name": "x"},
                                   headers=otra)).status_code == 404
    # Cancelada, sus evidencias no se tocan.
    await app_client.post(f"/api/v1/electrical-inspections/{ins['id']}/cancel", headers=adm,
                          json={"reason": "El cliente no estaba"})
    r = await app_client.patch(f"/api/v1/electrical-inspection-files/{ids[1]}", json={"display_name": "x"}, headers=adm)
    assert r.status_code == 409


# --- Expediente ---------------------------------------------------------------

@pytest.fixture
async def enviado(app_client, db, seeded_org, active_salesperson_user, active_admin_staff_user):
    tech = await _tech(db, seeded_org["org"].id)
    vendedor = await headers_for(app_client, "vendedor@acme-demo.com")
    caso = (await _abrir(app_client, vendedor, tech.id))["case"]
    await _llenar_todo(app_client, vendedor, caso["id"])
    assert (await app_client.post(f"/api/v1/cases/{caso['id']}/submit", headers=vendedor)).status_code == 200
    admin = await headers_for(app_client, "admin-staff@acme-demo.com")
    return {"id": caso["id"], "vendedor": vendedor, "admin": admin}


async def test_case_files_list_and_rename(app_client, db, enviado, second_org_admin_user):
    import uuid

    from app.modules.cases.models import Case

    pendientes_antes = await documents.unresolved(db, await db.get(Case, uuid.UUID(enviado["id"])))
    url = f"/api/v1/cases/{enviado['id']}/files"
    r = await app_client.get(url, headers=enviado["admin"])
    assert r.status_code == 200, r.text
    todos = r.json()
    assert r.headers["x-total-count"] == str(len(todos)) and len(todos) >= 5
    assert all(f["source"] == "form" and f["section"] for f in todos)
    pagina = await app_client.get(url, params={"limit": 2, "offset": 2}, headers=enviado["admin"])
    assert len(pagina.json()) == 2 and pagina.headers["x-total-count"] == str(len(todos))
    fotos = (await app_client.get(url, params={"kind": "photo"}, headers=enviado["admin"])).json()
    assert fotos and all(f["mime_type"].startswith("image/") for f in fotos)

    objetivo = todos[0]
    r = await app_client.patch(f"/api/v1/case-files/{objetivo['id']}", json={"display_name": "Factura de luz marzo"},
                               headers=enviado["admin"])
    assert r.status_code == 200 and r.json()["display_name"] == "Factura de luz marzo"
    # Se ve en la revisión de documentos y en la búsqueda; la revisión sigue pendiente.
    docs = (await app_client.get(f"/api/v1/cases/{enviado['id']}/documents", headers=enviado["admin"])).json()
    doc = next(d for d in docs if d["id"] == objetivo["id"])
    assert (doc["display_name"], doc["review_status"]) == ("Factura de luz marzo", "pending")
    encontrados = (await app_client.get(url, params={"q": "luz marzo"}, headers=enviado["admin"])).json()
    assert [f["id"] for f in encontrados] == [objetivo["id"]]
    # La aprobación sigue pidiendo los mismos documentos por revisar.
    import uuid

    from app.modules.cases.models import Case

    caso = await db.get(Case, uuid.UUID(enviado["id"]))
    assert await documents.unresolved(db, caso) == pendientes_antes

    otra = await headers_for(app_client, second_org_admin_user.email)
    assert (await app_client.patch(f"/api/v1/case-files/{objetivo['id']}", json={"display_name": "x"},
                                   headers=otra)).status_code == 404
    assert (await app_client.get(url, headers=otra)).status_code == 404


async def test_an_extra_document_always_keeps_a_name(app_client, enviado):
    r = await app_client.post(f"/api/v1/cases/{enviado['id']}/documents", headers=enviado["admin"],
                              data={"label": "Carta del programa"},
                              files={"file": ("carta.pdf", pdf_bytes(), "application/pdf")})
    assert r.status_code == 201, r.text
    extra = r.json()["id"]
    r = await app_client.patch(f"/api/v1/case-files/{extra}", json={"display_name": ""}, headers=enviado["admin"])
    assert r.status_code == 400 and r.json()["code"] == "document_label_required"
    r = await app_client.patch(f"/api/v1/case-files/{extra}", json={"display_name": "Carta firmada"},
                               headers=enviado["admin"])
    assert r.status_code == 200
    lista = (await app_client.get(f"/api/v1/cases/{enviado['id']}/files", params={"kind": "document"},
                                  headers=enviado["admin"])).json()
    fila = next(f for f in lista if f["id"] == extra)
    assert (fila["source"], fila["display_name"]) == ("extra", "Carta firmada")
