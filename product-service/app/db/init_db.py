from sqlalchemy import text

from app.db.base_class import Base
from app.db.session import engine

from app.models.audit_log import AuditLog
from app.models.category import Category
from app.models.product import Product
from app.models.product_category import ProductCategory


AUDIT_APPEND_ONLY_STATEMENTS = (
    """
    LOCK TABLE audit_log IN ACCESS EXCLUSIVE MODE;
    """,
    """
    CREATE OR REPLACE FUNCTION secureshop_audit_append_only()
    RETURNS trigger
    LANGUAGE plpgsql
    AS $$
    BEGIN
        RAISE EXCEPTION
            'audit_log es append-only: operacion no permitida';
    END;
    $$;
    """,
    """
    DROP TRIGGER IF EXISTS trg_audit_log_append_only
    ON audit_log;
    """,
    """
    CREATE TRIGGER trg_audit_log_append_only
    BEFORE UPDATE OR DELETE ON audit_log
    FOR EACH ROW
    EXECUTE FUNCTION secureshop_audit_append_only();
    """,
    """
    DROP TRIGGER IF EXISTS trg_audit_log_no_truncate
    ON audit_log;
    """,
    """
    CREATE TRIGGER trg_audit_log_no_truncate
    BEFORE TRUNCATE ON audit_log
    FOR EACH STATEMENT
    EXECUTE FUNCTION secureshop_audit_append_only();
    """,
    """
    ALTER TABLE audit_log
    ENABLE ALWAYS TRIGGER trg_audit_log_append_only;
    """,
    """
    ALTER TABLE audit_log
    ENABLE ALWAYS TRIGGER trg_audit_log_no_truncate;
    """,
)


def bootstrap_audit_append_only() -> None:
    with engine.begin() as connection:
        for statement in AUDIT_APPEND_ONLY_STATEMENTS:
            connection.execute(text(statement))


def init_db() -> None:
    Base.metadata.create_all(
        bind=engine,
    )

    # ENABLE ALWAYS también aplica al owner/superuser cuando
    # session_replication_role = replica.
    bootstrap_audit_append_only()
