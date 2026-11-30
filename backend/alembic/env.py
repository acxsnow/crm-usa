import asyncio
from logging.config import fileConfig

from alembic import context
from sqlalchemy import pool
from sqlalchemy.ext.asyncio import async_engine_from_config

from app.core.config import get_settings
from app.db.base import Base

# Import all models so they register on Base.metadata before autogenerate runs.
from app.modules.organizations import models as organizations_models  # noqa: F401
from app.modules.users import models as users_models  # noqa: F401
from app.modules.crm import models as crm_models  # noqa: F401
from app.modules.field_ops import models as field_ops_models  # noqa: F401
from app.modules.billing import models as billing_models  # noqa: F401
from app.modules.cases import models as cases_models  # noqa: F401
from app.modules.programs import models as programs_models  # noqa: F401
from app.modules.notifications import models as notifications_models  # noqa: F401
from app.modules.finance import models as finance_models  # noqa: F401
from app.shared import audit_models  # noqa: F401
from app.modules.attendance import models as attendance_models  # noqa: F401
from app.modules.payments import models as payments_models  # noqa: F401
from app.modules.accounting import models as accounting_models  # noqa: F401
from app.modules.quickbooks import models as quickbooks_models  # noqa: F401

config = context.config
settings = get_settings()
config.set_main_option("sqlalchemy.url", settings.DATABASE_URL)

if config.config_file_name is not None:
    fileConfig(config.config_file_name)

target_metadata = Base.metadata


def run_migrations_offline() -> None:
    url = config.get_main_option("sqlalchemy.url")
    context.configure(url=url, target_metadata=target_metadata, literal_binds=True, dialect_opts={"paramstyle": "named"})
    with context.begin_transaction():
        context.run_migrations()


def do_run_migrations(connection) -> None:
    context.configure(connection=connection, target_metadata=target_metadata)
    with context.begin_transaction():
        context.run_migrations()


async def run_migrations_online() -> None:
    connectable = async_engine_from_config(
        config.get_section(config.config_ini_section, {}),
        prefix="sqlalchemy.",
        poolclass=pool.NullPool,
    )
    async with connectable.connect() as connection:
        await connection.run_sync(do_run_migrations)
    await connectable.dispose()


if context.is_offline_mode():
    run_migrations_offline()
else:
    asyncio.run(run_migrations_online())
