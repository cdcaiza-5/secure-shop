import json
import logging
import logging.config
import os
import re
from datetime import datetime, timezone

REDACTED = "[REDACTED]"
SECRET_ASSIGNMENT = re.compile(
    r"(\b(?:password|currentPassword|newPassword|token|accessToken|refreshToken|secret|apiKey|code|authorization|cookie|set-cookie|x-api-key)\b[\"']?\s*[:=]\s*)(\"[^\"]*\"|'[^']*'|[^\s,}]+)",
    re.IGNORECASE,
)
BEARER = re.compile(r"\bBearer\s+[A-Za-z0-9._~+/=-]+", re.IGNORECASE)
JWT = re.compile(r"\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b")
CEDULA_PATH = re.compile(r"(/users/cedula/)[0-9]{10}", re.IGNORECASE)
CEDULA = re.compile(r"\b[0-9]{10}\b")
SECRET_KEY = re.compile(
    r"^(?:password|currentPassword|newPassword|token|accessToken|refreshToken|secret|apiKey|code|authorization|cookie|set-cookie|x-api-key|cedula|telefono|email)$",
    re.IGNORECASE,
)


def mask_text(value: str) -> str:
    value = BEARER.sub(f"Bearer {REDACTED}", value)
    value = JWT.sub(REDACTED, value)
    value = SECRET_ASSIGNMENT.sub(rf"\1{REDACTED}", value)
    value = CEDULA_PATH.sub(rf"\1{REDACTED}", value)
    return CEDULA.sub(REDACTED, value)


def mask_value(value):
    if isinstance(value, str):
        return mask_text(value)
    if isinstance(value, dict):
        return {
            key: REDACTED if SECRET_KEY.match(str(key)) else mask_value(item)
            for key, item in value.items()
        }
    if isinstance(value, (list, tuple)):
        return [mask_value(item) for item in value]
    return value


class SensitiveDataFilter(logging.Filter):
    def filter(self, record: logging.LogRecord) -> bool:
        message = mask_text(record.getMessage())
        record.msg = message
        record.args = ()
        return True


class JsonFormatter(logging.Formatter):
    def format(self, record: logging.LogRecord) -> str:
        payload = {
            "timestamp": datetime.now(timezone.utc).isoformat(),
            "level": record.levelname,
            "logger": record.name,
            "message": mask_text(record.getMessage()),
            "service": "products",
        }
        if record.exc_info:
            payload["stack"] = mask_text(self.formatException(record.exc_info))
        return json.dumps(mask_value(payload), ensure_ascii=False)


def configure_logging() -> None:
    level = os.getenv("LOG_LEVEL", "INFO").upper()
    logging.config.dictConfig(
        {
            "version": 1,
            "disable_existing_loggers": False,
            "filters": {"sensitive": {"()": SensitiveDataFilter}},
            "formatters": {"json": {"()": JsonFormatter}},
            "handlers": {
                "console": {
                    "class": "logging.StreamHandler",
                    "formatter": "json",
                    "filters": ["sensitive"],
                    "stream": "ext://sys.stdout",
                }
            },
            "root": {"level": level, "handlers": ["console"]},
            "loggers": {
                "uvicorn": {"level": level, "handlers": ["console"], "propagate": False},
                "uvicorn.error": {"level": level, "handlers": ["console"], "propagate": False},
                "uvicorn.access": {"level": level, "handlers": ["console"], "propagate": False},
                "fastapi": {"level": level, "handlers": ["console"], "propagate": False},
                "sqlalchemy": {"level": "WARNING", "handlers": ["console"], "propagate": False},
            },
        }
    )