import base64
import binascii

from pydantic import Field, SecretStr, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict
from sqlalchemy import URL

#
# from pydantic_settings import (
# BaseSettings,
# SettingsConfigDict,
# )


class Settings(BaseSettings):

    APP_NAME: str = "product-service"
    APP_VERSION: str = "1.0.0"
    API_V1_STR: str = "/api/v1"

    ENABLE_SEED: bool = False

    PRODUCT_INTEGRITY_KEY: SecretStr
    PRODUCT_INTEGRITY_KEY_VERSION: str = "v1"
    PRODUCT_INTEGRITY_PREVIOUS_KEYS: dict[str, str] = Field(default_factory=dict)

    # ==========================================
    # PostgreSQL
    # ==========================================

    DB_HOST: str
    DB_PORT: int
    DB_NAME: str
    DB_USER: str
    DB_PASSWORD: str

    DB_SSLMODE: str = "prefer"
    DB_SSLROOTCERT: str | None = None

    MTLS_ENABLED: bool = False
    TLS_CERT_FILE: str | None = None
    TLS_KEY_FILE: str | None = None
    TLS_CA_FILE: str | None = None

    # ==========================================
    # User Service
    # ==========================================

    USER_SERVICE_URL: str = "http://127.0.0.1:3001"

    USER_SERVICE_AUTH_ME_PATH: str = "/api/v1/auth/me"

    USER_SERVICE_TIMEOUT_SECONDS: float = 3.0

    model_config = SettingsConfigDict(
        env_file=".env",
        secrets_dir="/run/secrets",
        case_sensitive=True,
    )

    @field_validator("PRODUCT_INTEGRITY_KEY")
    @classmethod
    def require_strong_integrity_key(cls, value: SecretStr) -> SecretStr:
        cls._validate_integrity_key(value.get_secret_value())
        return value

    @field_validator("USER_SERVICE_URL")
    @classmethod
    def normalize_user_service_url(cls, value: str) -> str:
        # Render fromService supplies host:port; keep local full URLs unchanged.
        return value if "://" in value else f"https://{value}"

    @field_validator("PRODUCT_INTEGRITY_PREVIOUS_KEYS")
    @classmethod
    def validate_previous_integrity_keys(cls, value: dict[str, str]) -> dict[str, str]:
        for version, encoded_key in value.items():
            if not version or len(version) > 32:
                raise ValueError("Invalid previous product integrity key version")
            cls._validate_integrity_key(encoded_key)
        return value

    @staticmethod
    def _validate_integrity_key(value: str) -> None:
        try:
            key = base64.b64decode(value, validate=True)
        except (binascii.Error, ValueError) as error:
            raise ValueError("Product integrity key must be base64 encoded") from error
        if len(key) != 32:
            raise ValueError("Product integrity key must decode to exactly 32 bytes")

    @property
    def DATABASE_URL(self) -> URL:
        return URL.create(
            drivername="postgresql+psycopg",
            username=self.DB_USER,
            password=self.DB_PASSWORD,
            host=self.DB_HOST,
            port=self.DB_PORT,
            database=self.DB_NAME,
        )


settings = Settings()
