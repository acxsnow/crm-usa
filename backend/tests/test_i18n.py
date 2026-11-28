"""Idioma de las respuestas de la API: `Accept-Language`, `DEFAULT_LANGUAGE` y
`language` en `/auth/me`."""
from app.core.config import get_settings

LOGIN = {"email": "admin@acme-demo.com", "password": "wrong-password"}
URL = "/api/v1/auth/login"
ES = "El correo o la contraseña no son correctos."
EN = "The email or password is incorrect."


async def test_accept_language_en(app_client, active_admin_user):
    r = await app_client.post(URL, json=LOGIN, headers={"Accept-Language": "en-US,en;q=0.9"})
    assert r.status_code == 401 and r.json()["detail"] == EN


async def test_accept_language_es(app_client, active_admin_user):
    r = await app_client.post(URL, json=LOGIN, headers={"Accept-Language": "es"})
    assert r.json()["detail"] == ES


async def test_sin_encabezado_usa_idioma_por_defecto_en(app_client, active_admin_user, monkeypatch):
    monkeypatch.setattr(get_settings(), "DEFAULT_LANGUAGE", "en")
    r = await app_client.post(URL, json=LOGIN)
    assert r.json()["detail"] == EN


async def test_idioma_no_soportado_cae_al_defecto(app_client, active_admin_user, monkeypatch):
    monkeypatch.setattr(get_settings(), "DEFAULT_LANGUAGE", "en")
    r = await app_client.post(URL, json=LOGIN, headers={"Accept-Language": "fr"})
    assert r.json()["detail"] == EN


async def test_error_de_validacion_traducido(app_client, active_admin_user):
    r = await app_client.post(URL, json={}, headers={"Accept-Language": "en"})
    assert r.status_code == 422
    assert r.json()["detail"].startswith("Invalid data in:")


async def _token(client):
    r = await client.post(URL, json={"email": "admin@acme-demo.com", "password": "SuperSecret123"})
    return {"Authorization": f"Bearer {r.json()['access_token']}"}


async def test_me_devuelve_idioma_y_patch_lo_cambia(app_client, active_admin_user):
    h = await _token(app_client)
    assert (await app_client.get("/api/v1/auth/me", headers=h)).json()["language"] in ("en", "es")  # en la suite completa el conftest deja a los usuarios de prueba en es
    r = await app_client.patch("/api/v1/auth/me", json={"language": "es"}, headers=h)
    assert r.status_code == 200 and r.json()["language"] == "es"
    assert (await app_client.get("/api/v1/auth/me", headers=h)).json()["language"] == "es"
    # Cambiar solo el idioma no toca el nombre.
    assert r.json()["full_name"] == active_admin_user.full_name


async def test_patch_me_idioma_invalido(app_client, active_admin_user):
    h = await _token(app_client)
    r = await app_client.patch("/api/v1/auth/me", json={"language": "fr"}, headers=h)
    assert r.status_code == 422
    r = await app_client.patch("/api/v1/auth/me", json={}, headers=h)
    assert r.status_code == 422


async def test_admin_cambia_idioma_desde_usuarios(app_client, active_admin_user):
    h = await _token(app_client)
    r = await app_client.patch(f"/api/v1/users/{active_admin_user.id}", json={"language": "es"}, headers=h)
    assert r.status_code == 200 and r.json()["language"] == "es"
