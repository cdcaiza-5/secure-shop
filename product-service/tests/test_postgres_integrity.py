"""Real PostgreSQL acceptance checks; enabled only in the dedicated Compose test project."""

import os
import unittest
from decimal import Decimal
from uuid import UUID, uuid4

from sqlalchemy import create_engine, text
from sqlalchemy.exc import DBAPIError
from sqlalchemy.engine import URL
from sqlalchemy.orm import Session

from app.core.config import settings
from app.crud.product import create_product, delete_product, get_product, get_products, update_product
from app.schemas.auth import AuthenticatedUser
from app.schemas.product import ProductCreate, ProductUpdate
from fastapi import HTTPException


@unittest.skipUnless(os.getenv("PRODUCT_DB_INTEGRATION") == "1", "requires real PostgreSQL Compose stack")
class ProductPostgreSQLIntegrityTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.bootstrap_password = os.environ["PRODUCT_DB_BOOTSTRAP_PASSWORD"]
        cls.bootstrap_engine = create_engine(
            URL.create(
                "postgresql+psycopg",
                username="product_bootstrap",
                password=cls.bootstrap_password,
                host=settings.DB_HOST,
                port=settings.DB_PORT,
                database=settings.DB_NAME,
            ),
            connect_args={"sslmode": settings.DB_SSLMODE, "sslrootcert": settings.DB_SSLROOTCERT},
        )
        cls.runtime_engine = create_engine(
            URL.create(
                "postgresql+psycopg",
                username="product_app",
                password=os.environ["PRODUCT_DB_RUNTIME_PASSWORD"],
                host=settings.DB_HOST,
                port=settings.DB_PORT,
                database=settings.DB_NAME,
            ),
            connect_args={"sslmode": settings.DB_SSLMODE, "sslrootcert": settings.DB_SSLROOTCERT},
        )
        cls.actor = AuthenticatedUser(
            userId=uuid4(), username="issue5-integration", email="issue5@example.invalid"
        )

    @classmethod
    def tearDownClass(cls):
        cls.bootstrap_engine.dispose()
        cls.runtime_engine.dispose()

    def setUp(self):
        self.db = Session(self.runtime_engine)
        self.product = create_product(
            self.db,
            ProductCreate(
                sku=f"ISSUE5-{uuid4().hex[:20]}",
                nombre="Issue 5 integration product",
                descripcion="temporary integrity validation record",
                marca="SecureShop",
                precio_venta=Decimal("31.25"),
                stock=13,
                stock_minimo=2,
                estado=True,
            ),
            self.actor,
        )
        self.product_id = self.product.id
        self.original_price = Decimal("31.25")
        self.original_stock = 13
        self.original_signature = self.product.integrity_hmac
        self.original_key_version = self.product.integrity_key_version

    def tearDown(self):
        try:
            with self.bootstrap_engine.begin() as connection:
                connection.execute(
                    text(
                        "UPDATE public.products SET precio_venta=:price, stock=:stock, "
                        "integrity_hmac=:signature, integrity_key_version=:version WHERE id=:id"
                    ),
                    {
                        "price": self.original_price,
                        "stock": self.original_stock,
                        "signature": self.original_signature,
                        "version": self.original_key_version,
                        "id": self.product_id,
                    },
                )
            self.db.rollback()
            self.db.expire_all()
            product = get_product(self.db, self.product_id)
            if product is not None:
                delete_product(self.db, product, self.actor)
        finally:
            self.db.close()

    def test_create_read_and_legitimate_price_stock_updates_verify(self):
        self.assertIsNotNone(self.product.integrity_hmac)
        self.assertEqual(64, len(self.product.integrity_hmac))
        self.assertEqual(self.product_id, get_product(self.db, self.product_id).id)

    @unittest.skipUnless(os.getenv("PRODUCT_LEGACY_FIXTURE") == "1", "requires the legacy migration fixture")
    def test_existing_legacy_product_is_signed_without_changing_price_or_stock(self):
        legacy_id = UUID("f5117ffc-f3bb-4dab-8d41-c5cdb8af9001")
        legacy = get_product(self.db, legacy_id)
        self.assertIsNotNone(legacy.integrity_hmac)
        self.assertEqual("v1", legacy.integrity_key_version)
        self.assertEqual(Decimal("42.75"), legacy.precio_venta)
        self.assertEqual(19, legacy.stock)
        self.assertIn(self.product_id, {item.id for item in get_products(self.db)})

    @unittest.skipUnless(os.getenv("PRODUCT_LEGACY_FIXTURE") == "1", "requires the legacy migration fixture")
    def test_existing_audit_rows_are_preserved_and_backfilled_without_rewrite(self):
        audit_id = UUID("f5117ffc-f3bb-4dab-8d41-c5cdb8af9002")
        with self.bootstrap_engine.connect() as connection:
            rows = connection.execute(
                text(
                    "SELECT actor_username, action, database_user, source, after_data "
                    "FROM public.audit_log WHERE id=:id"
                ),
                {"id": audit_id},
            ).mappings().all()
        self.assertEqual(1, len(rows))
        self.assertEqual("legacy-fixture", rows[0]["actor_username"])
        self.assertEqual("CREATE", rows[0]["action"])
        self.assertEqual("legacy_unknown", rows[0]["database_user"])
        self.assertEqual("LEGACY", rows[0]["source"])
        self.assertEqual({"migration_fixture": True}, rows[0]["after_data"])

    def test_legitimate_price_and_stock_updates_are_signed(self):
        product = get_product(self.db, self.product_id)
        updated = update_product(
            self.db,
            product,
            ProductUpdate(precio_venta=Decimal("33.75"), stock=17),
            self.actor,
        )
        self.assertNotEqual(self.original_signature, updated.integrity_hmac)
        self.assertEqual(Decimal("33.75"), updated.precio_venta)
        self.assertEqual(17, updated.stock)
        self.assertEqual(self.product_id, get_product(self.db, self.product_id).id)

    def test_direct_sql_stock_change_is_rejected_and_audited(self):
        with self.bootstrap_engine.begin() as connection:
            connection.execute(
                text("UPDATE public.products SET stock=stock+1 WHERE id=:id"), {"id": self.product_id}
            )
        self.db.expire_all()
        with self.assertRaises(HTTPException) as raised:
            get_product(self.db, self.product_id)
        self.assertEqual(409, raised.exception.status_code)
        self.assertEqual("No se pudo verificar la integridad del producto", raised.exception.detail)
        self.db.rollback()

        with self.bootstrap_engine.connect() as connection:
            audit = connection.execute(
                text(
                    "SELECT database_user, source, action, before_data, after_data "
                    "FROM public.audit_log WHERE entity_id=:id AND source='DIRECT_SQL' "
                    "ORDER BY created_at DESC LIMIT 1"
                ),
                {"id": self.product_id},
            ).mappings().one()
        self.assertEqual("product_bootstrap", audit["database_user"])
        self.assertEqual("UPDATE", audit["action"])
        self.assertEqual(self.original_stock, audit["before_data"]["stock"])
        self.assertEqual(self.original_stock + 1, audit["after_data"]["stock"])

    def test_direct_sql_price_change_is_rejected(self):
        with self.bootstrap_engine.begin() as connection:
            connection.execute(
                text("UPDATE public.products SET precio_venta=precio_venta+1.00 WHERE id=:id"),
                {"id": self.product_id},
            )
        self.db.expire_all()
        with self.assertRaises(HTTPException) as raised:
            get_product(self.db, self.product_id)
        self.assertEqual(409, raised.exception.status_code)

    def test_direct_sql_signature_change_is_rejected(self):
        with self.bootstrap_engine.begin() as connection:
            connection.execute(
                text("UPDATE public.products SET integrity_hmac=:signature WHERE id=:id"),
                {"signature": "0" * 64, "id": self.product_id},
            )
        self.db.expire_all()
        with self.assertRaises(HTTPException) as raised:
            get_product(self.db, self.product_id)
        self.assertEqual(409, raised.exception.status_code)

    def test_runtime_role_has_dml_only_and_ddl_is_rejected(self):
        privileges = self.db.execute(
            text(
                "SELECT r.rolsuper, r.rolcreatedb, r.rolcreaterole, r.rolinherit, r.rolreplication, "
                "has_database_privilege(current_user, current_database(), 'CREATE') AS db_create, "
                "has_schema_privilege(current_user, 'public', 'CREATE') AS schema_create, "
                "has_table_privilege(current_user, 'public.products', 'SELECT') AS product_select, "
                "has_table_privilege(current_user, 'public.products', 'INSERT') AS product_insert, "
                "has_table_privilege(current_user, 'public.products', 'UPDATE') AS product_update, "
                "has_table_privilege(current_user, 'public.products', 'DELETE') AS product_delete, "
                "has_table_privilege(current_user, 'public.audit_log', 'INSERT') AS audit_insert, "
                "has_function_privilege(current_user, "
                "'public.secureshop_audit_product_change()', 'EXECUTE') AS audit_function_execute, "
                "COALESCE((SELECT bool_or(has_sequence_privilege(current_user, c.oid, 'USAGE') "
                "OR has_sequence_privilege(current_user, c.oid, 'SELECT') "
                "OR has_sequence_privilege(current_user, c.oid, 'UPDATE')) "
                "FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace "
                "WHERE c.relkind='S' AND n.nspname='public'), false) AS sequence_privileges, "
                "pg_has_role(current_user, 'product_bootstrap', 'MEMBER') AS bootstrap_membership "
                "FROM pg_roles r WHERE r.rolname=current_user"
            )
        ).one()
        self.assertEqual(
            (
                False, False, False, False, False, False, False, True, True, True,
                False, False, False, False, False,
            ),
            tuple(privileges),
        )

        forbidden_ddl = (
            "CREATE TABLE public.issue5_runtime_ddl_probe (id integer)",
            "ALTER TABLE public.products ADD COLUMN issue5_runtime_ddl_probe integer",
            "DROP TABLE public.product_categories",
        )
        for statement in forbidden_ddl:
            connection = self.db.connection()
            try:
                with self.assertRaises(DBAPIError, msg=statement):
                    connection.execute(text(statement))
            finally:
                self.db.rollback()

    def test_audit_is_append_only_for_runtime(self):
        with self.assertRaises(DBAPIError):
            self.db.execute(text("UPDATE public.audit_log SET action='TAMPERED' WHERE entity_id=:id"),
                            {"id": self.product_id})
        self.db.rollback()
        with self.assertRaises(DBAPIError):
            self.db.execute(text("DELETE FROM public.audit_log WHERE entity_id=:id"),
                            {"id": self.product_id})
        self.db.rollback()


if __name__ == "__main__":
    unittest.main()
