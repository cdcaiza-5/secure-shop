#!/bin/bash
# =====================================================================
# SecureShop · order_db: cuentas con mínimo privilegio y clave de sellado
#
# Lo ejecuta la imagen oficial de MySQL en la primera inicialización,
# después de crear MYSQL_USER (que recibe ALL sobre la base) y de aplicar
# 01-schema.sql.
#
#   MYSQL_USER (order_app)  SELECT, INSERT, UPDATE en orders, order_items y
#                           order_email_confirmations; SELECT en order_audit.
#                           Sin DELETE, sin DDL y sin acceso a order_integrity_key.
#   order_reader            Solo SELECT en orders, order_items, order_audit y
#                           order_email_confirmations. Cuenta para consultas.
# =====================================================================

if [[ ! "${ORDER_INTEGRITY_KEY:-}" =~ ^[0-9a-fA-F]{64}$ ]]; then
    echo >&2 '[order-db] ORDER_INTEGRITY_KEY debe tener 64 caracteres hexadecimales (openssl rand -hex 32)'
    exit 1
fi

if [[ ! "${ORDER_DB_READER_PASSWORD:-}" =~ ^[A-Za-z0-9_.+/=-]{12,128}$ ]]; then
    echo >&2 '[order-db] ORDER_DB_READER_PASSWORD debe tener 12-128 caracteres [A-Za-z0-9_.+/=-]'
    exit 1
fi

if [[ ! "${MYSQL_USER:-}" =~ ^[A-Za-z0-9_]{1,32}$ || ! "${MYSQL_DATABASE:-}" =~ ^[A-Za-z0-9_]{1,64}$ ]]; then
    echo >&2 '[order-db] MYSQL_USER y MYSQL_DATABASE deben ser identificadores simples'
    exit 1
fi

MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysql --protocol=socket \
    --socket="${SOCKET:-/var/run/mysqld/mysqld.sock}" \
    -uroot "$MYSQL_DATABASE" <<SQL
REPLACE INTO order_integrity_key (id, secret) VALUES (1, UNHEX('${ORDER_INTEGRITY_KEY}'));

-- La imagen otorga ALL usando el patrón con "_" escapado (order\_db).
REVOKE ALL PRIVILEGES ON \`${MYSQL_DATABASE//_/\\_}\`.* FROM '${MYSQL_USER}'@'%';
GRANT SELECT, INSERT, UPDATE ON \`${MYSQL_DATABASE}\`.orders TO '${MYSQL_USER}'@'%';
GRANT SELECT, INSERT, UPDATE ON \`${MYSQL_DATABASE}\`.order_items TO '${MYSQL_USER}'@'%';
GRANT SELECT ON \`${MYSQL_DATABASE}\`.order_audit TO '${MYSQL_USER}'@'%';
GRANT SELECT, INSERT, UPDATE ON \`${MYSQL_DATABASE}\`.order_email_confirmations TO '${MYSQL_USER}'@'%';

CREATE USER IF NOT EXISTS 'order_reader'@'%' IDENTIFIED BY '${ORDER_DB_READER_PASSWORD}';
GRANT SELECT ON \`${MYSQL_DATABASE}\`.orders TO 'order_reader'@'%';
GRANT SELECT ON \`${MYSQL_DATABASE}\`.order_items TO 'order_reader'@'%';
GRANT SELECT ON \`${MYSQL_DATABASE}\`.order_audit TO 'order_reader'@'%';
GRANT SELECT ON \`${MYSQL_DATABASE}\`.order_email_confirmations TO 'order_reader'@'%';

FLUSH PRIVILEGES;
SQL

echo '[order-db] Privilegios mínimos y clave de integridad configurados'
