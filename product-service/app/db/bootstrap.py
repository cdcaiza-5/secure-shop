"""Privileged, idempotent Product DB migration entry point.

This module is run by the one-shot ``product-db-bootstrap`` Compose service,
never by the Product Service runtime process.
"""

import logging
import os
from types import SimpleNamespace
from uuid import UUID

from sqlalchemy import create_engine, select, text
from sqlalchemy.engine import Engine, URL

from app.core.config import settings
from app.db.base_class import Base
from app.models import audit_log, category, product, product_category  # noqa: F401
from app.models.product import Product
from app.security.product_integrity import ProductIntegrity

logger = logging.getLogger(__name__)

BOOTSTRAP_USER = "product_bootstrap"
RUNTIME_USER = "product_app"
LEGACY_USERS = {"product_app", "product_user"}
ZERO_UUID = UUID(int=0)

AUDIT_FUNCTION = """
CREATE OR REPLACE FUNCTION public.secureshop_audit_product_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $audit$
DECLARE
    actor_id UUID;
    actor_name TEXT;
    db_role TEXT := session_user;
    change_source TEXT;
    before_snapshot JSONB;
    after_snapshot JSONB;
    event_action TEXT;
    product_id UUID;
BEGIN
    actor_id := NULLIF(current_setting('app.actor_user_id', true), '')::UUID;
    actor_name := NULLIF(current_setting('app.actor_username', true), '');

    IF actor_id IS NULL THEN
        actor_id := '00000000-0000-0000-0000-000000000000'::UUID;
        actor_name := 'db:' || db_role;
        change_source := 'DIRECT_SQL';
    ELSE
        actor_name := COALESCE(actor_name, 'service');
        change_source := 'SERVICE';
    END IF;

    IF TG_OP = 'INSERT' THEN
        event_action := 'CREATE';
        after_snapshot := to_jsonb(NEW) - 'integrity_hmac' - 'integrity_key_version';
        product_id := NEW.id;
    ELSIF TG_OP = 'DELETE' THEN
        event_action := 'DELETE';
        before_snapshot := to_jsonb(OLD) - 'integrity_hmac' - 'integrity_key_version';
        product_id := OLD.id;
    ELSE
        before_snapshot := to_jsonb(OLD) - 'integrity_hmac' - 'integrity_key_version';
        after_snapshot := to_jsonb(NEW) - 'integrity_hmac' - 'integrity_key_version';
        product_id := NEW.id;
        IF OLD.fecha_eliminacion IS NULL AND NEW.fecha_eliminacion IS NOT NULL THEN
            event_action := 'DELETE';
        ELSE
            event_action := 'UPDATE';
        END IF;
    END IF;

    INSERT INTO public.audit_log (
        id, actor_user_id, actor_username, database_user, source,
        action, entity_type, entity_id, before_data, after_data
    ) VALUES (
        gen_random_uuid(), actor_id, left(actor_name, 50), db_role, change_source,
        event_action, 'Product', product_id, before_snapshot, after_snapshot
    );

    IF TG_OP = 'DELETE' THEN
        RETURN OLD;
    END IF;
    RETURN NEW;
END;
$audit$
"""

AUDIT_APPEND_ONLY_FUNCTION = """
CREATE OR REPLACE FUNCTION public.secureshop_audit_append_only()
RETURNS trigger
LANGUAGE plpgsql
AS $append_only$
BEGIN
    RAISE EXCEPTION 'audit_log es append-only: operacion no permitida';
END;
$append_only$
"""


def _engine_for(user: str, password: str) -> Engine:
    return create_engine(
        URL.create(
            "postgresql+psycopg",
            username=user,
            password=password,
            host=settings.DB_HOST,
            port=settings.DB_PORT,
            database=settings.DB_NAME,
        ),
        pool_pre_ping=True,
        connect_args={
            "sslmode": settings.DB_SSLMODE,
            "sslrootcert": settings.DB_SSLROOTCERT,
        },
    )


def _quote_password(connection, password: str) -> str:
    return connection.scalar(text("SELECT quote_literal(:password)"), {"password": password})


def _bootstrap_engine() -> tuple[Engine, str | None]:
    bootstrap_password = os.environ.get("PRODUCT_DB_BOOTSTRAP_PASSWORD", "")
    if not bootstrap_password:
        raise RuntimeError("Missing Product DB bootstrap credential")

    candidate = _engine_for(BOOTSTRAP_USER, bootstrap_password)
    try:
        with candidate.connect() as connection:
            if not connection.scalar(text("SELECT rolsuper FROM pg_roles WHERE rolname = current_user")):
                raise RuntimeError("Bootstrap database role is not privileged")
        return candidate, None
    except RuntimeError:
        candidate.dispose()
        raise
    except Exception:
        candidate.dispose()

    legacy_password = os.environ.get("PRODUCT_DB_LEGACY_PASSWORD", "")
    legacy_user = os.environ.get("PRODUCT_DB_LEGACY_USER", RUNTIME_USER)
    if legacy_user not in LEGACY_USERS or not legacy_password:
        raise RuntimeError("Product DB bootstrap role is unavailable; legacy upgrade credentials are missing")

    legacy = _engine_for(legacy_user, legacy_password)
    try:
        with legacy.begin() as connection:
            is_superuser = connection.scalar(
                text("SELECT rolsuper FROM pg_roles WHERE rolname = current_user")
            )
            if not is_superuser:
                raise RuntimeError("Legacy Product DB role cannot perform the one-time privilege migration")
            role_exists = connection.scalar(
                text("SELECT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = :role)"),
                {"role": BOOTSTRAP_USER},
            )
            quoted = _quote_password(connection, bootstrap_password)
            if role_exists:
                connection.exec_driver_sql(
                    f"ALTER ROLE {BOOTSTRAP_USER} WITH LOGIN SUPERUSER PASSWORD {quoted}"
                )
            else:
                connection.exec_driver_sql(
                    f"CREATE ROLE {BOOTSTRAP_USER} WITH LOGIN SUPERUSER PASSWORD {quoted}"
                )
    except Exception:
        legacy.dispose()
        raise

    legacy.dispose()
    upgraded = _engine_for(BOOTSTRAP_USER, bootstrap_password)
    with upgraded.connect() as connection:
        if not connection.scalar(text("SELECT rolsuper FROM pg_roles WHERE rolname = current_user")):
            upgraded.dispose()
            raise RuntimeError("Product DB bootstrap role could not be verified")
    return upgraded, legacy_user


def _ensure_runtime_role(connection) -> None:
    exists = connection.scalar(
        text("SELECT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = :role)"),
        {"role": RUNTIME_USER},
    )
    if not exists:
        connection.exec_driver_sql(f"CREATE ROLE {RUNTIME_USER} WITH LOGIN")


def _migrate_product_signatures(connection, integrity: ProductIntegrity) -> None:
    connection.execute(
        text("ALTER TABLE public.products ADD COLUMN IF NOT EXISTS integrity_hmac VARCHAR(64)")
    )
    connection.execute(
        text("ALTER TABLE public.products ADD COLUMN IF NOT EXISTS integrity_key_version VARCHAR(32)")
    )
    connection.execute(
        text(
            "ALTER TABLE public.audit_log ADD COLUMN IF NOT EXISTS "
            "database_user VARCHAR(63) NOT NULL DEFAULT 'legacy_unknown'"
        )
    )
    connection.execute(
        text(
            "ALTER TABLE public.audit_log ADD COLUMN IF NOT EXISTS "
            "source VARCHAR(20) NOT NULL DEFAULT 'LEGACY'"
        )
    )
    connection.execute(text("ALTER TABLE public.audit_log ALTER COLUMN database_user DROP DEFAULT"))
    connection.execute(text("ALTER TABLE public.audit_log ALTER COLUMN source DROP DEFAULT"))

    integrity_rows = connection.execute(
        text("SELECT * FROM public.products ORDER BY id")
    ).mappings().all()
    missing_signature = False
    rows_to_sign: list[tuple[UUID, str, str]] = []

    for row in integrity_rows:
        product_data = dict(row)
        current_signature = product_data.get("integrity_hmac")
        current_version = product_data.get("integrity_key_version")
        product_obj = SimpleNamespace(**product_data)
        if current_signature is None and current_version is None:
            missing_signature = True
            product_obj.integrity_hmac = None
            product_obj.integrity_key_version = integrity.current_version
            rows_to_sign.append(
                (product_obj.id, integrity.sign(product_obj), product_obj.integrity_key_version)
            )
        elif current_signature is None or current_version is None:
            raise RuntimeError(
                "Existing product signature metadata is incomplete; refusing automatic re-signing"
            )
        elif not integrity.verify(product_obj):
            raise RuntimeError(
                "Existing product signatures are invalid; refusing to re-sign altered data"
            )

    if missing_signature and integrity_rows and os.getenv("PRODUCT_HMAC_TRUST_EXISTING", "false").lower() != "true":
        raise RuntimeError(
            "Existing products need an explicitly reviewed baseline; set PRODUCT_HMAC_TRUST_EXISTING=true "
            "only after independently checking their values"
        )

    for product_id, signature, key_version in rows_to_sign:
        updated = connection.execute(
            text(
                "UPDATE public.products SET integrity_hmac = :signature, "
                "integrity_key_version = :version "
                "WHERE id = :product_id AND integrity_hmac IS NULL"
            ),
            {"signature": signature, "version": key_version, "product_id": product_id},
        )
        if updated.rowcount != 1:
            raise RuntimeError("Product signature migration changed concurrently; retry after review")

    connection.execute(text("ALTER TABLE public.products ALTER COLUMN integrity_hmac SET NOT NULL"))
    connection.execute(text("ALTER TABLE public.products ALTER COLUMN integrity_key_version SET NOT NULL"))


def _install_audit_triggers(connection) -> None:
    statements = (
        AUDIT_FUNCTION,
        AUDIT_APPEND_ONLY_FUNCTION,
        "DROP TRIGGER IF EXISTS trg_audit_products ON public.products",
        "CREATE TRIGGER trg_audit_products AFTER INSERT OR UPDATE OR DELETE ON public.products "
        "FOR EACH ROW EXECUTE FUNCTION public.secureshop_audit_product_change()",
        "ALTER TABLE public.products ENABLE ALWAYS TRIGGER trg_audit_products",
        "DROP TRIGGER IF EXISTS trg_audit_log_append_only ON public.audit_log",
        "CREATE TRIGGER trg_audit_log_append_only BEFORE UPDATE OR DELETE ON public.audit_log "
        "FOR EACH ROW EXECUTE FUNCTION public.secureshop_audit_append_only()",
        "ALTER TABLE public.audit_log ENABLE ALWAYS TRIGGER trg_audit_log_append_only",
        "DROP TRIGGER IF EXISTS trg_audit_log_no_truncate ON public.audit_log",
        "CREATE TRIGGER trg_audit_log_no_truncate BEFORE TRUNCATE ON public.audit_log "
        "FOR EACH STATEMENT EXECUTE FUNCTION public.secureshop_audit_append_only()",
        "ALTER TABLE public.audit_log ENABLE ALWAYS TRIGGER trg_audit_log_no_truncate",
    )
    for statement in statements:
        connection.execute(text(statement))


def _apply_runtime_privileges(connection, runtime_password: str, legacy_user: str | None) -> None:
    quoted_password = _quote_password(connection, runtime_password)
    connection.exec_driver_sql(
        f"ALTER ROLE {RUNTIME_USER} WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE "
        f"NOINHERIT NOREPLICATION PASSWORD {quoted_password}"
    )
    connection.exec_driver_sql(f"ALTER DATABASE {settings.DB_NAME} OWNER TO {BOOTSTRAP_USER}")
    connection.execute(text(f"ALTER SCHEMA public OWNER TO {BOOTSTRAP_USER}"))
    connection.execute(text(f"REVOKE ALL ON DATABASE {settings.DB_NAME} FROM PUBLIC"))
    connection.execute(text(f"GRANT CONNECT ON DATABASE {settings.DB_NAME} TO {RUNTIME_USER}"))
    connection.execute(text("REVOKE ALL ON SCHEMA public FROM PUBLIC"))
    connection.execute(text(f"GRANT USAGE ON SCHEMA public TO {RUNTIME_USER}"))
    connection.execute(text(f"REASSIGN OWNED BY {RUNTIME_USER} TO {BOOTSTRAP_USER}"))

    connection.execute(text(f"REVOKE ALL ON ALL TABLES IN SCHEMA public FROM {RUNTIME_USER}, PUBLIC"))
    connection.execute(text(f"REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM {RUNTIME_USER}, PUBLIC"))
    connection.execute(
        text(
            f"ALTER DEFAULT PRIVILEGES FOR ROLE {BOOTSTRAP_USER} IN SCHEMA public "
            f"REVOKE ALL ON TABLES FROM {RUNTIME_USER}"
        )
    )
    connection.execute(
        text(
            f"ALTER DEFAULT PRIVILEGES FOR ROLE {BOOTSTRAP_USER} IN SCHEMA public "
            f"REVOKE ALL ON SEQUENCES FROM {RUNTIME_USER}"
        )
    )
    connection.execute(text(f"GRANT SELECT, INSERT, UPDATE ON public.products TO {RUNTIME_USER}"))
    connection.execute(text(f"GRANT SELECT, INSERT, UPDATE ON public.categories TO {RUNTIME_USER}"))
    connection.execute(text(f"GRANT SELECT, INSERT, UPDATE, DELETE ON public.product_categories TO {RUNTIME_USER}"))
    connection.execute(text(f"GRANT SELECT ON public.audit_log TO {RUNTIME_USER}"))
    if legacy_user is not None and legacy_user != RUNTIME_USER:
        connection.exec_driver_sql(
            f"ALTER ROLE {legacy_user} WITH NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE "
            "NOINHERIT NOREPLICATION"
        )
    connection.execute(text(f"REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.audit_log FROM {RUNTIME_USER}"))
    connection.execute(
        text(f"REVOKE ALL ON FUNCTION public.secureshop_audit_product_change() FROM PUBLIC, {RUNTIME_USER}")
    )
    connection.execute(
        text(f"REVOKE ALL ON FUNCTION public.secureshop_audit_append_only() FROM PUBLIC, {RUNTIME_USER}")
    )


def bootstrap() -> None:
    runtime_password = os.environ.get("PRODUCT_DB_RUNTIME_PASSWORD", "")
    if not runtime_password:
        raise RuntimeError("Missing Product DB runtime credential")

    integrity = ProductIntegrity(
        current_version=settings.PRODUCT_INTEGRITY_KEY_VERSION,
        current_key=settings.PRODUCT_INTEGRITY_KEY.get_secret_value(),
        previous_keys=settings.PRODUCT_INTEGRITY_PREVIOUS_KEYS,
    )
    engine, upgraded_from = _bootstrap_engine()
    try:
        with engine.begin() as connection:
            _ensure_runtime_role(connection)
            connection.execute(text(f"ALTER DATABASE {settings.DB_NAME} OWNER TO {BOOTSTRAP_USER}"))
            connection.execute(text(f"ALTER SCHEMA public OWNER TO {BOOTSTRAP_USER}"))
            roles_to_reassign = {RUNTIME_USER}
            if upgraded_from is not None:
                roles_to_reassign.add(upgraded_from)
            for role in roles_to_reassign:
                exists = connection.scalar(
                    text("SELECT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = :role)"),
                    {"role": role},
                )
                if exists:
                    connection.execute(text(f"REASSIGN OWNED BY {role} TO {BOOTSTRAP_USER}"))
            Base.metadata.create_all(bind=connection)
            _migrate_product_signatures(connection, integrity)
            _install_audit_triggers(connection)
            _apply_runtime_privileges(connection, runtime_password, upgraded_from)

        with engine.connect() as connection:
            totals = connection.execute(
                text(
                    "SELECT COUNT(*) AS total, COUNT(integrity_hmac) AS signed "
                    "FROM public.products"
                )
            ).one()
            if totals.total != totals.signed:
                raise RuntimeError("Product integrity migration left unsigned products")
        logger.info("Product DB bootstrap complete; %s product records are signed", totals.total)
    finally:
        engine.dispose()


if __name__ == "__main__":
    logging.basicConfig(level=os.getenv("LOG_LEVEL", "INFO"))
    try:
        bootstrap()
    except Exception as error:
        # Exception strings from DB drivers can include connection metadata. Keep the
        # bootstrap error generic and never include HMAC/bootstrap credential values.
        logger.error("Product DB bootstrap failed (%s)", type(error).__name__)
        raise SystemExit("Product DB bootstrap failed; inspect database availability and migration state") from None
