"""Catálogo de traducciones del backend (plan docs/plan-ingles-espanol.md, F3).

Para cada módulo de `MODULES_CHECKED`:

- Un error de dominio (`raise XxxError(...)`) no usa f-string ni concatena
  textos: el mensaje es una plantilla constante con `{variables}` y los valores
  van en `params=`.
- Cada mensaje (también los de `HTTPException`, `N_()` y `t()`) está en
  `app/locales/en.json` con las mismas variables.
- Las claves de `params=` son las variables de la plantilla.

Para revisar otro módulo basta con agregarlo a `MODULES_CHECKED`.
"""
import ast
import json
import re
from pathlib import Path

import pytest

APP = Path(__file__).resolve().parent.parent / "app"
EN = json.loads((APP / "locales" / "en.json").read_text(encoding="utf-8"))

MODULES_CHECKED = ["field_ops", "attendance", "billing", "payments", "finance", "accounting",
                   # Los de José (reparto del plan de idioma).
                   "cases", "crm", "programs", "users", "auth", "warehouse", "search", "imports", "organizations",
                   "notifications"]

_PLACEHOLDER = re.compile(r"\{(\w+)\}")
_DOMAIN_ERRORS = {
    "DomainError", "NotFoundError", "ConflictError", "InvalidInputError", "AuthenticationError",
    "ForbiddenError", "ExternalServiceError",
}


def _files(module: str) -> list[Path]:
    return sorted(p for p in (APP / "modules" / module).rglob("*.py") if "__pycache__" not in p.parts)


def _call_name(call: ast.Call) -> str:
    f = call.func
    return f.id if isinstance(f, ast.Name) else getattr(f, "attr", "")


def _message_arg(call: ast.Call, kwarg: str = "message") -> ast.expr | None:
    if call.args:
        return call.args[0]
    return next((k.value for k in call.keywords if k.arg == kwarg), None)


def _scan(module: str):
    """Devuelve (problemas, mensajes {msgid: [lugares]}, plantillas con params)."""
    problems: list[str] = []
    messages: dict[str, list[str]] = {}
    with_params: list[tuple[str, str, set[str]]] = []

    def add(msgid: str, where: str) -> None:
        messages.setdefault(msgid, []).append(where)

    for path in _files(module):
        rel = f"{path.relative_to(APP.parent)}"
        tree = ast.parse(path.read_text(encoding="utf-8"))
        raised: set[int] = set()
        for node in ast.walk(tree):
            if isinstance(node, ast.Raise) and isinstance(node.exc, ast.Call) and _call_name(node.exc) in _DOMAIN_ERRORS:
                call = node.exc
                raised.add(id(call))
                where = f"{rel}:{node.lineno}"
                arg = _message_arg(call)
                if isinstance(arg, ast.Constant) and isinstance(arg.value, str):
                    add(arg.value, where)
                    params = next((k.value for k in call.keywords if k.arg == "params"), None)
                    keys = None
                    if isinstance(params, ast.Dict) and all(isinstance(k, ast.Constant) for k in params.keys):
                        keys = {k.value for k in params.keys}
                    placeholders = set(_PLACEHOLDER.findall(arg.value))
                    if keys is None and params is None and placeholders:
                        problems.append(f"{where}: el mensaje tiene variables {placeholders} pero no pasa params=")
                    elif keys is not None and keys != placeholders:
                        problems.append(f"{where}: params {sorted(keys)} no coincide con las variables {sorted(placeholders)}")
                elif isinstance(arg, ast.JoinedStr):
                    problems.append(f"{where}: f-string como mensaje de error; usa una plantilla con params=")
                elif isinstance(arg, ast.BinOp):
                    problems.append(f"{where}: mensaje armado con +/%; usa una plantilla con params=")
                # Name u otra expresión: el texto se marca con N_() donde se escribe.
            elif isinstance(node, ast.Call):
                name = _call_name(node)
                if name in {"N_", "t", "tr"} and node.args and isinstance(node.args[0], ast.Constant) \
                        and isinstance(node.args[0].value, str):
                    add(node.args[0].value, f"{rel}:{node.lineno}")
                elif name in {"N_", "t", "tr"} and node.args and isinstance(node.args[0], ast.JoinedStr):
                    problems.append(f"{rel}:{node.lineno}: f-string dentro de {name}()")
                elif name == "HTTPException":
                    detail = next((k.value for k in node.keywords if k.arg == "detail"), None)
                    if isinstance(detail, ast.Constant) and isinstance(detail.value, str):
                        add(detail.value, f"{rel}:{node.lineno}")
                    elif isinstance(detail, ast.JoinedStr):
                        problems.append(f"{rel}:{node.lineno}: f-string en HTTPException")
    return problems, messages


@pytest.mark.parametrize("module", MODULES_CHECKED)
def test_errores_sin_f_string_y_con_params(module):
    problems, _ = _scan(module)
    assert not problems, "\n".join(problems)


@pytest.mark.parametrize("module", MODULES_CHECKED)
def test_mensajes_en_catalogo_ingles_con_las_mismas_variables(module):
    _, messages = _scan(module)
    missing = sorted(m for m in messages if m not in EN)
    assert not missing, f"Faltan en app/locales/en.json ({module}):\n" + "\n".join(
        f"  {m!r}  <- {messages[m][0]}" for m in missing)
    bad = [m for m in messages if sorted(_PLACEHOLDER.findall(m)) != sorted(_PLACEHOLDER.findall(EN[m]))]
    assert not bad, "Variables distintas entre español e inglés:\n" + "\n".join(f"  {m!r}" for m in bad)


def test_catalogo_sin_valores_vacios():
    vacios = [k for k, v in EN.items() if not isinstance(v, str) or not v.strip()]
    assert not vacios, vacios


def test_error_con_params_se_traduce_y_conserva_el_español():
    from app.shared.error_handlers import domain_detail
    from app.shared.errors import InvalidInputError
    from app.shared.i18n import use_locale

    exc = InvalidInputError("El rango debe ser de 1 a {maximo} días.", code="invalid_range", params={"maximo": 31})
    assert exc.message == "El rango debe ser de 1 a 31 días."  # logs y pruebas, siempre en español
    with use_locale("es"):
        assert domain_detail(exc) == "El rango debe ser de 1 a 31 días."
    with use_locale("en"):
        assert domain_detail(exc) == "The range must be 1 to 31 days."


def test_params_de_texto_tambien_se_traducen():
    from app.shared.error_handlers import domain_detail
    from app.shared.errors import InvalidInputError
    from app.shared.i18n import use_locale

    exc = InvalidInputError(
        "No se puede cerrar la instalación. Falta: {faltan}.", code="installation_incomplete",
        params={"faltan": "Guardar la lista de equipos instalados; Registrar al menos un equipo instalado (marca, modelo y serial)"},
    )
    with use_locale("en"):
        assert domain_detail(exc) == (
            "Can't close the installation. Missing: Save the list of installed equipment; "
            "Record at least one installed piece of equipment (make, model and serial number).")


def test_plan_de_cuentas_se_traduce_solo_si_conserva_el_nombre_de_fabrica():
    from app.modules.accounting.chart import DEFAULT_CHART, account_name
    from app.shared.i18n import use_locale

    assert len(DEFAULT_CHART) == 34
    for code, name, *_ in DEFAULT_CHART:
        assert name in EN, f"cuenta {code}: «{name}» no está en el catálogo inglés"
    with use_locale("en"):
        assert account_name("1100", "Cuentas por cobrar") == "Accounts receivable"
        assert account_name("1100", "Deudores clientes") == "Deudores clientes"  # renombrada por la organización
    with use_locale("es"):
        assert account_name("1100", "Cuentas por cobrar") == "Cuentas por cobrar"
