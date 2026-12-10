# Guía de mitigaciones de seguridad

Esta guía cubre los cambios de los issues #9–#14 en la rama `feature/mitigaciones-stride`.

## 1. Preparar el entorno local

Requisitos: Docker, Node.js y OpenSSL.

```bash
cp .env.example .env
node scripts/setup-local-tls.mjs
```

El script crea `credentials/`, que está fuera de Git. Genera una CA local y certificados para el gateway, los servicios y las bases de datos. La CA pública queda en `credentials/public/ca.crt`.

Cambia en `.env` las contraseñas y claves de ejemplo:

```bash
openssl rand -hex 32       # ORDER_DB_READER_PASSWORD, JWT_SECRET, ORDER_EMAIL_SERVICE_TOKEN, etc.
openssl rand -base64 32    # USERS_DATA_ENCRYPTION_KEY
openssl rand -base64 32    # USERS_DATA_HMAC_KEY
openssl rand -hex 32       # ORDER_INTEGRITY_KEY
```

Para las confirmaciones firmadas genera un par Ed25519 propio:

```bash
openssl genpkey -algorithm ED25519 -outform DER -out private.der
openssl pkey -inform DER -in private.der -pubout -outform DER -out public.der
base64 -w0 private.der   # ORDER_CONFIRMATION_ED25519_PRIVATE_KEY
base64 -w0 public.der    # ORDER_CONFIRMATION_ED25519_PUBLIC_KEY
rm private.der public.der
```

Las claves de cifrado deben conservarse: sin ellas no se pueden leer los datos ya cifrados.

## 2. Levantar el stack

```bash
node scripts/setup-local-tls.mjs
docker compose up --build -d --wait
docker compose exec -T users node dist/database/seed.js
```

URLs:

| Recurso | Dirección |
|---|---|
| Aplicación | `https://localhost:8443` |
| HTTP, redirige a HTTPS | `http://localhost:8088` |
| Buzón de desarrollo Mailpit | `http://localhost:8025` |

Para `curl`, Postman o Insomnia usa la CA `credentials/public/ca.crt`. Ejemplo:

```bash
curl --cacert credentials/public/ca.crt https://localhost:8443/api/v1/health
```

No uses `curl -k` en las pruebas de aceptación: ocultaría errores de certificado.

## 3. Qué cambió

### #9 Auditoría

- `users_db.audit_log` registra altas, cambios, bajas, restablecimientos de contraseña y roles.
- `product_db.audit_log` registra altas, cambios y bajas de productos con antes/después.
- Ambas tablas tienen triggers que rechazan `UPDATE`, `DELETE` y `TRUNCATE`.
- `order_audit` conserva la cuenta MySQL y añade `app_user_id`, el UUID del usuario que hizo el cambio.

Comprobación:

```bash
docker compose exec users-db psql -U users_app -d users_db \
  -c "SELECT actor_username, action, entity_type, created_at FROM audit_log ORDER BY created_at DESC LIMIT 5;"
docker compose exec product-db psql -U product_app -d product_db \
  -c "UPDATE audit_log SET action='BORRADO';"   # debe fallar
docker compose exec order-db sh -c \
  'MYSQL_PWD="$MYSQL_PASSWORD" mysql -u"$MYSQL_USER" "$MYSQL_DATABASE" \
   -e "SELECT operation, db_account, HEX(app_user_id) FROM order_audit ORDER BY id DESC LIMIT 5;"'
```

### #10 Verificación de correo y freno por cuenta

- El registro con contraseña crea una cuenta sin verificar y envía un código de seis dígitos.
- La cuenta no puede iniciar sesión hasta verificar el correo.
- Los correos de desarrollo llegan a Mailpit (`http://localhost:8025`).
- Los fallos de login se guardan por cuenta: 3 fallos = 1 minuto, 4 = 5 minutos, 5 o más = 15 minutos. El bloqueo es temporal y no depende de la IP.
- Cambiar el correo vuelve a dejar la cuenta pendiente de verificación.

### #11 HTTPS, TLS y mTLS

- El gateway solo atiende HTTPS en `8443`; HTTP en `8088` redirige a HTTPS.
- `users`, `products` y `orders` exigen certificado de cliente firmado por la CA local.
- El gateway presenta su propio certificado al llamar a los servicios.
- PostgreSQL y MySQL solo aceptan conexiones TCP cifradas.
- La configuración local usa verificación de identidad. En Render, PostgreSQL interno usa `sslmode=require` porque su certificado es autofirmado; eso cifra sin autenticar el servidor.

Prueba negativa y positiva de mTLS:

```bash
# Sin certificado: debe fallar.
docker compose exec orders sh -c \
  'curl --silent --max-time 5 --cacert "$TLS_CA_FILE" https://users:3001/api/v1/health'

# Con certificado: debe responder 200.
docker compose exec orders sh -c \
  'curl --fail --silent --cacert "$TLS_CA_FILE" \
   --cert "$TLS_CERT_FILE" --key "$TLS_KEY_FILE" \
   https://users:3001/api/v1/health'
```

### #12 Logs centralizados y enmascarados

Los servicios emiten JSON y ocultan tokens, contraseñas, correos y cédulas. Traefik no registra rutas ni cabeceras de autorización.

Para ver todos los logs en Grafana:

```bash
docker compose -f compose.yaml -f compose.observability.yaml \
  --profile observability up -d
```

Abre `http://localhost:3002`, entra en **Explore** y selecciona **Loki**. El perfil es opcional; no forma parte del arranque normal ni de CI.

### #13 Confirmación firmada de pedidos

- Cada pedido crea una fila en `order_email_confirmations` dentro de la misma transacción.
- Un worker firma el payload con Ed25519 y lo envía por users-service.
- El correo incluye el JSON exacto y la firma. `SENT` significa que el proveedor aceptó el correo; no se inventa una confirmación de entrega.
- La clave pública se publica en:

```text
https://localhost:8443/api/v1/orders/confirmation/public-key
```

- El estado de envío se consulta en `GET /api/v1/orders/{id}/confirmation`.

### #14 Datos personales cifrados

`users_db` cifra cédula, nombres, apellidos, fecha de nacimiento, correo, teléfono y `google_sub` con AES-256-GCM. Las búsquedas por correo, cédula y teléfono usan HMAC-SHA256.

También se cifran los avisos pendientes, los desafíos de autenticación y las instantáneas de auditoría. La migración se ejecuta al arrancar y es idempotente.

Comprobación:

```bash
docker compose exec users-db psql -U users_app -d users_db \
  -c "SELECT cedula, email, cedula_hmac FROM users LIMIT 1;"
```

Las columnas no deben mostrar texto plano. No cambies las claves después de cifrar sin planificar una migración.

## 4. Bases que ya existían

Los scripts de `order/db/init` solo se ejecutan con un volumen nuevo. Para una `order_db` existente aplica una sola vez, como administrador:

```bash
cat order/db/migrations/20261210_order_audit_actor.sql | \
  docker compose exec -T order-db sh -c \
  'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysql -uroot "$MYSQL_DATABASE"'

cat order/db/migrations/20261210_order_email_confirmations.sql | \
  docker compose exec -T order-db sh -c \
  'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysql -uroot "$MYSQL_DATABASE"'
```

En Render hay que ejecutar el SQL equivalente en la base administrada. La migración de datos personales de users-service es automática al arrancar, pero requiere las claves en el dashboard.

## 5. Pruebas

```bash
# users-service
cd ms-users-nestjs && npm ci && npm run build && npx vitest run \
  src/security/personal-data-crypto.spec.ts \
  src/common/logging/sensitive-data-masker.spec.ts

# orders-service, desde la raíz del repositorio
docker run --rm -v "$PWD/order:/app" -w /app \
  -v secureshop-m2:/root/.m2 maven:3.9-eclipse-temurin-21 mvn -B test

# frontend
cd sakai-react && npm ci && npm run build
```

CI genera los certificados, levanta el stack completo, comprueba HTTPS, mTLS, salud y el rechazo de SQL directo.