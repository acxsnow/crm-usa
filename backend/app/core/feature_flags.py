"""Runtime gates for modules that can be retired without deleting their data.

The QuickBooks cutover is intentionally reversible: Q4 changes environment
flags, not the database schema or the old accounting/Plaid code. Keeping the
checks in one place also prevents a hidden API route from continuing to write
to a module that has been retired from the UI.
"""
from fastapi import HTTPException, status

from app.core.config import get_settings


def accounting_enabled() -> bool:
    return get_settings().ACCOUNTING_MODULE_ENABLED


def bankfeeds_enabled() -> bool:
    return get_settings().BANKFEEDS_MODULE_ENABLED


def require_accounting_enabled() -> None:
    if not accounting_enabled():
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="La contabilidad propia está desactivada; QuickBooks Online es la fuente contable.",
        )


def require_bankfeeds_enabled() -> None:
    if not bankfeeds_enabled():
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="La banca con Plaid está desactivada; los bancos y tarjetas se consultan en QuickBooks Online.",
        )


def payables_enabled() -> bool:
    return get_settings().PAYABLES_MODULE_ENABLED


def reconciliation_enabled() -> bool:
    return get_settings().RECONCILIATION_MODULE_ENABLED


def require_payables_enabled() -> None:
    if not payables_enabled():
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Las cuentas por pagar del CRM están desactivadas; las facturas de proveedor se registran en QuickBooks Online.",
        )


def require_reconciliation_enabled() -> None:
    if not reconciliation_enabled():
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="La conciliación bancaria del CRM está desactivada; los bancos se concilian en QuickBooks Online.",
        )
