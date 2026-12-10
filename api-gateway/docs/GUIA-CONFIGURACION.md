# Cómo construir el API Gateway de SecureShop

Traefik recibe HTTP en `http://localhost:8088` y redirige a HTTPS en `https://localhost:8443`. El gateway sirve a React, Postman e Insomnia y reenvía por la red interna con mTLS.

~~~text
Navegador / Postman / Insomnia
             |
     localhost:8443 (Traefik, HTTPS)
             |
     Red interna de Compose
       ├── frontend:3000
       ├── users:3001
       ├── products:8000
       └── orders:8080
~~~

## 1. Crear la carpeta y preparar el entorno

Ejecuta estos comandos desde la raíz de SecureShop.

~~~powershell
New-Item -ItemType Directory -Path api-gateway -Force
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
~~~

Configura las contraseñas de las bases y `JWT_SECRET`. Si tus volúmenes ya tienen datos, conserva las credenciales con las que se inicializaron. `GATEWAY_PORT` define el puerto HTTP del equipo y vale `8088`; `GATEWAY_HTTPS_PORT` define el HTTPS y vale `8443`.

## 2. Definir el puerto y la configuración de arranque

Crea [traefik.yml](../traefik.yml) dentro de `api-gateway/`.

~~~yaml
entryPoints:
  web:
    address: ":8088"   # redirige a websecure
  websecure:
    address: ":8443"
    http:
      tls: {}

providers:
  file:
    filename: /etc/traefik/routes.yml
    watch: false

ping:
  entryPoint: web
~~~

- `entryPoints.web.address` abre el puerto HTTP interno `8088` y redirige a `websecure`. Las reglas escuchan en `websecure` (`8443`) con TLS.
- `providers.file.filename` señala el archivo que contiene las rutas. Con `watch: false`, reconstruye la imagen para incorporar cambios.
- `ping.entryPoint` habilita `GET /ping` en ese puerto para comprobar que Traefik responde.

## 3. Crear las rutas y los destinos

Guarda este contenido en [routes.yml](../routes.yml).

~~~yaml
http:
  routers:
    users:
      entryPoints: [web]
      rule: >-
        Path(`/api/v1/health`) ||
        PathRegexp(`^/api/v1/(auth|users|roles|modulos|menus|user-roles)(/|$)`)
      service: users

    products:
      entryPoints: [web]
      rule: PathRegexp(`^/api/v1/(products|categories|product-categories)(/|$)`)
      service: products

    products-health:
      entryPoints: [web]
      rule: Path(`/api/v1/health/products`)
      middlewares: [products-health-path]
      service: products

    orders:
      entryPoints: [web]
      rule: PathRegexp(`^/api/v1/orders(/|$)`)
      service: orders

    frontend:
      entryPoints: [web]
      rule: PathPrefix(`/`) && !Path(`/api`) && !PathPrefix(`/api/`)
      priority: 1
      service: frontend

  middlewares:
    products-health-path:
      replacePath:
        path: /health

  services:
    users:
      loadBalancer:
        servers:
          - url: https://users:3001
    products:
      loadBalancer:
        servers:
          - url: https://products:8000
    orders:
      loadBalancer:
        servers:
          - url: https://orders:8080
    frontend:
      loadBalancer:
        servers:
          - url: http://frontend:3000
~~~

1. Cada regla bajo `http.routers` decide qué solicitudes acepta. Por ejemplo, la regla de productos coincide con `/api/v1/products/` y con `/api/v1/products/<id>`.
2. El campo `service` conecta la regla con un destino bajo `http.services`. El nombre `products` en `http://products:8000` se resuelve dentro de la red de Compose.
3. El middleware `products-health-path` reescribe `/api/v1/health/products` a `/health` antes de enviarlo a FastAPI. Las rutas del catálogo conservan su ruta original.
4. La regla del frontend sirve las páginas y sus archivos estáticos. Sus exclusiones reservan `/api` y `/api/...` para las reglas de API. Una ruta de API desconocida devuelve `404`.

Traefik reenvía el encabezado `Authorization`. El microservicio de usuarios mantiene el login, MFA y la emisión de JWT. Cada aplicación conserva sus propias comprobaciones de permisos. [Configuración de rutas por archivo de Traefik](https://doc.traefik.io/traefik/reference/dynamic-configuration/file/)

## Rate limiting de la API

Traefik aplica `api-general` a las rutas de usuarios, productos, pedidos y sus endpoints de salud: promedio de **60 solicitudes por minuto por IP**, con un burst de **30** para absorber ráfagas cortas de navegación. En creación de pedidos, `POST /api/v1/orders`, `orders-create-limit` permite **5 por minuto**, con un burst de **3**. El bucket de creación es independiente del general; las lecturas de pedidos solo usan el general. Si la carga observada requiere ajustes, cambia `average`, `period` y `burst` en `routes.yml` y vuelve a construir `gateway`.

El rate limiter usa la dirección de conexión (`RemoteAddr`) de Traefik. No se selecciona la identidad desde `X-Forwarded-For` y el entrypoint no confía en cabeceras reenviadas de clientes. Esto es apropiado para Compose, donde Traefik recibe directamente las conexiones. Traefik documenta `RemoteAddr` como criterio predeterminado cuando no se configura `ipStrategy` ([rateLimit de Traefik 3.6](https://doc.traefik.io/traefik/v3.6/reference/routing-configuration/http/middlewares/ratelimit/)).

`render.yaml` despliega los servicios por separado y no incluye Traefik; estos límites del gateway se aplican al stack de Docker Compose. Si se coloca Traefik detrás de otro proxy en el futuro, configura únicamente las IP/CIDR de ese proxy en `forwardedHeaders.trustedIPs` y vuelve a evaluar cómo obtener una IP de cliente segura para el rate limiter. No habilites `forwardedHeaders.insecure` ni confíes en valores de `X-Forwarded-For` suministrados por clientes.

Con los servicios de Compose levantados, ejecuta la prueba de integración real desde la raíz:

~~~powershell
node --test api-gateway/tests/rate-limit.integration.test.mjs
~~~

La prueba crea una red efímera con clientes de IP distintas, verifica los límites general y específico, intenta falsificar `X-Forwarded-For` y comprueba HTTPS, mTLS y las rutas del frontend. Al terminar retira sus contenedores y su red temporal; no toca volúmenes.

## 4. Crear el Dockerfile y construir la imagen

Agrega el [Dockerfile](../Dockerfile) dentro de `api-gateway/`.

~~~dockerfile
FROM traefik:v3.6

COPY traefik.yml /etc/traefik/traefik.yml
COPY routes.yml /etc/traefik/routes.yml
~~~

`FROM` selecciona la imagen base de Traefik. Cada `COPY` incorpora uno de los archivos YAML a la imagen. Puedes construir solo el gateway desde la raíz con este comando.

~~~powershell
docker build -t secureshop-gateway ./api-gateway
~~~

## 5. Integrar el gateway en el Compose global

Agrega `gateway` bajo `services` en [compose.yaml](../../compose.yaml). Si la clave `services` ya existe, agrega el bloque dentro de ella.

~~~yaml
services:
  gateway:
    build: ./api-gateway
    ports:
      - "127.0.0.1:${GATEWAY_PORT:-8088}:8088"
      - "127.0.0.1:${GATEWAY_HTTPS_PORT:-8443}:8443"
    depends_on:
      frontend:
        condition: service_healthy
      users:
        condition: service_healthy
      products:
        condition: service_healthy
      orders:
        condition: service_healthy
    healthcheck:
      test: ["CMD", "traefik", "healthcheck", "--ping"]
      interval: 10s
      timeout: 4s
      retries: 5
~~~

- `build` apunta al directorio del gateway y usa su Dockerfile.
- `ports` publica `8088` (redirección HTTP) y `8443` (HTTPS). La dirección `127.0.0.1` limita el acceso al entorno local. Los certificados se generan con `node scripts/setup-local-tls.mjs`.
- `depends_on` espera a que el frontend y las tres API estén saludables.
- `healthcheck` consulta el `/ping` interno mediante el comando de Traefik.

Retira los bloques `ports` de `frontend`, `users`, `products` y `orders` en el Compose global. Conserva sus puertos internos y chequeos de salud. Configura el argumento del build del frontend para que React consulte el mismo origen por el que se sirve la interfaz.

~~~yaml
build:
  context: ./sakai-react
  args:
    NEXT_PUBLIC_USERS_API_URL: /api/v1
~~~

## 6. Levantar y verificar

~~~powershell
docker compose config --quiet
docker compose up -d --build --wait
docker compose ps
curl.exe --cacert credentials/public/ca.crt -f https://localhost:8443/ping
curl.exe --cacert credentials/public/ca.crt -f https://localhost:8443/api/v1/health
curl.exe --cacert credentials/public/ca.crt -f https://localhost:8443/api/v1/health/products
curl.exe --cacert credentials/public/ca.crt -f "https://localhost:8443/api/v1/orders?page=0&size=5"
~~~

Las cuatro solicitudes deben responder con `200`. Abre [SecureShop](https://localhost:8443/auth/login) para probar la interfaz. Si obtienes `502`, revisa `docker compose logs --tail 100 gateway users products orders frontend` y comprueba que el nombre y el puerto interno del destino coincidan con Compose.

## 7. Habilitar el retorno de Google OAuth

Si usas Google, registra `https://localhost:8443/api/v1/auth/google/callback` como URI de redireccionamiento autorizado del cliente OAuth en Google Cloud. Usa el mismo host y puerto al abrir la aplicación y en estas variables. Si configuraste otro puerto, sustitúyelo en los tres lugares.

```dotenv
AUTH_FRONTEND_URL=https://localhost:8443
GOOGLE_REDIRECT_URI=https://localhost:8443/api/v1/auth/google/callback
```

Si ya tenías un `CORS_ORIGINS` explícito para la URL anterior, actualízalo también. Después de editar `.env`, aplica el cambio con `docker compose up -d --wait`. Usuarios conserva la gestión de OAuth, JWT, roles y MFA. Traefik reenvía el encabezado `Authorization` a los servicios.

El gateway actual está configurado para uso local. Pedidos acepta llamadas sin JWT en su implementación actual. Antes de exponerlo a Internet, hace falta validar la identidad y los permisos sobre cada pedido.

## 8. Preparar los datos iniciales

Si la base está vacía, ejecuta los seeds desde la raíz. En una base con cambios que quieras conservar, evita volver a ejecutar el seed de usuarios porque puede restaurar las cuentas de demostración.

```powershell
docker compose exec -T users node dist/database/seed.js
docker compose exec -T products python -m app.db.seed
```

Sigue la [guía de endpoints para Postman e Insomnia](GUIA-ENDPOINTS.md) para obtener un token y probar cada servicio.
