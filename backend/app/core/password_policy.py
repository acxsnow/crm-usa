"""Política de contraseñas (pedido del 2 dic 2026).

Una sola regla para las tres puertas por donde se pone una contraseña:
aceptar la invitación, restablecerla con el enlace y la que pone
Administración (`users.set_password`). La pantalla muestra las mismas reglas
mientras se escribe (`frontend/src/lib/passwordPolicy.ts`); aquí se imponen.

Mínimo 12 caracteres (lo que ya pedía el sistema), con al menos una
mayúscula, una minúscula, un número y un carácter especial.
"""
from app.shared.errors import InvalidInputError

MIN_LENGTH = 12
MAX_LENGTH = 128


def password_problems(password: str) -> list[str]:
    """Las reglas que la contraseña no cumple, por código (vacío si sirve)."""
    problems = []
    if len(password) < MIN_LENGTH:
        problems.append("length")
    if not any(c.isupper() for c in password):
        problems.append("upper")
    if not any(c.islower() for c in password):
        problems.append("lower")
    if not any(c.isdigit() for c in password):
        problems.append("number")
    if not any(not c.isalnum() and not c.isspace() for c in password):
        problems.append("special")
    if len(password) > MAX_LENGTH:
        problems.append("too_long")
    return problems


def ensure_strong_password(password: str) -> None:
    if password_problems(password):
        raise InvalidInputError(
            "La contraseña debe tener al menos {min} caracteres, una mayúscula, una minúscula, "
            "un número y un carácter especial.",
            code="weak_password", params={"min": MIN_LENGTH},
        )
