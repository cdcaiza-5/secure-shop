# Despliegue de SecureShop en Render

`render.yaml` configura el Frontend y Traefik como servicios web públicos. Las
APIs de Users, Products y Orders se configuran como servicios privados (`pserv`)
y las dos bases PostgreSQL declaradas en el Blueprint tienen `ipAllowList: []`.
El API Gateway es el único acceso público a las rutas `/api/v1/...`; el Frontend
sigue siendo público para servir la aplicación web.

## Secret Files que debe cargar un administrador

Render Blueprints no permite declarar Secret Files. Cargue estos archivos desde
el Dashboard para cada servicio indicado. Emita certificados de despliegue
separados de los certificados de desarrollo local. No suba claves privadas al
repositorio ni use el CA local como CA de producción.

| Servicio | Secret Files requeridos |
| --- | --- |
| `secure-shop-gateway` | `internal-ca.crt`, `gateway-client.crt`, `gateway-client.key` |
| `secure-shop-users` | `internal-ca.crt`, `users-server.crt`, `users-server.key` |
| `secure-shop-products` | `internal-ca.crt`, `products-server.crt`, `products-server.key` |
| `secure-shop-orders` | `internal-ca.crt`, `orders-server.crt`, `orders-server.key` |

Los certificados de servidor deben incluir en SAN DNS el hostname privado
exacto que Render devuelve en `USERS_HOSTPORT`, `PRODUCTS_HOSTPORT` y
`ORDERS_HOSTPORT`, respectivamente, y permitir uso de servidor TLS. El certificado
`gateway-client.crt` debe permitir uso de cliente TLS y estar firmado por el CA
cargado en los tres servicios. Users y Products requieren
certificado/clave/CA por sus variables `TLS_*_FILE`; Orders carga los archivos
al activar el perfil `mtls`. El Gateway valida el CA y presenta su certificado
de cliente al conectar con los tres servicios.

## Variables manuales de User Service

Después de crear los servicios, configure en `secure-shop-users`:

- `CORS_ORIGINS`: URL pública completa del servicio Frontend, sin barra final.
- `AUTH_FRONTEND_URL`: la misma URL pública completa del Frontend.
- `GOOGLE_REDIRECT_URI`: URL pública del Gateway seguida por
  `/api/v1/auth/google/callback`.
- Mantenga `GOOGLE_CLIENT_ID` y `GOOGLE_CLIENT_SECRET` como variables secretas y
  registre el mismo callback exacto en Google Cloud Console.

Las URLs externas se generan al crear los servicios. Por eso el administrador
debe copiarlas desde Render y Google Cloud Console; no hay valores inventados en
el Blueprint. Configure también los secretos `USERS_DATA_ENCRYPTION_KEY`,
`USERS_DATA_HMAC_KEY`, credenciales OAuth/correo y `ORDER_EMAIL_SERVICE_TOKEN`
en el Dashboard. El Blueprint genera `JWT_SECRET` y deja las claves de datos
como variables no sincronizadas.

## Dependencia de MySQL de Orders

El Blueprint no declara una base MySQL administrada. `SPRING_DATASOURCE_URL`,
usuario y contraseña siguen siendo manuales. Antes de producción, confirme que
el proveedor MySQL admite conectividad privada desde Oregon y use su endpoint
privado con TLS. Si solo ofrece un endpoint público, la condición de mantener
todas las bases de datos privadas no queda satisfecha.

## Verificación después del despliegue

El Render Edge termina TLS público y reenvía HTTP al puerto `PORT` del Gateway.
El Gateway escucha en todas las interfaces en ese puerto; TLS/mTLS se mantiene
entre Traefik y los microservicios. Verifique en el Dashboard que los tres
microservicios sean `Private Service` sin URL pública y que solo Frontend y
Gateway sean servicios web públicos. Pruebe `/ping`, las rutas API, CORS,
OAuth, rate limits, los certificados y las conexiones a las bases antes de
considerar completada la migración.

En el perfil Render el rate limit usa `CF-Connecting-IP`, que debe representar
la IP del cliente después del proxy de Render. Confirme en logs/pruebas del
despliegue que el borde sobrescribe ese encabezado y que un cliente no puede
suplantarlo. La plantilla local sigue usando la dirección de conexión como
identidad y no confía en encabezados aportados por el cliente.
