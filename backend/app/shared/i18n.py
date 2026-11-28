"""Traducción de los textos del backend.

El español es el `msgid`: el código sigue escribiendo el mensaje en español y
`t()` lo devuelve en el idioma activo. El catálogo `app/locales/en.json` es
{español: inglés}; si un texto no está en el catálogo se devuelve tal cual.
Las variables van como `{nombre}` y se pasan con `t(msgid, nombre=...)`.

El idioma sale de `Accept-Language` (middleware en `app/main.py`), de
`use_locale()` (tareas en segundo plano, correos) o de `DEFAULT_LANGUAGE`.
"""
import json
from contextlib import contextmanager
from functools import lru_cache
from pathlib import Path
from typing import Iterator

from app.core.config import get_settings
from app.shared.request_context import get_locale, set_locale

SUPPORTED_LANGUAGES = ("en", "es")
_CATALOG_DIR = Path(__file__).resolve().parent.parent / "locales"


@lru_cache(maxsize=None)
def _catalog(lang: str) -> dict[str, str]:
    path = _CATALOG_DIR / f"{lang}.json"
    if not path.exists():
        return {}
    return json.loads(path.read_text(encoding="utf-8"))


def normalize_language(value: str | None) -> str | None:
    """`en-US,en;q=0.9` -> `en`; devuelve None si no es un idioma soportado."""
    if not value:
        return None
    for part in value.split(","):
        code = part.split(";")[0].strip().lower().split("-")[0]
        if code in SUPPORTED_LANGUAGES:
            return code
    return None


def current_language() -> str:
    return get_locale() or get_settings().DEFAULT_LANGUAGE


def N_(msgid: str) -> str:
    """Marca un texto para el catálogo sin traducirlo todavía (constantes y
    diccionarios que se traducen al armar la respuesta)."""
    return msgid


def recipient_language(value: str | None) -> str:
    """Idioma de quien recibe un correo, SMS, aviso o documento: el suyo
    (`users.language`, `customers.preferred_language`) o, sin dato, el por defecto."""
    return normalize_language(value) or get_settings().DEFAULT_LANGUAGE


def t(msgid: str, **params: object) -> str:
    lang = current_language()
    text = msgid if lang == "es" else _catalog(lang).get(msgid, msgid)
    if params:
        try:
            return text.format(**params)
        except (KeyError, IndexError, ValueError):
            return text
    return text


def t_map(labels: dict[str, str]) -> dict[str, str]:
    """Traduce los valores de un catálogo de etiquetas ({código: etiqueta})."""
    return {k: t(v) for k, v in labels.items()}


@contextmanager
def use_locale(lang: str | None) -> Iterator[None]:
    """Fija el idioma dentro del bloque (tareas en segundo plano, correos)."""
    previous = get_locale()
    set_locale(normalize_language(lang))
    try:
        yield
    finally:
        set_locale(previous)
