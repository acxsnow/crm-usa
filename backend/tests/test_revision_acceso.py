"""Revisión de acceso, usuarios, organizaciones y piezas comunes (29 nov 2026)."""
from sqlalchemy import select

from app.modules.users import service as user_service
from app.shared.audit_models import AuditEvent
from app.shared.files.storage import _sanitize_filename

API = "/api/v1"


async def _login(app_client, email, password="SuperSecret123", **kw):
    return await app_client.post(f"{API}/auth/login", json={"email": email, "password": password}, **kw)


async def _h(app_client, email, password="SuperSecret123"):
    r = await _login(app_client, email, password)
    assert r.status_code == 200, r.text
    return {"Authorization": f"Bearer {r.json()['access_token']}"}


async def test_los_ingresos_correctos_no_bloquean_y_los_fallidos_si(app_client, active_admin_user, monkeypatch):
    from app.modules.auth import router as auth_router

    monkeypatch.setattr(auth_router.settings, "LOGIN_MAX_ATTEMPTS", 5)
    for _ in range(8):  # antes, el sexto ingreso correcto ya daba 429
        assert (await _login(app_client, active_admin_user.email)).status_code == 200
    for _ in range(5):
        assert (await _login(app_client, active_admin_user.email, "mala")).status_code == 401
    assert (await _login(app_client, active_admin_user.email)).status_code == 429


async def test_un_ingreso_correcto_limpia_los_fallidos_del_correo(app_client, active_admin_user, monkeypatch):
    from app.modules.auth import router as auth_router

    monkeypatch.setattr(auth_router.settings, "LOGIN_MAX_ATTEMPTS", 5)
    for _ in range(4):
        await _login(app_client, active_admin_user.email, "mala")
    assert (await _login(app_client, active_admin_user.email)).status_code == 200
    for _ in range(4):
        assert (await _login(app_client, active_admin_user.email, "mala")).status_code == 401
    assert (await _login(app_client, active_admin_user.email)).status_code == 200


async def test_desactivado_antes_de_aceptar_no_se_reactiva_con_la_invitacion(app_client, active_admin_user,
                                                                              monkeypatch):
    tokens = {}

    async def falso(*, to, template, context):
        tokens[to] = context["invite_link"].split("token=")[1]

    monkeypatch.setattr(user_service, "send_email", falso)
    admin = await _h(app_client, active_admin_user.email)
    nuevo = (await app_client.post(f"{API}/users", headers=admin, json={
        "email": "baja@acme-demo.com", "full_name": "Baja", "role_codes": ["salesperson"]})).json()
    r = await app_client.post(f"{API}/users/{nuevo['id']}/deactivate", headers=admin)
    assert r.status_code == 200, r.text
    r = await app_client.post(f"{API}/auth/invitations/accept",
                              json={"token": tokens["baja@acme-demo.com"], "password": "UnaClaveLarga123!"})
    assert r.status_code == 400, r.text
    assert (await _login(app_client, "baja@acme-demo.com", "UnaClaveLarga123!")).status_code == 401


async def test_quien_no_es_admin_no_reparte_permisos_que_no_tiene(app_client, active_admin_user, monkeypatch):
    tokens = {}

    async def falso(*, to, template, context):
        tokens[to] = context["invite_link"].split("token=")[1]

    monkeypatch.setattr(user_service, "send_email", falso)
    admin = await _h(app_client, active_admin_user.email)
    r = await app_client.post(f"{API}/roles", headers=admin, json={
        "code": "coordinador", "name": "Coordinador", "permissions": ["users.read", "users.manage"]})
    assert r.status_code == 201, r.text
    coord = (await app_client.post(f"{API}/users", headers=admin, json={
        "email": "coord@acme-demo.com", "full_name": "Coord", "role_codes": ["coordinador"]})).json()
    assert (await app_client.post(f"{API}/auth/invitations/accept", json={
        "token": tokens["coord@acme-demo.com"], "password": "UnaClaveLarga123!"})).status_code == 200
    h = await _h(app_client, "coord@acme-demo.com", "UnaClaveLarga123!")
    # Darse un rol con más permisos que los suyos (Administración tiene decenas).
    r = await app_client.patch(f"{API}/users/{coord['id']}/roles", headers=h, json={"role_codes": ["admin_staff"]})
    assert (r.status_code, r.json()["code"]) == (403, "cannot_grant_more_than_own")
    # Editar su propio rol para ponerse más permisos.
    r = await app_client.patch(f"{API}/roles/coordinador", headers=h,
                               json={"permissions": ["users.read", "users.manage", "roles.manage"]})
    assert r.status_code == 403
    # Desactivar a un Administrador.
    r = await app_client.post(f"{API}/users/{active_admin_user.id}/deactivate", headers=h)
    assert r.status_code in (403, 409) and r.json()["code"] in ("cannot_change_admin", "last_admin")


async def test_crear_un_rol_con_el_codigo_de_uno_del_sistema_es_409(app_client, active_admin_user):
    admin = await _h(app_client, active_admin_user.email)
    # Editar el rol del vendedor crea la copia de la organización: el código queda dos veces.
    await app_client.patch(f"{API}/roles/salesperson", headers=admin, json={"name": "Vendedor de puerta"})
    r = await app_client.post(f"{API}/roles", headers=admin, json={"code": "salesperson", "name": "Otro"})
    assert (r.status_code, r.json()["code"]) == (409, "role_code_taken")


async def test_cabeceras_largas_no_rompen_la_auditoria(app_client, db, active_admin_user):
    r = await _login(app_client, active_admin_user.email, headers={"User-Agent": "x" * 2000, "X-Request-ID": "y" * 400})
    assert r.status_code == 200, r.text
    ev = (await db.execute(select(AuditEvent).where(AuditEvent.action == "auth.login.success")
                           .order_by(AuditEvent.created_at.desc()))).scalars().first()
    assert ev is not None and len(ev.user_agent) <= 500 and len(ev.request_id or "") <= 100


def test_nombre_de_archivo_largo_se_recorta_y_conserva_la_extension():
    nombre = _sanitize_filename("á" * 200 + ".jpg")
    assert nombre.endswith(".jpg") and len(nombre.encode("utf-8")) <= 150
    assert _sanitize_filename("../../etc/passwd") == "passwd"
    assert _sanitize_filename("foto.png") == "foto.png"


async def test_ajustes_de_la_organizacion_validan_los_datos(app_client, active_admin_user):
    admin = await _h(app_client, active_admin_user.email)
    for cuerpo in ({"currency": "DOLLAR"}, {"timezone": "Mars/Base"}, {"name": None}, {"name": "x" * 300}):
        r = await app_client.patch(f"{API}/organization/settings", headers=admin, json=cuerpo)
        assert r.status_code == 422, (cuerpo, r.status_code, r.text)
    r = await app_client.patch(f"{API}/organization/settings", headers=admin, json={"timezone": "America/Phoenix"})
    assert r.status_code == 200, r.text
