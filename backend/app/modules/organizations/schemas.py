import uuid
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from pydantic import BaseModel, Field, field_validator


class OrganizationSettingsResponse(BaseModel):
    id: uuid.UUID
    name: str
    logo_url: str | None
    primary_address: str | None
    timezone: str
    currency: str
    contact_email: str | None
    contact_phone: str | None
    max_active_users: int

    model_config = {"from_attributes": True}


class OrganizationSettingsUpdate(BaseModel):
    """Con los topes de cada columna: un valor más largo, un nulo en un campo
    obligatorio o una zona horaria inventada daban 500 o 409 engañoso."""
    name: str | None = Field(default=None, min_length=1, max_length=255)
    logo_url: str | None = Field(default=None, max_length=1024)
    primary_address: str | None = Field(default=None, max_length=500)
    timezone: str | None = Field(default=None, min_length=1, max_length=64)
    currency: str | None = Field(default=None, pattern=r"^[A-Z]{3}$")
    contact_email: str | None = Field(default=None, max_length=255)
    contact_phone: str | None = Field(default=None, max_length=64)

    @field_validator("name", "timezone", "currency", mode="before")
    @classmethod
    def _sin_nulo(cls, v):
        if v is None:
            raise ValueError("Este dato es obligatorio.")
        return v.strip() if isinstance(v, str) else v

    @field_validator("timezone")
    @classmethod
    def _zona_existe(cls, v):
        try:
            ZoneInfo(v)
        except (ZoneInfoNotFoundError, ValueError):
            raise ValueError("La zona horaria no existe.") from None
        return v


class RoleResponse(BaseModel):
    code: str
    name: str
    permissions: list[str]


class PermissionResponse(BaseModel):
    code: str
    description: str | None
