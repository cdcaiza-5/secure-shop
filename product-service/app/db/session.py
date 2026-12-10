from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.core.config import settings

connect_args = {}
if settings.DB_SSLMODE != "prefer":
    connect_args["sslmode"] = settings.DB_SSLMODE
if settings.DB_SSLROOTCERT:
    connect_args["sslrootcert"] = settings.DB_SSLROOTCERT

engine = create_engine(
    settings.DATABASE_URL,
    pool_pre_ping=True,
    connect_args=connect_args,
)

SessionLocal = sessionmaker(
    autocommit=False,
    autoflush=False,
    bind=engine,
)