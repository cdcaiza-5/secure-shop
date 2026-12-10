#!/bin/sh
set -eu

if [ "${MTLS_ENABLED:-false}" = "true" ]; then
    exec uvicorn app.main:app \
        --host 0.0.0.0 \
        --port "${PORT:-8000}" \
        --ssl-keyfile "$TLS_KEY_FILE" \
        --ssl-certfile "$TLS_CERT_FILE" \
        --ssl-ca-certs "$TLS_CA_FILE" \
        --ssl-cert-reqs 2
fi

exec uvicorn app.main:app --host 0.0.0.0 --port "${PORT:-8000}"