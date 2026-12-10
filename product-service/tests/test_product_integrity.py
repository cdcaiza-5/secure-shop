import base64
import os
import unittest
from datetime import datetime, timezone, timedelta
from decimal import Decimal
from pathlib import Path
from uuid import uuid4

TEST_KEY = base64.b64encode(b"t" * 32).decode("ascii")
try:
    configured_test_key = Path("/run/secrets/PRODUCT_INTEGRITY_KEY").read_text().strip()
except OSError:
    configured_test_key = TEST_KEY
os.environ.setdefault("PRODUCT_INTEGRITY_KEY", configured_test_key)
os.environ.setdefault("DB_HOST", "127.0.0.1")
os.environ.setdefault("DB_PORT", "5432")
os.environ.setdefault("DB_NAME", "product_db")
os.environ.setdefault("DB_USER", "product_app")
os.environ.setdefault("DB_PASSWORD", "unit-test-only")
os.environ.setdefault("DB_SSLMODE", "disable")

from fastapi import HTTPException
from pydantic import SecretStr, ValidationError
from sqlalchemy.orm import Session
from unittest.mock import Mock

from app.core.config import Settings
from app.crud.product import create_product, update_product
from app.models import category, product_category  # noqa: F401
from app.models.product import Product
from app.schemas.auth import AuthenticatedUser
from app.schemas.product import ProductCreate, ProductUpdate
from app.security.product_integrity import (
    ProductIntegrity,
    ProductIntegrityError,
    configured_product_integrity,
    ensure_product_integrity,
    verify_product_integrity,
)


class ProductIntegrityUnitTests(unittest.TestCase):
    def setUp(self):
        self.integrity = ProductIntegrity("v1", TEST_KEY)
        self.product = Product(
            id=uuid4(),
            sku="TEST-001",
            nombre="Test product",
            descripcion="unit test",
            marca="SecureShop",
            precio_venta=Decimal("12.30"),
            stock=10,
            stock_minimo=2,
            estado=True,
            fecha_eliminacion=None,
        )
        self.product.integrity_hmac = self.integrity.sign(self.product)

    def test_created_signature_verifies_and_is_sha256_hex(self):
        self.assertEqual(64, len(self.product.integrity_hmac))
        self.assertTrue(self.integrity.verify(self.product))

    def test_price_and_stock_tampering_are_detected(self):
        self.product.precio_venta = Decimal("12.31")
        self.assertFalse(self.integrity.verify(self.product))
        self.product.precio_venta = Decimal("12.30")
        self.product.stock += 1
        self.assertFalse(self.integrity.verify(self.product))

    def test_signature_tampering_and_cross_product_replay_are_detected(self):
        original = self.product.integrity_hmac
        self.product.integrity_hmac = "0" * 64
        self.assertFalse(self.integrity.verify(self.product))
        other = Product(
            id=uuid4(), sku=self.product.sku, nombre=self.product.nombre,
            descripcion=self.product.descripcion, marca=self.product.marca,
            precio_venta=self.product.precio_venta, stock=self.product.stock,
            stock_minimo=self.product.stock_minimo, estado=self.product.estado,
            fecha_eliminacion=None, integrity_hmac=original, integrity_key_version="v1",
        )
        self.assertFalse(self.integrity.verify(other))

    def test_decimal_canonicalization_is_independent_of_scale(self):
        signature = self.product.integrity_hmac
        self.product.precio_venta = Decimal("12.300")
        self.assertTrue(self.integrity.verify(self.product))
        self.assertEqual(signature, self.integrity.sign(self.product))

    def test_deletion_timestamp_canonicalization_is_timezone_independent(self):
        self.product.fecha_eliminacion = datetime(2026, 1, 1, 12, tzinfo=timezone.utc)
        signature = self.integrity.sign(self.product)
        self.product.integrity_hmac = signature
        self.product.fecha_eliminacion = datetime(
            2026, 1, 1, 7, tzinfo=timezone(timedelta(hours=-5))
        )
        self.assertTrue(self.integrity.verify(self.product))
        self.assertEqual(signature, self.integrity.sign(self.product))

    def test_key_rotation_accepts_previous_version_until_re_signed(self):
        old_signature = self.product.integrity_hmac
        rotated = ProductIntegrity("v2", base64.b64encode(b"n" * 32).decode(),
                                   {"v1": TEST_KEY})
        self.assertTrue(rotated.verify(self.product))
        new_signature = rotated.sign(self.product)
        self.product.integrity_hmac = new_signature
        self.assertEqual("v2", self.product.integrity_key_version)
        self.assertTrue(rotated.verify(self.product))
        self.assertNotEqual(old_signature, new_signature)

    def test_tampered_product_returns_generic_conflict_without_internal_data(self):
        self.product.stock += 1
        with self.assertLogs("app.security.product_integrity", level="ERROR") as captured:
            with self.assertRaises(ProductIntegrityError):
                verify_product_integrity(self.product)
            with self.assertRaises(HTTPException) as raised:
                ensure_product_integrity(self.product)
        self.assertEqual(409, raised.exception.status_code)
        self.assertNotIn(self.product.integrity_hmac, raised.exception.detail)
        self.assertNotIn(TEST_KEY, raised.exception.detail)
        self.assertNotIn(self.product.integrity_hmac, " ".join(captured.output))
        self.assertNotIn(TEST_KEY, " ".join(captured.output))

    def test_settings_reject_absent_or_invalid_hmac_key(self):
        base = dict(DB_HOST="localhost", DB_PORT=5432, DB_NAME="product_db", DB_USER="product_app",
                    DB_PASSWORD="test", _env_file=None)
        with self.assertRaises(ValidationError):
            Settings(**base, PRODUCT_INTEGRITY_KEY=None)
        for invalid_key in ("not-base64", base64.b64encode(b"too-short").decode()):
            with self.assertRaises(ValidationError):
                Settings(**base, PRODUCT_INTEGRITY_KEY=SecretStr(invalid_key))

    def test_create_and_legitimate_update_sign_atomically(self):
        actor = AuthenticatedUser(userId=uuid4(), username="unit-test", email="test@example.invalid")
        db = Mock(spec=Session)
        payload = ProductCreate(
            sku="UNIT-001", nombre="Unit product", precio_venta=Decimal("2.50"),
            stock=4, stock_minimo=1,
        )
        created = create_product(db, payload, actor)
        self.assertTrue(configured_product_integrity().verify(created))
        self.assertEqual(1, db.commit.call_count)

        old_signature = created.integrity_hmac
        updated = update_product(
            db, created, ProductUpdate(precio_venta=Decimal("3.00"), stock=8), actor,
        )
        self.assertNotEqual(old_signature, updated.integrity_hmac)
        self.assertTrue(configured_product_integrity().verify(updated))
        self.assertEqual(2, db.commit.call_count)
