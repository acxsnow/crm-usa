"""Patrón de búsqueda «contiene» para `ilike`, con el texto tal cual.

Sin escapar, `%` y `_` funcionan como comodines: buscar «%» trae todo (D-004).
Se usa siempre con `escape=LIKE_ESCAPE`:

    columna.ilike(contains_pattern(q), escape=LIKE_ESCAPE)
"""
import re
import unicodedata

from sqlalchemy import String
from sqlalchemy.ext.compiler import compiles
from sqlalchemy.sql.functions import FunctionElement

LIKE_ESCAPE = "\\"


def contains_pattern(q: str) -> str:
    """El byte nulo se quita: Postgres lo rechaza con un 500 (hallazgo M8 del
    ataque del 24 oct)."""
    texto = q.replace("\x00", "").strip()
    return "%" + texto.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%"


# --- Sin tildes y teléfono por números (22 dic 2026, pedido de Mariana) -------
#
# «lopez» encuentra «López» y «8184033776» encuentra «(818) 403-3776».
# En Postgres usan `f_unaccent` (envoltura IMMUTABLE de la extensión unaccent)
# y `regexp_replace`, indexadas con trigramas en la migración 0086: el SQL que
# sale de aquí tiene que ser idéntico a la expresión de esos índices, por eso
# las constantes van escritas en el texto y no como parámetros.
# En SQLite (las pruebas) se arma lo mismo con replace().
#
# Rendimiento (medido el 22 dic con ~30 veces los datos de producción):
# `unaccent` cuesta el doble que un ILIKE normal en una tabla sin índice y
# `translate` diez veces más, por eso se usa la primera y solo en columnas de
# texto con tildes (nombres, direcciones, títulos y notas; no en correos,
# teléfonos ni números de documento) y desde 3 letras (con menos ningún índice
# ayuda y la función se correría en cada fila).

TILDES = "áéíóúüñàèìòùâêîôûäëïöãõçÁÉÍÓÚÜÑÀÈÌÒÙÂÊÎÔÛÄËÏÖÃÕÇ"
PLANAS = "aeiouunaeiouaeiouaeioaocAEIOUUNAEIOUAEIOUAEIOAOC"
MIN_LETRAS_SIN_TILDES = 3
_SEPARADORES_TELEFONO = " ()-.+/"


class sin_tildes(FunctionElement):
    """La columna sin tildes, para comparar con `quitar_tildes(texto)`."""
    type = String()
    name = "sin_tildes"
    inherit_cache = True


@compiles(sin_tildes, "postgresql")
def _sin_tildes_pg(element, compiler, **kw):
    return "f_unaccent(%s)" % compiler.process(element.clauses, **kw)


@compiles(sin_tildes)
def _sin_tildes_otro(element, compiler, **kw):
    sql = compiler.process(element.clauses, **kw)
    for con, sin in zip(TILDES, PLANAS):
        sql = f"replace({sql}, '{con}', '{sin}')"
    return sql


class solo_digitos(FunctionElement):
    """El teléfono guardado solo con sus números: «(818) 403-3776» → 8184033776."""
    type = String()
    name = "solo_digitos"
    inherit_cache = True


@compiles(solo_digitos, "postgresql")
def _solo_digitos_pg(element, compiler, **kw):
    return "regexp_replace(%s, '[^0-9]', '', 'g')" % compiler.process(element.clauses, **kw)


@compiles(solo_digitos)
def _solo_digitos_otro(element, compiler, **kw):
    sql = compiler.process(element.clauses, **kw)
    for c in _SEPARADORES_TELEFONO:
        sql = f"replace({sql}, '{c}', '')"
    return sql


def quitar_tildes(texto: str) -> str:
    """Lo mismo que hace `unaccent` en la base: «López Ñuñez» → «Lopez Nunez»."""
    descompuesto = unicodedata.normalize("NFD", texto)
    return "".join(c for c in descompuesto if unicodedata.category(c) != "Mn")


def contiene(columna, texto: str):
    """`columna` contiene `texto`, sin importar mayúsculas ni tildes. Para
    columnas de texto con tildes; las palabras de 1 o 2 letras se comparan tal
    cual (ver «Rendimiento» arriba)."""
    texto = texto.replace("\x00", "").strip()
    if len(texto) < MIN_LETRAS_SIN_TILDES:
        return columna.ilike(contains_pattern(texto), escape=LIKE_ESCAPE)
    return sin_tildes(columna).ilike(contains_pattern(quitar_tildes(texto)), escape=LIKE_ESCAPE)


def contiene_tal_cual(columna, texto: str):
    """Para correos, números de documento y códigos: sin quitar tildes."""
    return columna.ilike(contains_pattern(texto), escape=LIKE_ESCAPE)


def digitos_de_telefono(texto: str) -> str | None:
    """Los números de lo que se buscó si parece un teléfono (o un pedazo, desde
    4 números): «818-403», «(818) 403 3776», «+1 818 403 3776». Si trae letras
    o pocos números no es un teléfono y devuelve None."""
    if not texto or re.search(r"[^0-9" + re.escape(_SEPARADORES_TELEFONO) + "]", texto):
        return None
    digitos = re.sub(r"\D", "", texto)
    if len(digitos) == 11 and digitos.startswith("1"):
        digitos = digitos[1:]
    return digitos if len(digitos) >= 4 else None


def telefono_contiene(columna, digitos: str):
    """El teléfono guardado, sin separadores, contiene esos números."""
    return solo_digitos(columna).like("%" + digitos + "%")
