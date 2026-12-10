import ssl

from app.core.config import settings


def client_ssl_context() -> ssl.SSLContext | None:
    if not settings.MTLS_ENABLED:
        return None

    context = ssl.create_default_context(
        ssl.Purpose.SERVER_AUTH,
        cafile=settings.TLS_CA_FILE,
    )
    context.load_cert_chain(
        certfile=settings.TLS_CERT_FILE,
        keyfile=settings.TLS_KEY_FILE,
    )
    context.minimum_version = ssl.TLSVersion.TLSv1_2
    return context