"""Canonical HMAC signatures for product business data."""

import base64
import hashlib
import hmac
import json
import logging
from datetime import timezone
from decimal import Decimal, ROUND_HALF_UP
from typing import Any

from fastapi import HTTPException

from app.models.product import Product

logger = logging.getLogger(__name__)


class ProductIntegrityError(Exception):
    """Raised when a stored product signature does not match its data."""


class ProductIntegrity:
    def __init__(self, current_version: str, current_key: str, previous_keys: dict[str, str] | None = None):
        self.current_version = current_version
        self.keys = {
            version: base64.b64decode(value, validate=True)
            for version, value in (previous_keys or {}).items()
        }
        self.keys[current_version] = base64.b64decode(current_key, validate=True)

    @staticmethod
    def canonical_payload(product: Product) -> bytes:
        price = product.precio_venta
        if not isinstance(price, Decimal):
            price = Decimal(str(price))
        deleted_at = product.fecha_eliminacion
        if deleted_at is not None:
            if deleted_at.tzinfo is None:
                raise ValueError("Product deletion timestamp must include a timezone")
            deleted_at = deleted_at.astimezone(timezone.utc).isoformat(timespec="microseconds")

        payload: dict[str, Any] = {
            "id": str(product.id),
            "sku": product.sku,
            "nombre": product.nombre,
            "descripcion": product.descripcion,
            "marca": product.marca,
            "precio_venta": format(price.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP), ".2f"),
            "stock": int(product.stock),
            "stock_minimo": int(product.stock_minimo),
            "estado": bool(product.estado),
            "fecha_eliminacion": deleted_at,
        }
        return json.dumps(
            payload,
            ensure_ascii=False,
            sort_keys=True,
            separators=(",", ":"),
        ).encode("utf-8")

    def sign(self, product: Product) -> str:
        key = self.keys[self.current_version]
        product.integrity_key_version = self.current_version
        return hmac.new(key, self.canonical_payload(product), hashlib.sha256).hexdigest()

    def verify(self, product: Product) -> bool:
        key = self.keys.get(product.integrity_key_version)
        signature = product.integrity_hmac
        if key is None or not isinstance(signature, str) or len(signature) != 64:
            return False
        expected = hmac.new(key, self.canonical_payload(product), hashlib.sha256).hexdigest()
        return hmac.compare_digest(signature, expected)


def configured_product_integrity() -> ProductIntegrity:
    from app.core.config import settings

    return ProductIntegrity(
        current_version=settings.PRODUCT_INTEGRITY_KEY_VERSION,
        current_key=settings.PRODUCT_INTEGRITY_KEY.get_secret_value(),
        previous_keys=settings.PRODUCT_INTEGRITY_PREVIOUS_KEYS,
    )


def sign_product(product: Product) -> None:
    if product.id is None:
        raise ValueError("Product id must be assigned before signing")
    product.integrity_hmac = configured_product_integrity().sign(product)


def verify_product_integrity(product: Product) -> None:
    if not configured_product_integrity().verify(product):
        # Avoid logging product values, signatures, or keys.
        logger.error("Product integrity verification failed for product_id=%s", product.id)
        raise ProductIntegrityError


def ensure_product_integrity(product: Product) -> None:
    try:
        verify_product_integrity(product)
    except ProductIntegrityError as error:
        raise HTTPException(
            status_code=409,
            detail="No se pudo verificar la integridad del producto",
        ) from error
