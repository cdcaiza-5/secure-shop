#!/bin/sh
set -eu

fail() {
  echo "Render gateway configuration error: $*" >&2
  exit 1
}

case "${PORT:-}" in
  ''|*[!0-9]*) fail "PORT must be a numeric port provided by Render" ;;
esac

for name in USERS_HOSTPORT PRODUCTS_HOSTPORT ORDERS_HOSTPORT; do
  case "$name" in
    USERS_HOSTPORT) value=${USERS_HOSTPORT:-} ;;
    PRODUCTS_HOSTPORT) value=${PRODUCTS_HOSTPORT:-} ;;
    ORDERS_HOSTPORT) value=${ORDERS_HOSTPORT:-} ;;
  esac
  case "$value" in
    ''|*[!A-Za-z0-9.:-]*) fail "$name must contain a Render private host:port" ;;
  esac
done

for secret in internal-ca.crt gateway-client.crt gateway-client.key; do
  [ -r "/etc/secrets/$secret" ] || fail "missing Render secret file /etc/secrets/$secret"
done

sed \
  -e "s|@@PORT@@|$PORT|g" \
  /etc/traefik/traefik.render.yml.template > /tmp/traefik.render.yml
sed \
  -e "s|@@USERS_HOSTPORT@@|$USERS_HOSTPORT|g" \
  -e "s|@@PRODUCTS_HOSTPORT@@|$PRODUCTS_HOSTPORT|g" \
  -e "s|@@ORDERS_HOSTPORT@@|$ORDERS_HOSTPORT|g" \
  /etc/traefik/routes.render.yml.template > /tmp/routes.render.yml

exec /entrypoint.sh --configFile=/tmp/traefik.render.yml
