"""Buscar sin tildes y el teléfono por sus números (22 dic 2026, pedido de Mariana).

«lopez» encuentra «López» y «8184033776» encuentra «(818) 403-3776», en el
buscador general y en «Inspecciones eléctricas».

- Extensión `unaccent` y la función `f_unaccent(text)`: la de la extensión no
  es IMMUTABLE y Postgres no deja indexar con ella, así que se envuelve con el
  diccionario fijo (la forma usual). Render la permite sin superusuario.
- Los índices de trigramas de la 0085 sobre nombre del cliente y dirección del
  expediente pasan a ser sobre `f_unaccent(columna)`, que es lo que ahora
  compara la búsqueda (`app/shared/text_search.contiene`). El del número de
  expediente se queda como está: los números se comparan tal cual.
- Índices nuevos sin tildes en nombre, dirección y notas de la inspección.
- Correo principal y adicionales del cliente, tal cual.
- Teléfono principal y adicionales del cliente, solo con sus números
  (`regexp_replace(..., '[^0-9]', '', 'g')`, igual a
  `app/shared/text_search.solo_digitos`).

Se probó también `translate()` en vez de `unaccent`: costaba cinco veces más.

Solo crea la extensión, una función e índices: no toca datos. Las expresiones
tienen que ser idénticas a las que arma el código; si cambian allá, cambian aquí.
Solo Postgres; en SQLite (pruebas) no hace nada.
"""
from alembic import op

revision = "0086"
down_revision = "0085"
branch_labels = None
depends_on = None

TEXTO = (
    ("ix_customers_legal_name_trgm", "customers", "legal_name"),
    ("ix_cases_address_street_trgm", "cases", "address_street"),
    ("ix_cases_address_unit_trgm", "cases", "address_unit"),
    ("ix_cases_address_city_trgm", "cases", "address_city"),
)

# Nuevos, sin versión en la 0085: los datos propios de la inspección.
INSPECCIONES = (
    ("ix_electrical_inspections_label_trgm", "independent_label"),
    ("ix_electrical_inspections_address_trgm", "independent_address"),
    ("ix_electrical_inspections_notes_trgm", "notes"),
)

TELEFONO = (
    ("ix_customers_main_phone_digits_trgm", "main_phone"),
    ("ix_customers_extra_phones_digits_trgm", "CAST(extra_phones AS VARCHAR)"),
)

# Correos del cliente tal cual (el buscador general los compara sin quitar tildes).
CORREOS = (
    ("ix_customers_email_trgm", "email"),
    ("ix_customers_extra_emails_trgm", "CAST(extra_emails AS VARCHAR)"),
)


def _es_postgres() -> bool:
    return op.get_bind().dialect.name == "postgresql"


def upgrade() -> None:
    if not _es_postgres():
        return
    op.execute("CREATE EXTENSION IF NOT EXISTS unaccent")
    op.execute(
        "CREATE OR REPLACE FUNCTION f_unaccent(text) RETURNS text "
        "LANGUAGE sql IMMUTABLE PARALLEL SAFE STRICT "
        "AS $$ SELECT public.unaccent('public.unaccent', $1) $$"
    )
    for nombre, tabla, columna in TEXTO:
        op.execute(f"DROP INDEX IF EXISTS {nombre}")
        op.execute(
            f"CREATE INDEX IF NOT EXISTS {nombre} ON {tabla} "
            f"USING gin (f_unaccent({columna}) gin_trgm_ops)"
        )
    for nombre, columna in INSPECCIONES:
        op.execute(
            f"CREATE INDEX IF NOT EXISTS {nombre} ON electrical_inspections "
            f"USING gin (f_unaccent({columna}) gin_trgm_ops)"
        )
    for nombre, expresion in TELEFONO:
        op.execute(
            f"CREATE INDEX IF NOT EXISTS {nombre} ON customers "
            f"USING gin (regexp_replace({expresion}, '[^0-9]', '', 'g') gin_trgm_ops)"
        )
    for nombre, expresion in CORREOS:
        op.execute(f"CREATE INDEX IF NOT EXISTS {nombre} ON customers USING gin (({expresion}) gin_trgm_ops)")


def downgrade() -> None:
    if not _es_postgres():
        return
    for nombre, _ in TELEFONO + CORREOS + INSPECCIONES:
        op.execute(f"DROP INDEX IF EXISTS {nombre}")
    # Vuelven los índices de la 0085, sobre la columna tal cual.
    for nombre, tabla, columna in TEXTO:
        op.execute(f"DROP INDEX IF EXISTS {nombre}")
        op.execute(
            f"CREATE INDEX IF NOT EXISTS {nombre} ON {tabla} USING gin ({columna} gin_trgm_ops)"
        )
    op.execute("DROP FUNCTION IF EXISTS f_unaccent(text)")
    # La extensión se deja, como pg_trgm en la 0085.
