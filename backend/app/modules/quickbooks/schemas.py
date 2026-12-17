from datetime import datetime
from uuid import UUID

from pydantic import BaseModel, ConfigDict


class QuickBooksStatus(BaseModel):
    configured: bool
    connected: bool
    status: str
    realm_id: str | None = None
    environment: str | None = None
    access_token_expires_at: datetime | None = None
    last_synced_at: datetime | None = None
    last_error: str | None = None
    income_account_id: str | None = None
    expense_account_id: str | None = None
    tax_code_id: str | None = None
    deposit_account_id: str | None = None
    default_item_id: str | None = None
    equipment_item_id: str | None = None
    contractor_account_id: str | None = None
    field_expense_account_id: str | None = None
    expense_cash_account_id: str | None = None
    expense_card_account_id: str | None = None


class QuickBooksConnectResponse(BaseModel):
    authorization_url: str
    expires_at: datetime


class QuickBooksMappingSettings(BaseModel):
    income_account_id: str | None = None
    expense_account_id: str | None = None
    tax_code_id: str | None = None
    deposit_account_id: str | None = None
    default_item_id: str | None = None
    equipment_item_id: str | None = None
    contractor_account_id: str | None = None
    field_expense_account_id: str | None = None
    expense_cash_account_id: str | None = None
    expense_card_account_id: str | None = None


class QuickBooksBackfillRequest(BaseModel):
    entities: list[str] = ["Customer", "Project", "Quote", "Invoice", "Payment"]
    since: datetime | None = None
    limit: int = 5000
    execute: bool = False


class QuickBooksBackfillResponse(BaseModel):
    dry_run: bool
    candidates: int
    queued: int
    entity_counts: dict[str, int]


class QuickBooksSyncLogResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    direction: str
    entity_type: str
    local_id: str | None
    qbo_id: str | None
    operation: str
    status: str
    idempotency_key: str | None
    request_id: str | None
    error_code: str | None
    error_message: str | None
    created_at: datetime


class QuickBooksRemoteRecordResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    entity_type: str
    qbo_id: str
    payload: dict
    remote_updated_at: datetime | None
    deleted_at: datetime | None
    updated_at: datetime


class QuickBooksPayableResponse(BaseModel):
    entity_type: str
    qbo_id: str
    vendor_id: str | None = None
    vendor_name: str | None = None
    number: str | None = None
    transaction_date: str | None = None
    due_date: str | None = None
    total: str | None = None
    balance: str | None = None
    status: str | None = None
    deleted: bool = False
