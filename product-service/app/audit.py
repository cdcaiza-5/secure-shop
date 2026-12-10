"""Utilidades de auditoría para cambios de productos.

Los snapshots se guardan en JSONB y conservan los valores de negocio sin
serializar directamente UUID, Decimal ni datetime. La escritura del producto
y su registro de auditoría se realiza en la misma transacción desde
``app.crud.product``.

La verificación SQL del comportamiento append-only está en
``app/db/audit_verification.sql``.
"""

from datetime import date, datetime, time
from decimal import Decimal
from enum import Enum
from typing import Any
from uuid import UUID

from app.models.audit_log import AuditLog
from app.models.product import Product
from app.schemas.auth import AuthenticatedUser


AUDIT_ENTITY_PRODUCT = "Product"

AUDIT_ACTION_CREATE = "CREATE"
AUDIT_ACTION_UPDATE = "UPDATE"
AUDIT_ACTION_DELETE = "DELETE"

AUDIT_SENSITIVE_FIELDS = frozenset(
    {
        "api_key",
        "apikey",
        "authorization",
        "credential",
        "credentials",
        "hashed_password",
        "password",
        "password_hash",
        "passwordhash",
        "refresh_token",
        "secret",
        "token",
        "access_token",
    }
)


def _is_sensitive_field(
    field_name: str,
) -> bool:
    normalized = field_name.lower()

    return (
        normalized in AUDIT_SENSITIVE_FIELDS
        or "password" in normalized
        or "secret" in normalized
        or "token" in normalized
    )


def serialize_audit_value(
    value: Any,
) -> Any:
    if isinstance(value, UUID):
        return str(value)

    if isinstance(value, Decimal):
        return str(value)

    if isinstance(value, (datetime, date, time)):
        return value.isoformat()

    if isinstance(value, Enum):
        return serialize_audit_value(value.value)

    if isinstance(value, dict):
        return {
            str(key): serialize_audit_value(item)
            for key, item in value.items()
            if not _is_sensitive_field(str(key))
        }

    if isinstance(value, (list, tuple, set, frozenset)):
        return [
            serialize_audit_value(item)
            for item in value
        ]

    return value


def product_audit_snapshot(
    product: Product,
) -> dict[str, Any]:
    return {
        column.name: serialize_audit_value(
            getattr(product, column.name)
        )
        for column in Product.__table__.columns
        if not _is_sensitive_field(column.name)
    }


def build_product_audit_log(
    *,
    actor: AuthenticatedUser,
    action: str,
    product_id: UUID,
    before_data: dict[str, Any] | None,
    after_data: dict[str, Any] | None,
) -> AuditLog:
    return AuditLog(
        actor_user_id=actor.userId,
        actor_username=actor.username,
        action=action,
        entity_type=AUDIT_ENTITY_PRODUCT,
        entity_id=product_id,
        before_data=before_data,
        after_data=after_data,
    )
