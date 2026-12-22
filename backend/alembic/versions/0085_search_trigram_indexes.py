"""Índices de trigramas para buscar por texto (22 dic 2026).

Mariana pidió buscar las inspecciones eléctricas por dirección, cliente o
expediente, en su pantalla y en el buscador general. Esas búsquedas son
`ILIKE '%texto%'`, que con un índice normal no se aceleran: la base recorre la
tabla entera. Con `pg_trgm` y un índice GIN de trigramas sí. Medido en
Postgres con 34 mil clientes, 49 mil expedientes y 3 mil inspecciones (unas 30
veces producción): la búsqueda de inspecciones pasó de 90–290 ms a 9–24 ms.
Una palabra de 2 letras no alcanza a formar trigramas y recorre la tabla igual
(sigue siendo rápida a este tamaño).

El buscador general también los puede usar donde busca solo por esas columnas.

Solo agrega índices: no cambia datos. Solo en Postgres (las pruebas usan
SQLite y no los necesitan). `pg_trgm` es una extensión «de confianza» desde
Postgres 13: la crea el dueño de la base sin ser superusuario (así es en Render).
"""
from alembic import op

revision = "0085"
down_revision = "0084"
branch_labels = None
depends_on = None

INDICES = (
    ("ix_customers_legal_name_trgm", "customers", "legal_name"),
    ("ix_cases_case_number_trgm", "cases", "case_number"),
    ("ix_cases_address_street_trgm", "cases", "address_street"),
    ("ix_cases_address_unit_trgm", "cases", "address_unit"),
    ("ix_cases_address_city_trgm", "cases", "address_city"),
)


def upgrade() -> None:
    if op.get_bind().dialect.name != "postgresql":
        return
    op.execute("CREATE EXTENSION IF NOT EXISTS pg_trgm")
    for nombre, tabla, columna in INDICES:
        op.execute(f"CREATE INDEX IF NOT EXISTS {nombre} ON {tabla} USING gin ({columna} gin_trgm_ops)")


def downgrade() -> None:
    if op.get_bind().dialect.name != "postgresql":
        return
    for nombre, _, _ in INDICES:
        op.execute(f"DROP INDEX IF EXISTS {nombre}")
    # La extensión se deja: otra cosa pudo empezar a usarla.
