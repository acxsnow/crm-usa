"""Varios técnicos por obra, asignados de antemano al liberar la orden, como en
Housecall Pro (cliente, 1 dic 2026): el equipo ve la obra en su agenda, su
calendario y el despacho, y la trabaja igual que el responsable."""
from datetime import date, timedelta

from app.core.security import hash_password
from app.modules.organizations.models import Organization
from app.modules.users.models import User, UserRole, UserStatus
from tests.field_helpers import approved_case_with_project, checklist_items, headers_for, jpeg_bytes

API = "/api/v1"


async def _tecnico(db, seeded_org, email, nombre, *, org_id=None):
    user = User(organization_id=org_id or seeded_org["org"].id, email=email, email_display=email, full_name=nombre,
                password_hash=hash_password("SuperSecret123"), status=UserStatus.active)
    db.add(user)
    await db.flush()
    db.add(UserRole(user_id=user.id, role_id=seeded_org["roles"]["field_technician"].id))
    await db.commit()
    await db.refresh(user)
    return user


async def _liberar(app_client, headers, project_id, tecnico_id, *, ayudantes=None, fecha=None, esperado=200):
    datos = {"technician_user_id": str(tecnico_id), "scheduled_date": (fecha or date.today() + timedelta(days=1)).isoformat()}
    if ayudantes is not None:
        datos["helper_user_ids"] = [str(x) for x in ayudantes]
    r = await app_client.patch(f"{API}/projects/{project_id}/schedule", json=datos, headers=headers)
    assert r.status_code == esperado, r.text
    return r.json()


async def test_la_orden_se_libera_con_varios_tecnicos_y_todos_la_trabajan(
        app_client, db, seeded_org, active_admin_user, active_technician_user):
    ayudante = await _tecnico(db, seeded_org, "tech2@acme-demo.com", "Terry Technician")
    ajeno = await _tecnico(db, seeded_org, "tech3@acme-demo.com", "Tina Technician")
    _, project = await approved_case_with_project(db, seeded_org["org"].id)
    admin = await headers_for(app_client, active_admin_user.email)

    cuerpo = await _liberar(app_client, admin, project.id, active_technician_user.id, ayudantes=[ayudante.id])
    assert cuerpo["helper_user_ids"] == [str(ayudante.id)]
    assert [m["name"] for m in cuerpo["crew_members"]] == ["Terry Technician"]

    h = await headers_for(app_client, ayudante.email)
    # La ve en su agenda y la trabaja: sube la foto de una línea.
    agenda = (await app_client.get(f"{API}/dispatch/agenda", headers=h, params={
        "view": "pending", "date_to": (date.today() + timedelta(days=7)).isoformat()})).json()
    assert str(project.id) in {a["project_id"] for a in agenda}
    detalle = (await app_client.get(f"{API}/projects/{project.id}", headers=h)).json()
    assert detalle["my_access"] == "full"
    linea = next(i for i in await checklist_items(db, project.id) if i.requires_evidence)
    r = await app_client.post(f"{API}/projects/{project.id}/evidence", headers=h,
                              files={"file": ("f.jpg", jpeg_bytes(), "image/jpeg")},
                              data={"checklist_item_id": str(linea.id)})
    assert r.status_code == 201, r.text

    # Quien no va en el equipo no la ve.
    otro = await headers_for(app_client, ajeno.email)
    assert (await app_client.get(f"{API}/projects/{project.id}", headers=otro)).status_code == 404


async def test_el_equipo_sale_en_el_despacho_y_en_el_calendario(app_client, db, seeded_org, active_admin_user,
                                                                 active_technician_user):
    ayudante = await _tecnico(db, seeded_org, "tech2@acme-demo.com", "Terry Technician")
    _, project = await approved_case_with_project(db, seeded_org["org"].id)
    admin = await headers_for(app_client, active_admin_user.email)
    manana = date.today() + timedelta(days=1)
    await _liberar(app_client, admin, project.id, active_technician_user.id, ayudantes=[ayudante.id], fecha=manana)

    tablero = (await app_client.get(f"{API}/dispatch/board", headers=admin, params={
        "date_from": manana.isoformat(), "date_to": manana.isoformat()})).json()
    filas = {f["id"]: f for f in tablero["technicians"]}
    del_responsable = filas[str(active_technician_user.id)]["jobs"][manana.isoformat()]
    del_ayudante = filas[str(ayudante.id)]["jobs"][manana.isoformat()]
    assert [(j["project_id"], j["role"]) for j in del_responsable] == [(str(project.id), "lead")]
    assert [(j["project_id"], j["role"]) for j in del_ayudante] == [(str(project.id), "helper")]
    assert [m["name"] for m in del_responsable[0]["crew"]] == ["Terry Technician"]

    h = await headers_for(app_client, ayudante.email)
    cal = (await app_client.get(f"{API}/warehouse/calendar", headers=h, params={
        "date_from": manana.isoformat(), "date_to": manana.isoformat()})).json()
    assert [a["project_id"] for a in cal["scheduled"]] == [str(project.id)]
    equipo = {(p["name"], p["role"]) for p in cal["projects"][str(project.id)]["team"]}
    assert equipo == {("Tom Technician", "lead"), ("Terry Technician", "helper")}


async def test_mover_la_fecha_no_toca_el_equipo_y_la_lista_vacia_lo_quita(app_client, db, seeded_org,
                                                                          active_admin_user, active_technician_user):
    ayudante = await _tecnico(db, seeded_org, "tech2@acme-demo.com", "Terry Technician")
    _, project = await approved_case_with_project(db, seeded_org["org"].id)
    admin = await headers_for(app_client, active_admin_user.email)
    await _liberar(app_client, admin, project.id, active_technician_user.id, ayudantes=[ayudante.id])
    # Arrastrar en el despacho (sin la lista): el equipo sigue.
    cuerpo = await _liberar(app_client, admin, project.id, active_technician_user.id,
                            fecha=date.today() + timedelta(days=3))
    assert cuerpo["helper_user_ids"] == [str(ayudante.id)]
    # El ayudante pasa a responsable: sale del equipo.
    cuerpo = await _liberar(app_client, admin, project.id, ayudante.id, fecha=date.today() + timedelta(days=3))
    assert cuerpo["primary_technician_user_id"] == str(ayudante.id) and cuerpo["helper_user_ids"] == []
    # Lista vacía: sin equipo; el responsable repetido en la lista se ignora.
    cuerpo = await _liberar(app_client, admin, project.id, ayudante.id, ayudantes=[ayudante.id])
    assert cuerpo["helper_user_ids"] == []


async def test_no_se_asigna_un_tecnico_de_otra_organizacion_ni_alguien_sin_rol_de_instalar(
        app_client, db, seeded_org, active_admin_user, active_technician_user, active_salesperson_user):
    otra = Organization(name="Otra")
    db.add(otra)
    await db.flush()
    ajeno = await _tecnico(db, seeded_org, "ajeno@otra.com", "Ajeno", org_id=otra.id)
    _, project = await approved_case_with_project(db, seeded_org["org"].id)
    admin = await headers_for(app_client, active_admin_user.email)
    r = await app_client.patch(f"{API}/projects/{project.id}/schedule", headers=admin, json={
        "technician_user_id": str(active_technician_user.id),
        "scheduled_date": (date.today() + timedelta(days=1)).isoformat(), "helper_user_ids": [str(ajeno.id)]})
    assert (r.status_code, r.json()["code"]) == (400, "technician_not_found")
    r = await app_client.patch(f"{API}/projects/{project.id}/schedule", headers=admin, json={
        "technician_user_id": str(active_technician_user.id),
        "scheduled_date": (date.today() + timedelta(days=1)).isoformat(),
        "helper_user_ids": [str(active_salesperson_user.id)]})
    assert (r.status_code, r.json()["code"]) == (400, "user_cannot_install")


async def test_el_equipo_de_una_obra_en_curso_se_cambia_sin_mover_la_fecha_pasada(
        app_client, db, seeded_org, active_admin_user, active_technician_user):
    ayudante = await _tecnico(db, seeded_org, "tech2@acme-demo.com", "Terry Technician")
    _, project = await approved_case_with_project(db, seeded_org["org"].id,
                                                  technician_id=active_technician_user.id)
    project.scheduled_date = date.today() - timedelta(days=2)
    await db.commit()
    admin = await headers_for(app_client, active_admin_user.email)
    cuerpo = await _liberar(app_client, admin, project.id, active_technician_user.id, ayudantes=[ayudante.id],
                            fecha=date.today() - timedelta(days=2))
    assert cuerpo["helper_user_ids"] == [str(ayudante.id)]
    # Otra fecha pasada también se acepta: la obra se registra tarde (1 dic 2026).
    await _liberar(app_client, admin, project.id, active_technician_user.id, fecha=date.today() - timedelta(days=5))


async def test_quitar_de_la_agenda_deja_la_obra_por_agendar_con_su_equipo(
        app_client, db, seeded_org, active_admin_user, active_technician_user):
    """Despacho, 3 dic 2026: lo agendado se puede quitar; responsable y equipo se quedan."""
    ayudante = await _tecnico(db, seeded_org, "tech2@acme-demo.com", "Terry Technician")
    _, project = await approved_case_with_project(db, seeded_org["org"].id)
    admin = await headers_for(app_client, active_admin_user.email)
    await _liberar(app_client, admin, project.id, active_technician_user.id, ayudantes=[ayudante.id])

    r = await app_client.delete(f"{API}/projects/{project.id}/schedule", headers=admin)
    assert r.status_code == 200, r.text
    cuerpo = r.json()
    assert cuerpo["scheduled_date"] is None and cuerpo["status"] == "planning"
    assert cuerpo["primary_technician_user_id"] == str(active_technician_user.id)
    assert cuerpo["helper_user_ids"] == [str(ayudante.id)]

    # Ya no está agendada: quitarla otra vez avisa; el técnico no puede quitarla.
    r = await app_client.delete(f"{API}/projects/{project.id}/schedule", headers=admin)
    assert r.status_code == 409 and r.json()["code"] == "project_not_scheduled"
    tecnico = await headers_for(app_client, active_technician_user.email)
    assert (await app_client.delete(f"{API}/projects/{project.id}/schedule", headers=tecnico)).status_code == 403
