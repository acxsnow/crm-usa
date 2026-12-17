"""Small HTTP client for Intuit's QuickBooks Online OAuth/API endpoints."""
import base64
from datetime import datetime, timedelta, timezone
from urllib.parse import urlencode

import httpx

from app.core.config import get_settings
from app.shared.errors import ExternalServiceError

OAUTH_URL = "https://appcenter.intuit.com/connect/oauth2"
TOKEN_URL = "https://oauth.platform.intuit.com/oauth2/v1/tokens/bearer"
QBO_HOSTS = {
    "sandbox": "https://sandbox-quickbooks.api.intuit.com",
    "production": "https://quickbooks.api.intuit.com",
}
TIMEOUT = 20.0


def configured() -> bool:
    settings = get_settings()
    return bool(settings.QBO_CLIENT_ID and settings.QBO_CLIENT_SECRET and settings.QBO_REDIRECT_URI)


def authorization_url(state: str) -> str:
    settings = get_settings()
    if not configured():
        raise ExternalServiceError(
            "QuickBooks no está configurado: faltan las credenciales de Intuit o la URL de retorno.",
            code="quickbooks_not_configured",
        )
    query = urlencode({
        "client_id": settings.QBO_CLIENT_ID,
        "response_type": "code",
        "scope": "com.intuit.quickbooks.accounting",
        "redirect_uri": settings.QBO_REDIRECT_URI,
        "state": state,
    })
    return f"{OAUTH_URL}?{query}"


async def _token_request(data: dict[str, str]) -> dict:
    settings = get_settings()
    if not configured():
        raise ExternalServiceError("QuickBooks no está configurado.", code="quickbooks_not_configured")
    credentials = base64.b64encode(f"{settings.QBO_CLIENT_ID}:{settings.QBO_CLIENT_SECRET}".encode()).decode()
    headers = {
        "Authorization": f"Basic {credentials}",
        "Accept": "application/json",
        "Content-Type": "application/x-www-form-urlencoded",
    }
    async with httpx.AsyncClient(timeout=TIMEOUT) as client:
        response = await client.post(TOKEN_URL, data=data, headers=headers)
    payload = response.json() if response.headers.get("content-type", "").startswith("application/json") else {}
    if response.status_code >= 400:
        raise ExternalServiceError(
            "Intuit rechazó la conexión de QuickBooks.",
            code="quickbooks_oauth_error",
            params={"status": response.status_code},
        )
    return payload


async def exchange_code(code: str) -> dict:
    settings = get_settings()
    return await _token_request({"grant_type": "authorization_code", "code": code, "redirect_uri": settings.QBO_REDIRECT_URI})


async def refresh_token(refresh_token: str) -> dict:
    return await _token_request({"grant_type": "refresh_token", "refresh_token": refresh_token})


def token_expiry(expires_in: int | str | None) -> datetime:
    return datetime.now(timezone.utc) + timedelta(seconds=int(expires_in or 3600))


async def api_request(method: str, path: str, *, access_token: str, realm_id: str, environment: str,
                      json: dict | None = None, params: dict | None = None,
                      request_id: str | None = None) -> dict:
    host = QBO_HOSTS.get(environment, QBO_HOSTS["sandbox"])
    headers = {"Authorization": f"Bearer {access_token}", "Accept": "application/json"}
    if json is not None:
        headers["Content-Type"] = "application/json"
    if request_id:
        headers["Request-Id"] = request_id
    async with httpx.AsyncClient(base_url=host, timeout=TIMEOUT) as client:
        response = await client.request(method, f"/v3/company/{realm_id}{path}", headers=headers, json=json, params=params)
    payload = response.json() if response.headers.get("content-type", "").startswith("application/json") else {}
    if response.status_code >= 400:
        error = ExternalServiceError(
            "QuickBooks rechazó la solicitud.",
            code="quickbooks_api_error",
            params={"status": response.status_code},
        )
        # El motivo que da Intuit (p. ej. 6240 «Duplicate Name Exists Error»):
        # queda en la bitácora para saber qué pasó, sin cambiar el mensaje.
        faults = (payload.get("Fault") or {}).get("Error") or [] if isinstance(payload, dict) else []
        first = faults[0] if faults and isinstance(faults[0], dict) else {}
        error.status = response.status_code
        error.qbo_code = str(first.get("code") or "")
        error.qbo_detail = str(first.get("Detail") or first.get("Message") or "")[:400]
        raise error
    return payload


def error_text(exc: Exception) -> str:
    """El error para la bitácora, con el código y el detalle de Intuit."""
    text = str(exc)
    if getattr(exc, "qbo_code", "") or getattr(exc, "qbo_detail", ""):
        text = f"{text} [{getattr(exc, 'status', '')} {exc.qbo_code}] {exc.qbo_detail}"
    return text[:500]


async def change_data_capture(*, access_token: str, realm_id: str, environment: str,
                              entities: list[str], changed_since: str, request_id: str | None = None) -> dict:
    """Poll Intuit CDC; callers turn returned entities into local jobs."""
    return await api_request(
        "GET", "/cdc", access_token=access_token, realm_id=realm_id, environment=environment,
        params={"entities": ",".join(entities), "changedSince": changed_since}, request_id=request_id,
    )
