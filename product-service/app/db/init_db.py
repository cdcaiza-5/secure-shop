"""Read-only runtime schema validation; DDL belongs to the bootstrap job."""

from sqlalchemy import text

from app.db.session import engine


def verify_db() -> None:
    statement = text(
        """
        SELECT
            EXISTS (
                SELECT 1
                FROM pg_attribute
                WHERE attrelid = to_regclass('public.products')
                  AND attname IN ('integrity_hmac', 'integrity_key_version')
                  AND attnotnull
                  AND NOT attisdropped
                GROUP BY attrelid
                HAVING COUNT(*) = 2
            ) AS products_ready,
            EXISTS (
                SELECT 1 FROM pg_trigger
                WHERE tgrelid = to_regclass('public.products')
                  AND tgname = 'trg_audit_products'
                  AND tgenabled = 'A'
            ) AS product_audit_ready,
            EXISTS (
                SELECT 1 FROM pg_trigger
                WHERE tgrelid = to_regclass('public.audit_log')
                  AND tgname = 'trg_audit_log_append_only'
                  AND tgenabled = 'A'
            ) AS audit_protection_ready
        """
    )
    with engine.connect() as connection:
        result = connection.execute(statement).one()

    if not all(result):
        raise RuntimeError(
            "Product database schema is not initialized; run the database bootstrap job"
        )


def init_db() -> None:
    """Backward-compatible alias; validates schema and deliberately performs no DDL."""
    verify_db()
