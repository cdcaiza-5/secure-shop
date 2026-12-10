# Guía del módulo de pedidos

Esta guía cubre los tres requisitos del taller:

1. **Modelado.** Las bases de usuarios y productos ya existían. Faltaba la de pedidos.
2. **Control de selección.** El módulo de pedidos trae usuarios y productos mediante desplegables.
3. **Ataque por SQL directo.** Si un atacante entra a la base de pedidos e intenta crear un pedido con sentencias SQL, ¿cómo se previene? Se responde con una consulta multibase.

## 1. Arquitectura

| Base | Motor | Dueño | Contenido |
|---|---|---|---|
| `users_db` | PostgreSQL 18 | `users` (NestJS) | usuarios, roles, módulos y menús |
| `product_db` | PostgreSQL 16 | `products` (FastAPI) | productos, precios y stock |
| `order_db` | MySQL 8.4 | `orders` (Spring Boot) | `orders`, `order_items`, `order_audit` |

Cada microservicio es el único dueño de su base. Por eso **no existen claves foráneas entre bases**: `orders.user_id` y `order_items.product_id` son UUID externos.

```text
users_db.users (PostgreSQL)       1 ─ ─ ─ ─ ─ ─ N  order_db.orders (MySQL)
   referencia lógica, validada por orders-service      │ 1
                                                       │ FK física fk_order_items_order
                                                       │ N
product_db.products (PostgreSQL)  1 ─ ─ ─ ─ ─ ─ N  order_db.order_items
   referencia lógica, validada por orders-service

order_db.orders 1 ───────────────────────────── N  order_db.order_audit (triggers)
```

## 2. Modelo de `order_db`

El esquema está en [`order/db/init/01-schema.sql`](../order/db/init/01-schema.sql). MySQL lo ejecuta una sola vez, al inicializar el volumen. Hibernate solo valida el esquema (`ddl-auto: validate`), porque la cuenta de la aplicación no tiene permisos DDL.

### `orders`

| Columna | Tipo | Descripción |
|---|---|---|
| `id` | `BINARY(16)` | PK (UUID) |
| `user_id` | `BINARY(16)` | UUID externo (`users_db.users.id`) |
| `status` | `VARCHAR(20)` | `PENDING`, `CONFIRMED`, `COMPLETED` o `CANCELLED` (`CHECK`) |
| `observations` | `VARCHAR(500)` | `NULL` |
| `total` | `DECIMAL(12,2)` | Importe total. Lo recalcula un trigger con la suma de `order_items.subtotal` |
| `version` | `INT` | Control de concurrencia (`@Version`) |
| `created_at` | `DATETIME(6)` | Fecha de creación |
| `updated_at` | `DATETIME(6)` | Fecha de actualización |
| `deleted_at` | `DATETIME(6)` | Eliminación lógica (`NULL`) |
| `integrity_seal` | `CHAR(64)` | **Control de seguridad:** HMAC-SHA256 emitido por orders-service |

### `order_items`

| Columna | Tipo | Descripción |
|---|---|---|
| `id` | `BINARY(16)` | PK (UUID) |
| `order_id` | `BINARY(16)` | FK → `orders.id` |
| `product_id` | `BINARY(16)` | UUID externo (`product_db.products.id`) |
| `product_name` | `VARCHAR(150)` | Nombre del producto (snapshot) |
| `product_sku` | `VARCHAR(50)` | SKU (snapshot) |
| `unit_price` | `DECIMAL(12,2)` | Precio unitario (snapshot) |
| `quantity` | `INT` | Cantidad (`CHECK 1..100`) |
| `subtotal` | `DECIMAL(12,2)` | Columna generada: `unit_price × quantity` |
| `integrity_seal` | `CHAR(64)` | **Control de seguridad:** HMAC-SHA256 emitido por orders-service |

Tablas de soporte:

- `order_audit` registra cada alta y cada cambio de estado con la cuenta MySQL (`USER()`) y el UUID del usuario de la aplicación (`app_user_id`). Solo escriben en ella los triggers.
- `order_email_confirmations` guarda el payload, la firma Ed25519 y el estado del correo de confirmación.
- `order_integrity_key` guarda la clave HMAC. Ninguna cuenta de aplicación ni de consulta puede leerla.

## 3. Módulo de pedidos con desplegables

En el frontend, **Ventas → Pedidos → Gestión de pedidos** (`/roles/<ROL>?seccion=pedidos`):

- El desplegable de **usuarios** se carga desde `GET /api/v1/users`, que lee `users_db`. Solo lo ven ADMIN y OPERADOR. Un CLIENTE crea pedidos únicamente a su nombre.
- El desplegable de **productos** se carga desde `GET /api/v1/products/`, que lee `product_db`. Muestra el precio y el stock, y deshabilita los productos sin stock.
- El navegador envía únicamente `userId`, `productId` y `quantity`. Aunque el cliente manipule la petición, el servidor ignora cualquier precio, nombre o total que venga en ella.

`orders-service` repite la validación en el servidor, haciendo una **consulta multibase a través de los servicios dueños**:

1. `GET users:/api/v1/auth/me` valida el JWT y obtiene los roles vigentes desde `users_db`.
2. `GET users:/api/v1/users/{userId}` confirma que el usuario existe y está activo en `users_db`.
3. `GET products:/api/v1/products/{productId}` confirma que el producto existe, está activo y tiene stock en `product_db`. De esa respuesta se copian el nombre, el SKU y el precio.
4. El servicio calcula los subtotales y el total, sella cada fila con HMAC-SHA256 y la guarda en `order_db`.

| Método y ruta | Acceso |
|---|---|
| `POST /api/v1/orders` | ADMIN y OPERADOR para cualquier usuario. CLIENTE solo para sí mismo |
| `GET /api/v1/orders` | ADMIN y OPERADOR |
| `GET /api/v1/orders/me` | Usuario autenticado (sus pedidos) |
| `GET /api/v1/orders/{id}` | ADMIN, OPERADOR o el dueño. Para los demás responde `404` |
| `PATCH /api/v1/orders/{id}/status` | ADMIN y OPERADOR. El dueño solo puede cancelar un pedido `PENDING` |
| `DELETE /api/v1/orders/{id}` | ADMIN (eliminación lógica) |
| `GET /api/v1/orders/integrity` | ADMIN y OPERADOR: verificación multibase |
| `GET /api/v1/health/orders` | Público |

## 4. ¿Cómo se previene un pedido creado por SQL directo?

Un pedido escrito a mano en MySQL saltaría todas las validaciones anteriores: podría apuntar a un usuario o producto inexistente, usar un precio inventado o declarar un total falso. Además, MySQL no puede consultar dentro de un trigger las bases PostgreSQL de usuarios y productos. Por eso la defensa se construye en capas:

| Capa | Control | Qué detiene |
|---|---|---|
| Red | `order-db` no publica puertos. Solo es accesible en la red interna de Compose | Conexiones desde fuera |
| Mínimo privilegio | `order_app` solo tiene `SELECT/INSERT/UPDATE` sobre `orders` y `order_items`, sin `DELETE`, sin DDL y sin acceso a la clave. `order_reader` solo tiene `SELECT` | Un atacante con la cuenta de lectura no puede insertar. Con la cuenta de la aplicación no puede borrar ni desactivar triggers |
| **Sello HMAC + triggers** | Cada fila lleva `integrity_seal = HMAC-SHA256(clave, campos)`. Los triggers `BEFORE INSERT/UPDATE` recalculan el sello con la clave guardada en `order_integrity_key` y rechazan la fila si no coincide | **Cualquier `INSERT`/`UPDATE` manual**, incluso con la contraseña de `order_app`, porque el atacante no tiene la clave |
| Anti-replay | El sello incluye `version`, y todo cambio debe incrementarla en 1 | Reutilizar un sello antiguo para revertir un estado |
| Reglas en la base | `subtotal` es una columna generada. `total` lo recalcula un trigger. `order_items` es inmutable. `user_id` y `created_at` son inmutables | Totales, precios o subtotales manipulados |
| **Consulta multibase** | El servicio valida usuario y productos contra `users_db` y `product_db` **antes** de sellar. `GET /orders/integrity` vuelve a contrastar todos los pedidos con ambas bases y con su sello | Referencias inexistentes. También detecta filas alteradas si alguien con privilegios de administrador desactivó los triggers |
| Auditoría | `order_audit` guarda la cuenta MySQL (`USER()`) de cada alta o cambio | Trazabilidad |

Solo `orders-service` conoce la clave (`ORDER_INTEGRITY_KEY`), y solo sella un pedido después de la consulta multibase. Por eso **un sello válido es la prueba de que el usuario y los productos se validaron en sus bases**.

## 5. Puesta en marcha

1. Copia `.env.example` a `.env` y cambia las contraseñas y claves. Genera las claves indicadas en `.env.example` y los certificados locales:

   ~~~bash
   openssl rand -hex 32       # ORDER_INTEGRITY_KEY y otras claves hexadecimales
   openssl rand -base64 32    # USERS_DATA_ENCRYPTION_KEY
   openssl rand -base64 32    # USERS_DATA_HMAC_KEY
   node scripts/setup-local-tls.mjs
   ~~~

2. Levanta el sistema y siembra usuarios, roles y menús. El seed también crea el módulo **Ventas**:

   ~~~bash
   docker compose up --build -d --wait
   docker compose exec -T users node dist/database/bootstrap-client-role.js
   docker compose exec -T users node dist/database/seed.js
   ~~~

   Para tener productos de prueba, define `PRODUCT_ENABLE_SEED=true` en `.env` antes de levantar el sistema.

3. Si `order_db` ya existía con el esquema anterior, los scripts de `order/db/init` no se ejecutan. Elimina **solo** el volumen de pedidos:

   ~~~bash
   docker compose rm -sf order-db orders
   docker volume rm secureshop_order-data
   docker compose up -d --wait
   ~~~

4. Abre `https://localhost:8443`, inicia sesión (por ejemplo, `jperez` / `ClaveSegura2026!`, rol ADMIN) y entra en **Pedidos**.

## 6. Consulta en vivo

Conéctate con la cuenta de **solo lectura**. `--default-character-set=utf8mb4` muestra bien las tildes:

~~~bash
docker compose exec order-db mysql --default-character-set=utf8mb4 -u order_reader -p order_db
~~~

Consulta los pedidos:

~~~sql
SELECT BIN_TO_UUID(o.id) AS pedido, BIN_TO_UUID(o.user_id) AS usuario, o.status, o.total,
       i.product_sku, i.product_name, i.unit_price, i.quantity, i.subtotal, o.created_at
FROM orders o
JOIN order_items i ON i.order_id = o.id
WHERE o.deleted_at IS NULL
ORDER BY o.created_at DESC;
~~~

Comprueba que el total coincide con la suma del detalle:

~~~sql
SELECT BIN_TO_UUID(o.id) AS pedido, o.total, SUM(i.subtotal) AS suma_detalle
FROM orders o JOIN order_items i ON i.order_id = o.id
GROUP BY o.id, o.total;
~~~

Revisa la auditoría, con la cuenta MySQL que creó o modificó cada pedido:

~~~sql
SELECT BIN_TO_UUID(order_id) AS pedido, operation, detail, db_account,
       BIN_TO_UUID(app_user_id) AS usuario_app, changed_at
FROM order_audit ORDER BY id DESC;
~~~

Para ver los privilegios efectivos, entra como `root` (`mysql -u root -p`):

~~~sql
SHOW GRANTS FOR 'order_app'@'%';
SHOW GRANTS FOR 'order_reader'@'%';
SELECT TRIGGER_NAME, EVENT_MANIPULATION, ACTION_TIMING, EVENT_OBJECT_TABLE
FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA = 'order_db';
~~~

### Simulación del atacante

1. **Con la cuenta de lectura.** Falla por permisos:

   ~~~bash
   docker compose exec order-db sh -c 'mysql -u order_reader -p order_db -e "INSERT INTO orders (id, user_id, created_at, updated_at) VALUES (UUID_TO_BIN(UUID()), UUID_TO_BIN(UUID()), NOW(), NOW())"'
   # ERROR 1142 (42000): INSERT command denied to user 'order_reader'@'localhost' for table 'orders'
   ~~~

2. **Con la contraseña robada de la aplicación** (`order_app`):

   ~~~bash
   docker compose exec order-db sh -c 'MYSQL_PWD="$MYSQL_PASSWORD" mysql --default-character-set=utf8mb4 -u "$MYSQL_USER" order_db'
   ~~~

   ~~~sql
   -- Pedido inventado: usuario aleatorio, sin sello
   INSERT INTO orders (id, user_id, status, created_at, updated_at)
   VALUES (UUID_TO_BIN(UUID()), UUID_TO_BIN(UUID()), 'PENDING', NOW(), NOW());
   -- ERROR 1644 (45000): Pedido rechazado: sello de integridad invalido. ...

   -- Copiar el sello de un pedido legítimo tampoco sirve (el sello incluye el id)
   INSERT INTO orders (id, user_id, status, created_at, updated_at, integrity_seal)
   SELECT UUID_TO_BIN(UUID()), user_id, 'PENDING', NOW(), NOW(), integrity_seal FROM orders LIMIT 1;
   -- ERROR 1644 (45000): Pedido rechazado: sello de integridad invalido. ...

   -- Agregar un producto con precio inventado a un pedido existente
   INSERT INTO order_items (id, order_id, product_id, product_name, product_sku, unit_price, quantity)
   SELECT UUID_TO_BIN(UUID()), id, UUID_TO_BIN(UUID()), 'Falso', 'X-1', 0.01, 1 FROM orders LIMIT 1;
   -- ERROR 1644 (45000): Detalle rechazado: sello de integridad invalido. ...

   -- Manipular total, precio, estado o dueño
   UPDATE orders SET total = 0.01 LIMIT 1;
   -- ERROR 1644 (45000): orders.total debe coincidir con la suma de order_items.subtotal
   UPDATE order_items SET unit_price = 0.01 LIMIT 1;
   -- ERROR 1644 (45000): order_items es inmutable: cancele el pedido y cree uno nuevo
   UPDATE orders SET status = 'COMPLETED', version = version + 1 LIMIT 1;
   -- ERROR 1644 (45000): Actualizacion rechazada: sello de integridad invalido
   UPDATE orders SET user_id = UUID_TO_BIN(UUID()) LIMIT 1;
   -- ERROR 1644 (45000): id, user_id y created_at son inmutables

   -- Borrar, leer la clave o desactivar los controles
   DELETE FROM orders;
   -- ERROR 1142 (42000): DELETE command denied to user 'order_app'@'localhost' ...
   SELECT * FROM order_integrity_key;
   -- ERROR 1142 (42000): SELECT command denied to user 'order_app'@'localhost' ...
   DROP TRIGGER trg_orders_before_insert;
   -- ERROR 1142 (42000): TRIGGER command denied to user 'order_app'@'localhost' ...
   ~~~

3. **Verificación multibase.** En la interfaz, como ADMIN u OPERADOR, pulsa **Verificación multibase**. También puedes llamar directamente a la API:

   ~~~bash
   curl --cacert credentials/public/ca.crt \
     -H "Authorization: Bearer $TOKEN" \
     https://localhost:8443/api/v1/orders/integrity
   ~~~

   El servicio recorre `order_db` y consulta `users_db` y `product_db` por cada usuario y producto referenciados. Informa de sellos inválidos, usuarios o productos inexistentes, SKU distintos y totales incorrectos.

## 7. Tabla de pruebas

| # | Caso | Procedimiento | Resultado esperado |
|---|---|---|---|
| 1 | Modelo | `SHOW CREATE TABLE orders; SHOW CREATE TABLE order_items;` | Columnas del modelo, FK `fk_order_items_order`, `subtotal` generado |
| 2 | Desplegable de usuarios | Entrar como ADMIN → Pedidos → Nuevo pedido | Lista los usuarios activos de `users_db` |
| 3 | Desplegable de productos | Mismo diálogo | Lista los productos activos de `product_db` con precio y stock |
| 4 | Pedido válido | Elegir usuario, productos y cantidades → Registrar | `201`. El total lo calcula el servidor. Integridad «Verificada» |
| 5 | Cliente | Entrar como CLIENTE (`mgomez`) → Mis pedidos | Sin desplegable de usuarios. Solo ve y crea sus propios pedidos |
| 6 | Usuario inexistente | `POST /orders` con un `userId` aleatorio (como ADMIN) | `400`: no existe en `users_db` |
| 7 | Producto inexistente | `POST /orders` con un `productId` aleatorio | `400`: no existe en `product_db` |
| 8 | Stock insuficiente | Cantidad mayor que el stock | `409` |
| 9 | Precio manipulado en la API | Enviar `unitPrice: 0.01` en el JSON | Se ignora y se usa el precio de `product_db` |
| 10 | Suplantación | CLIENTE envía el `userId` de otra persona | `403` |
| 11 | Sin token | `GET /api/v1/orders` | `401` |
| 12 | INSERT con cuenta de lectura | Sección 6, paso 1 | `INSERT command denied` |
| 13 | INSERT con la cuenta de la app | Sección 6, paso 2 | `sello de integridad invalido` |
| 14 | Total o precio manipulado por SQL | Sección 6, paso 2 | Rechazado por triggers |
| 15 | Replay de un sello antiguo | Volver a un estado previo con el sello anterior | `sello de integridad invalido` |
| 16 | Auditoría | `SELECT … FROM order_audit` | `db_account = order_app@…` en las operaciones legítimas |
| 17 | Verificación multibase | Botón **Verificación multibase** | Todos los pedidos consistentes |
| 18 | Administrador malicioso | Como `root`: `DROP TRIGGER trg_orders_before_insert` e insertar un pedido falso | La verificación multibase informa el sello inválido, el usuario inexistente en `users_db` y el producto inexistente en `product_db`. La lista lo marca «Alterada» sin acciones. `PATCH /status` y `DELETE` responden `409`, así el pedido falso no se vuelve a sellar y queda como evidencia |

## 8. Límites

- Quien controla `root` de MySQL, o el sistema operativo del contenedor, puede leer la clave o eliminar los triggers. Ningún control dentro de la base resiste a su propio administrador. Contra eso valen la segregación de funciones, la rotación de la clave y el monitoreo. La verificación multibase sigue detectando las filas alteradas, porque compara el sello con la clave de `orders-service`.
- La validación con `users_db` y `product_db` ocurre al crear el pedido. La base de pedidos no puede impedir que esos datos cambien después: un producto eliminado más tarde aparece en la verificación multibase como «no existe».
- El servicio comprueba que haya stock suficiente, pero no reserva ni descuenta unidades en `product_db`.
- Los scripts de `order/db/init` solo se ejecutan con un volumen nuevo. En una base externa (por ejemplo, Render), ejecútalos manualmente como administrador con las mismas variables de entorno.
