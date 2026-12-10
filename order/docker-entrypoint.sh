#!/bin/sh
set -eu

if [ "${MTLS_ENABLED:-false}" = "true" ]; then
    keytool -importcert -noprompt \
        -alias secureshop-ca \
        -file "$TLS_CA_FILE" \
        -keystore /tmp/secureshop-truststore.p12 \
        -storetype PKCS12 \
        -storepass "${DB_TRUSTSTORE_PASSWORD:-changeit}" >/dev/null
fi

exec java -jar /app/order.jar