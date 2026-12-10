# Guía para clonar y levantar el proyecto

## 1. Clonar el repositorio

```bash
git clone https://github.com/cdcaiza-5/secure-shop.git
cd secure-shop/product-service
```

## 2. Verificar Python

El proyecto puede ejecutarse con Python 3.12:

```bash
python --version
```

Resultado esperado:

```text
Python 3.12.x
```

## 3. Crear entorno virtual

En PowerShell:

```powershell
python -m venv .venv
```

Activarlo:

```powershell
.venv\Scripts\Activate.ps1
```

Deberías observar:

```text
(.venv) PS ...\product-service>
```

Salir del entorno virtual:

```
deactivate
```
## 4. Instalar dependencias

Si el proyecto contiene:

```text
requirements.txt
```

ejecuta:

```bash
pip install -r requirements.txt
```

Las dependencias principales son:

- FastAPI
- Uvicorn
- SQLAlchemy
- psycopg
- pydantic-settings
- python-dotenv

Si necesitas regenerar el archivo:

```bash
pip freeze > requirements.txt
```

## 5. Configurar variables de entorno

Crea:

```text
.env
```

Puedes utilizar:

```env
APP_NAME=product-service
APP_VERSION=1.0.0
API_V1_STR=/api/v1

ENABLE_SEED=false

DB_HOST=127.0.0.1
DB_PORT=5433
DB_NAME=product_db
DB_USER=product_app
DB_PASSWORD=<runtime-secret>
PRODUCT_INTEGRITY_KEY=<base64-from-openssl-rand-32-bytes>
PRODUCT_INTEGRITY_KEY_VERSION=v1
```

Genera la clave local con `openssl rand -base64 32`. No guardes valores reales
en archivos rastreados. El Compose principal monta el HMAC como secreto desde
`credentials/private/product-integrity.key`; para ejecución local fuera de
Docker puedes proporcionar `PRODUCT_INTEGRITY_KEY` por el gestor de secretos
del entorno.

Si reutilizas PostgreSQL en el puerto estándar:

```env
DB_PORT=5432
```

## 6. Levantar PostgreSQL

Si tienes un `docker-compose.yml` propio del product-service:

```bash
docker compose up -d
```

Verifica:

```bash
docker compose ps
```

El estado debería indicar algo similar a:

```text
product-postgres    Up    healthy
```

### Si ya tienes PostgreSQL del User Service

Si el otro PostgreSQL utiliza:

```yaml
5432:5432
```

no levantes otro contenedor también con:

```yaml
5432:5432
```

porque obtendrás un error de puerto ocupado.

Para Product Service puedes utilizar:

```yaml
ports:
  - "5433:5432"
```

Entonces en `.env`:

```env
DB_PORT=5433
```

La lógica es:

```text
Windows             Docker
localhost:5433 ───► PostgreSQL:5432
```

## 7. Verificar la base de datos

Por ejemplo:

```bash
docker exec -it product-postgres psql -U product_bootstrap -d product_db
```

Dentro de PostgreSQL:

```sql
\dt
```

Una vez levantada la aplicación deberían aparecer:

```text
products
categories
product_categories
audit_log
```

Salir:

```sql
\q
```

## 8. Levantar FastAPI

Con el entorno virtual activado:

```bash
uvicorn app.main:app --reload
```

Resultado esperado:

```text
INFO: Uvicorn running on http://127.0.0.1:8000
INFO: Application startup complete.
```

## 9. Seed automático

Como tenemos:

```env
ENABLE_SEED=true
```

al iniciar el proyecto se ejecutará únicamente la carga inicial, después de
que el trabajo privilegiado `product-db-bootstrap` haya preparado el esquema:

```text
product-db-bootstrap (migración privilegiada, una vez por arranque)
      │
      ▼
Product Service (verificación de esquema en solo lectura)
      │
      ▼
seed_database()
      │
      ├── categorías
      ├── productos
      └── producto-categoría
```

Por ejemplo:

```text
🌱 Iniciando siembra de Product Service

📂 Registrando categorías...
📦 Registrando productos...
🔗 Registrando relaciones producto-categoría...

✅ Siembra completada correctamente
```

El seed es idempotente, por lo que reiniciar la aplicación no debería duplicar los registros.

También se puede ejecutar manualmente:

```bash
python -m app.db.seed
```

El runtime ya no crea tablas, funciones ni triggers. Para el Compose del
repositorio, el servicio `product-db-bootstrap` ejecuta las migraciones antes
de que arranque `products`.

## Auditoría de productos

Un trigger `ENABLE ALWAYS` audita cada `INSERT`, `UPDATE` y `DELETE` directo
en `products`, dentro de la misma transacción. Registra el usuario PostgreSQL,
la acción, el UUID del producto, snapshots anteriores/nuevos y el origen de
contexto del servicio. En SQL directo sin contexto de actor utiliza el UUID
cero y `db:<rol>`; `database_user` conserva el rol efectivo que vio PostgreSQL,
no la identidad de una persona física. `source` se basa en un contexto de sesión
que sirve como pista operativa, no como límite de autenticación: una conexión con
credenciales runtime puede establecer variables de sesión propias. El rol registrado
por PostgreSQL es la atribución confiable disponible. El HMAC no se guarda en los snapshots.

Los triggers `trg_audit_log_append_only` y `trg_audit_log_no_truncate`
impiden `UPDATE`, `DELETE` y `TRUNCATE`; el runtime solo tiene `SELECT` sobre
`audit_log`. Los triggers y funciones pertenecen a `product_bootstrap`, no a
`product_app`. Un superusuario conserva capacidad administrativa para cambiar
el esquema o desactivar triggers; sus cambios no son invisibles para el HMAC
si no conoce la clave fuera de la base de datos.

Para verificar la configuración y el bloqueo de escrituras sin dejar datos
de prueba:

```bash
psql -h 127.0.0.1 -p 5433 -U product_bootstrap -d product_db \
  -f app/db/audit_verification.sql
```

El script revierte su transacción y muestra los últimos registros de
auditoría. Para probar además el modo réplica como superuser, descomenta
el `SET LOCAL session_replication_role = replica` dentro del script.

## Integridad HMAC y migración

La firma HMAC-SHA256 usa JSON canónico con claves ordenadas y separadores
estables. Protege `id`, SKU, nombre, descripción, marca, precio decimal con dos
decimales, stock, stock mínimo, estado y eliminación lógica. La comparación se
hace con `compare_digest`; la API no devuelve la firma ni la clave. Una lectura
alterada genera un log con el UUID y responde HTTP 409 con un mensaje genérico.

La clave actual debe decodificar a 32 bytes. Para una instalación Compose,
crea el archivo ignorado por Git:

```bash
mkdir -p credentials/private
openssl rand -base64 32 > credentials/private/product-integrity.key
```

No reemplaces ese archivo si ya existe: las firmas existentes dependen de esa
clave. Configura `PRODUCT_INTEGRITY_KEY_VERSION` como `v1`; Compose monta el
archivo como secreto solo en el runtime y el trabajo de migración. Render debe
recibir el mismo valor como secreto `PRODUCT_INTEGRITY_KEY`.

`product-db-bootstrap` separa las migraciones DDL del runtime. `product_app`
no es propietario de tablas, no puede crear objetos ni roles, y solo tiene
DML de catálogo más lectura de `audit_log`. El bootstrap crea/usa
`product_bootstrap`, transfiere objetos y reduce los permisos de la cuenta
antigua. En volúmenes heredados, conserva tablas y valores; asigna firmas solo
a filas sin firma y falla si encuentra una firma existente inválida o metadatos
de firma incompletos. Para inicializar el HMAC de productos antiguos sin firma,
revisa primero los datos por un canal independiente y habilita
`PRODUCT_HMAC_TRUST_EXISTING=true` solo para esa migración. Después vuelve a
`false`. El proceso es idempotente y no recalcula firmas ya presentes.

Para rotar claves, configura la nueva versión y clave como actuales y conserva
las claves anteriores en `PRODUCT_INTEGRITY_PREVIOUS_KEYS` (objeto JSON por
versión) mientras las firmas antiguas se verifican. Re-firma por lotes
controlados con el servicio disponible y la clave versionada; elimina una
clave anterior solo cuando no queden filas que la usen. No cambies la versión
de una firma existente a mano.

En Render configura `PRODUCT_INTEGRITY_KEY` como secreto y ejecuta
`python -m app.db.bootstrap` como una tarea manual de migración separada, con
credenciales administrativas temporales que no se agreguen al entorno del
servicio web. Revisa la base heredada antes de permitir la firma inicial.

## 10. Comprobar que funciona

Abre:

```text
http://127.0.0.1:8000/health
```

Respuesta:

```json
{
  "status": "ok",
  "service": "product-service"
}
```

Después:

```text
http://127.0.0.1:8000/docs
```

Swagger permitirá ejecutar directamente:

- Products
- Categories
- Product Categories

sin necesidad de Postman.

## 11. Secuencia recomendada después de clonar

En Windows/PowerShell, el proceso completo puede resumirse así:

```powershell
git clone https://github.com/cdcaiza-5/secure-shop.git

cd secure-shop/product-service

python -m venv .venv

.venv\Scripts\Activate.ps1

pip install -r requirements.txt

docker compose up -d

uvicorn app.main:app --reload
```

Después accede a:

Swagger:

```text
http://127.0.0.1:8000/docs
```

Health:

```text
http://127.0.0.1:8000/health
```

Si `ENABLE_SEED=true`, no necesitas registrar manualmente datos iniciales: al levantar el servicio se crearán automáticamente categorías, productos y sus relaciones producto-categoría.
