"""Encryption for QuickBooks OAuth tokens."""
import base64
import hashlib

from cryptography.fernet import Fernet, InvalidToken

from app.core.config import get_settings
from app.shared.errors import ExternalServiceError


def _fernet() -> Fernet:
    settings = get_settings()
    key = settings.QBO_ENCRYPTION_KEY or settings.PAYMENTS_ENCRYPTION_KEY
    if not key:
        if settings.ENVIRONMENT not in ("development", "test"):
            raise ExternalServiceError(
                "Falta QBO_ENCRYPTION_KEY para guardar la conexión de QuickBooks.",
                code="quickbooks_key_missing",
            )
        key = base64.urlsafe_b64encode(hashlib.sha256(("quickbooks:" + settings.JWT_SECRET_KEY).encode()).digest()).decode()
    return Fernet(key.encode() if isinstance(key, str) else key)


def encrypt(value: str) -> str:
    return _fernet().encrypt(value.encode()).decode()


def decrypt(value: str) -> str:
    try:
        return _fernet().decrypt(value.encode()).decode()
    except InvalidToken:
        raise ExternalServiceError(
            "No se pudo leer la conexión de QuickBooks; vuelve a conectarla.",
            code="quickbooks_token_unreadable",
        ) from None
