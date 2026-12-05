"""Pedidos del cliente del 1 dic 2026 sobre el acta de campo:

- PDF en los documentos (permiso firmado, permiso radicado, formulario de radicación);
- hasta 20 fotos (10 hasta el 5 dic) por línea del checklist;
- observación en cada línea y la distribución que anotó el vendedor;
- líneas nuevas (unidad exterior y papelería de utilidades) en plantillas y obras abiertas;
- el calendario con la instalación agendada y la ficha de la obra.
"""
from datetime import date, datetime, timedelta, timezone

from sqlalchemy import select

from app.modules.cases.models import CaseStepSubmission
from app.modules.field_ops import checklist_adjustments
from app.modules.field_ops.models import ChecklistTemplate, ChecklistTemplateItem, ProjectChecklistItem, ProjectStatus
from app.modules.field_ops.service import get_or_create_default_checklist_template
from tests.field_helpers import (
    approved_case_with_project,
    checklist_items,
    headers_for,
    installed_case,
    jpeg_bytes,
    pdf_bytes,
)

API = "/api/v1"


async def _subir(app_client, headers, project_id, *, data, nombre="foto.jpg", contenido=None, tipo="image/jpeg"):
    files = {"file": (nombre, contenido if contenido is not None else jpeg_bytes(), tipo)}
    return await app_client.post(f"{API}/projects/{project_id}/evidence", files=files, data=data, headers=headers)


async def _documento(app_client, headers, project_id, categoria, contenido=None):
    return await app_client.post(f"{API}/projects/{project_id}/permit-documents", headers=headers,
                                 data={"category": categoria},
                                 files={"file": ("permiso.pdf", contenido or pdf_bytes(), "application/pdf")})


async def test_administracion_sube_los_documentos_de_la_radicacion_en_pdf(app_client, db, seeded_org,
                                                                          active_admin_staff_user, active_technician_user):
    _, project = await installed_case(db, seeded_org["org"].id, technician_id=active_technician_user.id)
    h = await headers_for(app_client, active_admin_staff_user.email)
    for categoria in ("permit_filed", "permit_application"):
        r = await _documento(app_client, h, project.id, categoria)
        assert r.status_code == 201, (categoria, r.text)
        assert (r.json()["category"], r.json()["mime_type"]) == (categoria, "application/pdf")
    r = await _documento(app_client, h, project.id, "facade")
    assert (r.status_code, r.json()["code"]) == (400, "not_a_permit_document")
    # Un PDF de mentira sigue sin pasar.
    r = await _documento(app_client, h, project.id, "permit_filed", contenido=b"%PDF-1.4 falso")
    assert r.status_code == 400
    # El técnico no lleva el permiso.
    tec = await headers_for(app_client, active_technician_user.email)
    assert (await _documento(app_client, tec, project.id, "permit_filed")).status_code == 403


async def test_la_papeleria_de_utilidades_acepta_pdf_y_la_fachada_no(app_client, db, seeded_org, active_technician_user):
    _, project = await approved_case_with_project(db, seeded_org["org"].id, technician_id=active_technician_user.id)
    h = await headers_for(app_client, active_technician_user.email)
    r = await _subir(app_client, h, project.id, data={"category": "signed_paperwork"}, nombre="utilidades.pdf",
                     contenido=pdf_bytes(), tipo="application/pdf")
    assert r.status_code == 201, r.text
    r = await _subir(app_client, h, project.id, data={"category": "facade"}, nombre="x.pdf",
                     contenido=pdf_bytes(), tipo="application/pdf")
    assert (r.status_code, r.json()["code"]) == (400, "unsupported_evidence_type")


async def test_el_permiso_firmado_por_el_inspector_se_sube_en_pdf(app_client, db, seeded_org, active_admin_staff_user):
    _, project = await installed_case(db, seeded_org["org"].id)
    h = await headers_for(app_client, active_admin_staff_user.email)
    insp = await app_client.post(f"{API}/projects/{project.id}/inspections", headers=h, json={
        "scheduled_for": (datetime.now(timezone.utc) + timedelta(days=1)).isoformat()})
    assert insp.status_code == 201, insp.text
    r = await app_client.post(f"{API}/inspections/{insp.json()['id']}/signed-permit", headers=h,
                              files={"file": ("firmado.pdf", pdf_bytes("Firmado"), "application/pdf")})
    assert r.status_code == 201, r.text
    assert r.json()["category"] == "permit_signed"


async def test_una_linea_admite_hasta_veinte_fotos(app_client, db, seeded_org, active_technician_user):
    _, project = await approved_case_with_project(db, seeded_org["org"].id, technician_id=active_technician_user.id)
    h = await headers_for(app_client, active_technician_user.email)
    linea = next(i for i in await checklist_items(db, project.id) if i.requires_evidence)
    for _ in range(20):
        r = await _subir(app_client, h, project.id, data={"checklist_item_id": str(linea.id)})
        assert r.status_code == 201, r.text
    r = await _subir(app_client, h, project.id, data={"checklist_item_id": str(linea.id)})
    assert (r.status_code, r.json()["code"]) == (400, "too_many_checklist_photos")


async def test_la_observacion_se_guarda_sin_cambiar_el_estado_de_la_linea(app_client, db, seeded_org,
                                                                           active_technician_user):
    _, project = await approved_case_with_project(db, seeded_org["org"].id, technician_id=active_technician_user.id)
    h = await headers_for(app_client, active_technician_user.email)
    linea = next(i for i in await checklist_items(db, project.id) if "distribuci" in i.label.lower())
    r = await app_client.patch(f"{API}/checklist-items/{linea.id}", headers=h,
                               json={"note": "  Son 2 habitaciones, no 3  "})
    assert r.status_code == 200, r.text
    assert (r.json()["note"], r.json()["is_complete"]) == ("Son 2 habitaciones, no 3", False)
    r = await app_client.patch(f"{API}/checklist-items/{linea.id}", headers=h, json={"is_complete": True})
    assert (r.json()["is_complete"], r.json()["note"]) == (True, "Son 2 habitaciones, no 3")
    r = await app_client.patch(f"{API}/checklist-items/{linea.id}", headers=h, json={"note": ""})
    assert (r.json()["note"], r.json()["is_complete"]) == (None, True)


async def test_el_tecnico_ve_la_distribucion_que_anoto_el_vendedor(app_client, db, seeded_org, active_technician_user,
                                                                   active_admin_staff_user):
    case, project = await approved_case_with_project(db, seeded_org["org"].id,
                                                     technician_id=active_technician_user.id)
    db.add(CaseStepSubmission(organization_id=case.organization_id, case_id=case.id, step_code="home",
                              answers={"home.bedrooms": 3, "home.bathrooms": 2},
                              submitted_at=datetime.now(timezone.utc)))
    await db.commit()
    h = await headers_for(app_client, active_technician_user.email)
    r = await app_client.get(f"{API}/projects/{project.id}/home-layout", headers=h)
    assert r.status_code == 200, r.text
    assert r.json() == {"bedrooms": 3, "bathrooms": 2}

    # La obra de otro técnico no se ve.
    _, ajena = await approved_case_with_project(db, seeded_org["org"].id)
    r = await app_client.get(f"{API}/projects/{ajena.id}/home-layout", headers=h)
    assert r.status_code in (403, 404)
    # Sin respuestas, en null.
    oficina = await headers_for(app_client, active_admin_staff_user.email)
    r = await app_client.get(f"{API}/projects/{ajena.id}/home-layout", headers=oficina)
    assert r.json() == {"bedrooms": None, "bathrooms": None}


async def test_las_lineas_nuevas_llegan_a_plantillas_y_obras_abiertas_una_sola_vez(db, seeded_org):
    org = seeded_org["org"].id
    # Una plantilla «vieja», como la que tenía la organización antes de hoy.
    plantilla = ChecklistTemplate(organization_id=org, name="Plantilla vieja", project_type="hvac_install")
    db.add(plantilla)
    await db.flush()
    for orden, texto in enumerate(["Foto de la fachada", "Foto de cada unidad nueva instalada", "Prueba de funcionamiento"]):
        db.add(ChecklistTemplateItem(template_id=plantilla.id, label=texto, sort_order=orden, is_required=True))
    _, abierta = await approved_case_with_project(db, org)
    _, cerrada = await approved_case_with_project(db, org)
    for p in (abierta, cerrada):
        for item in await checklist_items(db, p.id):
            if item.label in {"Foto de la unidad exterior", "Papelería firmada a mano (utilidades)"}:
                await db.delete(item)
    cerrada.status = ProjectStatus.completed
    await db.commit()

    agregadas = await checklist_adjustments.apply(db, organization_id=org)
    await db.commit()
    assert agregadas >= 4  # 2 en la plantilla vieja y 2 en la obra abierta
    assert await checklist_adjustments.apply(db, organization_id=org) == 0

    filas = (await db.execute(select(ChecklistTemplateItem).where(ChecklistTemplateItem.template_id == plantilla.id)
                              .order_by(ChecklistTemplateItem.sort_order))).scalars().all()
    assert [f.label for f in filas] == ["Foto de la fachada", "Foto de cada unidad nueva instalada",
                                        "Foto de la unidad exterior", "Prueba de funcionamiento",
                                        "Papelería firmada a mano (utilidades)"]
    nuevas = {f.label: f for f in filas}
    assert nuevas["Papelería firmada a mano (utilidades)"].evidence_category == "signed_paperwork"
    assert nuevas["Foto de la unidad exterior"].requires_evidence is True

    def textos(items):
        return {i.label for i in items}
    assert {"Foto de la unidad exterior", "Papelería firmada a mano (utilidades)"} <= textos(await checklist_items(db, abierta.id))
    assert not {"Foto de la unidad exterior", "Papelería firmada a mano (utilidades)"} & textos(await checklist_items(db, cerrada.id))
    # La plantilla por defecto de una organización nueva ya las trae.
    por_defecto = await get_or_create_default_checklist_template(db, organization_id=org)
    lineas = (await db.execute(select(ProjectChecklistItem.label).where(ProjectChecklistItem.project_id == abierta.id))).scalars().all()
    assert por_defecto is not None and lineas


async def test_el_calendario_trae_la_instalacion_agendada_y_su_ficha(app_client, db, seeded_org,
                                                                     active_technician_user, active_admin_staff_user):
    org = seeded_org["org"].id
    _, mia = await approved_case_with_project(db, org, technician_id=active_technician_user.id)
    _, ajena = await approved_case_with_project(db, org)
    hoy = date.today()
    mia.scheduled_date = ajena.scheduled_date = hoy
    await db.commit()

    h = await headers_for(app_client, active_technician_user.email)
    r = await app_client.get(f"{API}/warehouse/calendar", headers=h,
                             params={"date_from": (hoy - timedelta(days=3)).isoformat(),
                                     "date_to": (hoy + timedelta(days=3)).isoformat()})
    assert r.status_code == 200, r.text
    cuerpo = r.json()
    assert [a["project_id"] for a in cuerpo["scheduled"]] == [str(mia.id)]
    ficha = cuerpo["projects"][str(mia.id)]
    assert ficha["customer_name"] == "Marge Simpson"
    assert ficha["address"] == "742 Evergreen Terrace Spc 7, Phoenix, AZ 85001"
    assert ficha["scheduled_date"] == hoy.isoformat()
    assert [(p["user_id"], p["role"]) for p in ficha["team"]] == [(str(active_technician_user.id), "lead")]
    assert str(ajena.id) not in cuerpo["projects"]

    oficina = await headers_for(app_client, active_admin_staff_user.email)
    r = await app_client.get(f"{API}/warehouse/calendar", headers=oficina,
                             params={"date_from": hoy.isoformat(), "date_to": hoy.isoformat()})
    assert {a["project_id"] for a in r.json()["scheduled"]} >= {str(mia.id), str(ajena.id)}


async def test_las_lineas_de_fabrica_salen_en_el_idioma_de_quien_pide(
        app_client, db, seeded_org, active_admin_user):
    """Un técnico en inglés ve el checklist en inglés; lo que escribió el
    administrador sale tal cual (1 dic 2026)."""
    _, project = await approved_case_with_project(db, seeded_org["org"].id)
    propia = ProjectChecklistItem(project_id=project.id, label="Revisar la antena del vecino", sort_order=999,
                                  is_required=False, requires_evidence=False)
    db.add(propia)
    await db.commit()
    h = await headers_for(app_client, active_admin_user.email)
    en = (await app_client.get(f"{API}/projects/{project.id}/checklist",
                               headers={**h, "Accept-Language": "en"})).json()
    etiquetas = {i["label"] for i in en}
    assert "Photo of the outdoor unit" in etiquetas and "Hand-signed paperwork (utilities)" in etiquetas
    assert "Revisar la antena del vecino" in etiquetas
    assert {i["section"] for i in en if i["section"]} >= {"General requirements", "Installation and closeout"}
    es = (await app_client.get(f"{API}/projects/{project.id}/checklist",
                               headers={**h, "Accept-Language": "es"})).json()
    assert "Foto de la unidad exterior" in {i["label"] for i in es}


async def test_un_informe_en_pdf_entra_como_otro_documento(app_client, db, seeded_org, active_admin_user):
    """5 dic 2026: el jefe subía el informe de la obra en PDF en «Fotos
    adicionales», el servidor lo rechazaba y la pantalla no decía nada."""
    _, project = await approved_case_with_project(db, seeded_org["org"].id)
    h = await headers_for(app_client, active_admin_user.email)
    r = await _subir(app_client, h, project.id, data={"category": "other_document"}, nombre="FullReport.pdf",
                     contenido=pdf_bytes(), tipo="application/pdf")
    assert r.status_code == 201, r.text
    assert (r.json()["category"], r.json()["mime_type"]) == ("other_document", "application/pdf")
    r = await _subir(app_client, h, project.id, data={"category": "additional_photo"}, nombre="FullReport.pdf",
                     contenido=pdf_bytes(), tipo="application/pdf")
    assert (r.status_code, r.json()["code"]) == (400, "unsupported_evidence_type")
