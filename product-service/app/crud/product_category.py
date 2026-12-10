from sqlalchemy import select
from sqlalchemy.orm import Session, joinedload

from app.models.product_category import ProductCategory
from app.schemas.product_category import ProductCategoryCreate, ProductCategoryUpdate
from app.security.product_integrity import ensure_product_integrity


def create_product_category(db: Session, obj_in: ProductCategoryCreate) -> ProductCategory:
    db_obj = ProductCategory(**obj_in.model_dump())
    db.add(db_obj)
    db.commit()
    db.refresh(db_obj)
    return db_obj


def get_product_category(db: Session, relation_id):
    stmt = (
        select(ProductCategory)
        .options(
            joinedload(ProductCategory.product),
            joinedload(ProductCategory.category),
        )
        .where(ProductCategory.id == relation_id)
    )
    relation = db.scalar(stmt)
    if relation is not None:
        ensure_product_integrity(relation.product)
    return relation


def get_product_categories(db: Session, skip: int = 0, limit: int = 20):
    stmt = (
        select(ProductCategory)
        .options(
            joinedload(ProductCategory.product),
            joinedload(ProductCategory.category),
        )
        .offset(skip)
        .limit(limit)
        .order_by(ProductCategory.fecha_creacion.desc())
    )
    relations = db.scalars(stmt).all()
    for relation in relations:
        ensure_product_integrity(relation.product)
    return relations


def get_categories_by_product(db: Session, product_id):
    stmt = (
        select(ProductCategory)
        .options(
            joinedload(ProductCategory.product),
            joinedload(ProductCategory.category),
        )
        .where(ProductCategory.product_id == product_id)
    )
    relations = db.scalars(stmt).all()
    for relation in relations:
        ensure_product_integrity(relation.product)
    return relations


def get_products_by_category(db: Session, category_id):
    stmt = (
        select(ProductCategory)
        .options(
            joinedload(ProductCategory.product),
            joinedload(ProductCategory.category),
        )
        .where(ProductCategory.category_id == category_id)
    )
    relations = db.scalars(stmt).all()
    for relation in relations:
        ensure_product_integrity(relation.product)
    return relations


def update_product_category(
    db: Session,
    db_obj: ProductCategory,
    obj_in: ProductCategoryUpdate,
) -> ProductCategory:
    update_data = obj_in.model_dump(exclude_unset=True)
    for field, value in update_data.items():
        setattr(db_obj, field, value)

    db.commit()
    db.refresh(db_obj)
    return db_obj


def delete_product_category(db: Session, db_obj: ProductCategory) -> None:
    db.delete(db_obj)
    db.commit()
