#!/bin/bash
set -euo pipefail

TLS_DIR=/etc/mysql/tls
mkdir -p "$TLS_DIR"
cp /run/secrets/db_key "$TLS_DIR/server.key"
cp /etc/secureshop/tls/tls.crt "$TLS_DIR/server.crt"
cp /etc/secureshop/tls/ca.crt "$TLS_DIR/ca.crt"
chown -R mysql:mysql "$TLS_DIR"
chmod 0600 "$TLS_DIR/server.key"
chmod 0644 "$TLS_DIR/server.crt" "$TLS_DIR/ca.crt"

exec /usr/local/bin/docker-entrypoint.sh "$@"