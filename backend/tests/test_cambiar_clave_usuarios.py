"""Cambiar la contraseña de cualquier usuario (1 dic 2026, pedido del cliente).

Administrador y Administración, con el permiso `users.set_password`, le ponen
contraseña nueva a otra persona sin mandarle enlace. La persona sale de todas
sus sesiones, entra con la nueva y queda en la auditoría quién lo hizo."""
import uuid

from sqlalchemy import select

from app.modules.users.models import User, UserStatus
from app.shared.audit_models import AuditEvent as AuditLog
from app.shared.permissions import DEFAULT_ROLE_PERMISSIONS

NUEVA = "ClaveNueva2026!"


async def _login(app_client, email, password="SuperSecret123"):
    r = await app_client.post("/api/v1/auth/login", json={"email": email, "password": password})
    assert r.status_code == 200, r.text
    return {"Authorization": f"Bearer {r.json()['access_token']}"}


def test_el_permiso_lo_tienen_administrador_y_administracion():
    con_permiso = {rol for rol, permisos in DEFAULT_ROLE_PERMISSIONS.items() if "users.set_password" in permisos}
    assert con_permiso == {"organization_admin", "admin_staff"}


async def test_administracion_cambia_la_clave_de_otro_y_cierra_sus_sesiones(
        app_client, db, active_admin_staff_user, active_salesperson_user):
    vendedor = await _login(app_client, active_salesperson_user.email)
    oficina = await _login(app_client, active_admin_staff_user.email)

    r = await app_client.post(f"/api/v1/users/{active_salesperson_user.id}/password",
                              headers=oficina, json={"new_password": NUEVA})
    assert r.status_code == 204, r.text

    # La sesión que tenía abierta ya no sirve.
    assert (await app_client.get("/api/v1/auth/me", headers=vendedor)).status_code == 401
    # La contraseña vieja no entra; la nueva sí.
    viejo = await app_client.post("/api/v1/auth/login", json={
        "email": active_salesperson_user.email, "password": "SuperSecret123"})
    assert viejo.status_code == 401
    await _login(app_client, active_salesperson_user.email, NUEVA)

    eventos = (await db.execute(select(AuditLog).where(
        AuditLog.action == "users.password_set",
        AuditLog.entity_id == str(active_salesperson_user.id)))).scalars().all()
    assert len(eventos) == 1
    assert eventos[0].actor_user_id == active_admin_staff_user.id
    assert NUEVA not in str(eventos[0].after_data)


async def test_administracion_no_cambia_la_de_un_administrador_y_el_administrador_si(
        app_client, active_admin_user, active_admin_staff_user):
    oficina = await _login(app_client, active_admin_staff_user.email)
    r = await app_client.post(f"/api/v1/users/{active_admin_user.id}/password",
                              headers=oficina, json={"new_password": NUEVA})
    assert (r.status_code, r.json()["code"]) == (403, "cannot_change_admin_password")
    await _login(app_client, active_admin_user.email)  # su clave sigue igual

    admin = await _login(app_client, active_admin_user.email)
    r = await app_client.post(f"/api/v1/users/{active_admin_staff_user.id}/password",
                              headers=admin, json={"new_password": NUEVA})
    assert r.status_code == 204, r.text
    # El Administrador también cambia la suya.
    r = await app_client.post(f"/api/v1/users/{active_admin_user.id}/password",
                              headers=admin, json={"new_password": NUEVA})
    assert r.status_code == 204, r.text
    await _login(app_client, active_admin_user.email, NUEVA)


async def test_sin_el_permiso_no_se_puede(app_client, active_salesperson_user, active_technician_user):
    vendedor = await _login(app_client, active_salesperson_user.email)
    r = await app_client.post(f"/api/v1/users/{active_technician_user.id}/password",
                              headers=vendedor, json={"new_password": NUEVA})
    assert r.status_code == 403
    sin_sesion = await app_client.post(f"/api/v1/users/{active_technician_user.id}/password",
                                       json={"new_password": NUEVA})
    assert sin_sesion.status_code == 401


async def test_clave_corta_usuario_ajeno_o_inactivo(app_client, db, active_admin_user, active_technician_user):
    admin = await _login(app_client, active_admin_user.email)
    corta = await app_client.post(f"/api/v1/users/{active_technician_user.id}/password",
                                  headers=admin, json={"new_password": "corta"})
    assert corta.status_code == 400 and corta.json()["code"] == "weak_password", corta.text
    ajeno = await app_client.post(f"/api/v1/users/{uuid.uuid4()}/password",
                                  headers=admin, json={"new_password": NUEVA})
    assert ajeno.status_code == 404

    tecnico = (await db.execute(select(User).where(User.id == active_technician_user.id))).scalar_one()
    tecnico.status = UserStatus.inactive
    await db.commit()
    r = await app_client.post(f"/api/v1/users/{active_technician_user.id}/password",
                              headers=admin, json={"new_password": NUEVA})
    assert (r.status_code, r.json()["code"]) == (409, "user_not_active")
