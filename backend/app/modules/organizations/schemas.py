import uuid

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
    # Datos de la empresa en los documentos (17 dic 2026).
    license_number: str | None = None
    has_logo: bool = False

    model_config = {"from_attributes": True}

class OrganizationSettingsUpdate(BaseModel):
    name: str | None = Field(default=None, max_length=255)
    logo_url: str | None = Field(default=None, max_length=1024)
    primary_address: str | None = Field(default=None, max_length=500)
    timezone: str | None = None
    currency: str | None = None
    contact_email: str | None = Field(default=None, max_length=255)
    contact_phone: str | None = Field(default=None, max_length=64)
    license_number: str | None = Field(default=None, max_length=64)

    @field_validator("name", "logo_url", "primary_address", "contact_email", "contact_phone", "license_number",
                     mode="before")
    @classmethod
    def _limpiar(cls, value):
        # Espacios de más fuera; un campo vacío queda sin dato.
        if isinstance(value, str):
            value = " ".join(value.split())
            return value or None
        return value

    @field_validator("name")
    @classmethod
    def _nombre_obligatorio(cls, value):
        # La empresa no se queda sin nombre: sale en el acta, la factura y los correos.
        if value is None:
            raise ValueError("El nombre de la empresa es obligatorio.")
        return value

class RoleResponse(BaseModel):
    code: str
    name: str
    permissions: list[str]

class PermissionResponse(BaseModel):
    code: str
    description: str | None
