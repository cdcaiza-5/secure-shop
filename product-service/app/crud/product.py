from datetime import datetime, timezone
from uuid import UUID, uuid4

from sqlalchemy import select, text
from sqlalchemy.orm import Session

from app.models.product import Product
from app.schemas.auth import AuthenticatedUser
from app.schemas.product import ProductCreate, ProductUpdate
from app.security.product_integrity import ensure_product_integrity, sign_product


def _commit_product_change(
    db: Session,
    *,
    actor: AuthenticatedUser,
    db_obj: Product,
) -> Product:
    try:
        db.execute(
            text(
                "SELECT set_config('app.actor_user_id', :actor_id, true), "
                "set_config('app.actor_username', :actor_username, true)"
            ),
            {"actor_id": str(actor.userId), "actor_username": actor.username[:50]},
        )
        db.add(db_obj)
        db.flush()
        db.refresh(db_obj)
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
    db_obj.id = db_obj.id or uuid4()
    sign_product(db_obj)

    return _commit_product_change(
        db,
        actor=actor,
        db_obj=db_obj,
    )


def get_product(
    db: Session,
    product_id: UUID,
):
    stmt = select(Product).where(
        Product.id == product_id,
        Product.fecha_eliminacion.is_(None),
    )
    product = db.scalar(stmt)
    if product is not None:
        ensure_product_integrity(product)
    return product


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
    products = db.scalars(stmt).all()
    for product in products:
        ensure_product_integrity(product)
    return products


def update_product(
    db: Session,
    db_obj: Product,
    obj_in: ProductUpdate,
    actor: AuthenticatedUser,
) -> Product:
    ensure_product_integrity(db_obj)
    update_data = obj_in.model_dump(exclude_unset=True)

    for field, value in update_data.items():
        setattr(db_obj, field, value)

    sign_product(db_obj)

    return _commit_product_change(
        db,
        actor=actor,
        db_obj=db_obj,
    )


def delete_product(
    db: Session,
    db_obj: Product,
    actor: AuthenticatedUser,
) -> Product:
    ensure_product_integrity(db_obj)
    db_obj.estado = False
    db_obj.fecha_eliminacion = datetime.now(timezone.utc)
    sign_product(db_obj)

    return _commit_product_change(
        db,
        actor=actor,
        db_obj=db_obj,
    )
