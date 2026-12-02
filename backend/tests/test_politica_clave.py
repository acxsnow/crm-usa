"""Política de contraseñas (2 dic 2026): mínimo 12, mayúscula, minúscula,
número y carácter especial, en invitación, restablecer y cambio por
Administración."""
import pytest

from app.core.password_policy import ensure_strong_password, password_problems
from app.shared.errors import InvalidInputError


@pytest.mark.parametrize("clave, falta", [
    ("Corta1!", ["length"]),
    ("todoenminuscula1!", ["upper"]),
    ("TODOENMAYUSCULA1!", ["lower"]),
    ("SinNumerosAqui!", ["number"]),
    ("SinEspecial12345", ["special"]),
    ("Con espacios 12", ["special"]),
    ("ClaveSegura2026!", []),
])
def test_reglas(clave, falta):
    assert password_problems(clave) == falta


def test_debil_lanza_error_con_codigo():
    with pytest.raises(InvalidInputError) as e:
        ensure_strong_password("clavedebil")
    assert e.value.code == "weak_password"


async def test_las_tres_puertas_rechazan_la_debil(app_client, active_admin_user, active_technician_user):
    login = await app_client.post("/api/v1/auth/login",
                                  json={"email": active_admin_user.email, "password": "SuperSecret123"})
    h = {"Authorization": f"Bearer {login.json()['access_token']}"}
    for url, body in (
        ("/api/v1/auth/invitations/accept", {"token": "x", "password": "SuperSecret123"}),
        ("/api/v1/auth/password-reset/confirm", {"token": "x", "new_password": "SuperSecret123"}),
        (f"/api/v1/users/{active_technician_user.id}/password", {"new_password": "SuperSecret123"}),
    ):
        r = await app_client.post(url, json=body, headers=h)
        assert r.status_code == 400 and r.json()["code"] == "weak_password", (url, r.text)


async def test_el_mensaje_sale_en_ingles(app_client):
    r = await app_client.post("/api/v1/auth/invitations/accept", json={"token": "x", "password": "debil"},
                              headers={"Accept-Language": "en"})
    assert r.status_code == 400
    assert "uppercase letter" in r.json()["detail"], r.text
