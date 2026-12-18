"""Nombre visible de un adjunto (pedido del cliente, 9 y 16 dic 2026).

Común a todos los módulos que guardan archivos. Es solo el nombre que se ve en
la app: el archivo en el disco, su ruta, su categoría y las reglas que dependen
de ella no cambian. Vacío significa «volver al nombre original»."""
import re
import unicodedata

from pydantic import BaseModel, Field

MAX_DISPLAY_NAME = 120

_ESPACIOS = re.compile(r"\s+")


def clean_display_name(value: str | None) -> str | None:
    """Sin caracteres de control ni espacios de sobra, con tope de largo.
    Devuelve None si queda vacío (se muestra otra vez el nombre original)."""
    if value is None:
        return None
    texto = "".join(c for c in value if unicodedata.category(c)[0] != "C" or c in " \t")
    texto = _ESPACIOS.sub(" ", texto).strip()
    return texto[:MAX_DISPLAY_NAME] or None


class DisplayNameIn(BaseModel):
    """Cuerpo de las rutas que renombran un adjunto. Vacío o null vuelve al
    nombre original."""
    display_name: str | None = Field(default=None, max_length=500)


def is_document_mime(mime: str | None) -> bool:
    """Documento (PDF y otros) frente a foto o video, para las pestañas de la
    lista de archivos."""
    m = (mime or "").lower()
    return not (m.startswith("image/") or m.startswith("video/"))


def kind_filter(mime_column, kind: str | None):
    """Filtro SQL de las pestañas: `photo` (fotos y videos) o `document` (el
    resto, también sin tipo conocido). None: sin filtro."""
    from sqlalchemy import func, or_, true

    if kind is None:
        return true()
    m = func.lower(func.coalesce(mime_column, ""))
    media = or_(m.like("image/%"), m.like("video/%"))
    return media if kind == "photo" else ~media


def name_filter(display_column, original_column, q: str | None):
    """Búsqueda por nombre visible o, si no tiene, por el nombre original."""
    from sqlalchemy import func, true

    texto = (q or "").strip()
    if not texto:
        return true()
    patron = "%" + texto.lower().replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%"
    return func.lower(func.coalesce(display_column, original_column, "")).like(patron, escape="\\")
