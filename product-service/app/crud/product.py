from datetime import datetime, timezone
from typing import Any
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.audit import (
    AUDIT_ACTION_CREATE,
    AUDIT_ACTION_DELETE,
    AUDIT_ACTION_UPDATE,
    build_product_audit_log,
    product_audit_snapshot,
)
from app.models.product import Product
from app.schemas.auth import AuthenticatedUser
from app.schemas.product import ProductCreate, ProductUpdate


def _commit_product_change(
    db: Session,
    *,
    actor: AuthenticatedUser,
    action: str,
    db_obj: Product,
    before_data: dict[str, Any] | None,
) -> Product:
    try:
        db.add(db_obj)
        db.flush()
        db.refresh(db_obj)

        after_data = product_audit_snapshot(
            db_obj,
        )

        db.add(
            build_product_audit_log(
                actor=actor,
                action=action,
                product_id=db_obj.id,
                before_data=before_data,
                after_data=after_data,
            )
        )

        db.commit()
        db.refresh(db_obj)

        return db_obj

    except Exception:
        db.rollback()
        raise


def create_product(
    db: Session,
    obj_in: ProductCreate,
    actor: AuthenticatedUser,
) -> Product:
    db_obj = Product(**obj_in.model_dump())

    return _commit_product_change(
        db,
        actor=actor,
        action=AUDIT_ACTION_CREATE,
        db_obj=db_obj,
        before_data=None,
    )


def get_product(
    db: Session,
    product_id: UUID,
):
    stmt = select(Product).where(
        Product.id == product_id,
        Product.fecha_eliminacion.is_(None),
    )
    return db.scalar(stmt)


def get_products(
    db: Session,
    skip: int = 0,
    limit: int = 20,
):
    stmt = (
        select(Product)
        .where(Product.fecha_eliminacion.is_(None))
        .offset(skip)
        .limit(limit)
        .order_by(Product.nombre.asc())
    )
    return db.scalars(stmt).all()


def update_product(
    db: Session,
    db_obj: Product,
    obj_in: ProductUpdate,
    actor: AuthenticatedUser,
) -> Product:
    before_data = product_audit_snapshot(
        db_obj,
    )

    update_data = obj_in.model_dump(exclude_unset=True)

    for field, value in update_data.items():
        setattr(db_obj, field, value)

    return _commit_product_change(
        db,
        actor=actor,
        action=AUDIT_ACTION_UPDATE,
        db_obj=db_obj,
        before_data=before_data,
    )


def delete_product(
    db: Session,
    db_obj: Product,
    actor: AuthenticatedUser,
) -> Product:
    before_data = product_audit_snapshot(
        db_obj,
    )

    db_obj.estado = False
    db_obj.fecha_eliminacion = datetime.now(timezone.utc)

    return _commit_product_change(
        db,
        actor=actor,
        action=AUDIT_ACTION_DELETE,
        db_obj=db_obj,
        before_data=before_data,
    )
