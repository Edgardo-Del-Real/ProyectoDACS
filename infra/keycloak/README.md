# Keycloak — realm de desarrollo

Este directorio contiene el **realm de desarrollo** que Keycloak importa al arrancar
(`start-dev --import-realm`). **No es configuración de producción.**

## Qué se importa

| Elemento | Valor |
| -------- | ----- |
| Realm | `dacs` |
| Cliente | `dacs-frontend` (público, flujo Authorization Code + PKCE) |
| Redirect URIs | `http://localhost:5173/*`, `http://127.0.0.1:5173/*` |
| Roles de realm | `AGRICULTOR`, `COOPERATIVA`, `TECNICO` |
| Usuarios | `productor@dacs.com`, `cooperativa@dacs.com`, `tecnico@dacs.com` |

Las contraseñas de los usuarios de prueba viven en este mismo archivo
(`users[].credentials[].value`). Es deliberado: son credenciales de desarrollo, igual que
`admin` / `admin`. **No reutilizar en ningún entorno real.**

## Por qué `directAccessGrantsEnabled: true`

El flujo real de la aplicación es **Authorization Code + PKCE** (el que usa el navegador). Ese
flujo no se puede ejercitar sin un navegador.

Para poder verificar el circuito completo de forma automática (Keycloak emite el token → el BFF
valida la firma contra JWKS → el BFF resuelve el usuario), el cliente de **desarrollo** habilita
además *Direct Access Grants* (password grant). Eso permite que `npm run test:e2e:keycloak`
obtenga un token sin navegador.

En producción:

- el cliente **no** debe habilitar Direct Access Grants;
- los usuarios y contraseñas de este archivo no deben existir;
- el realm debe administrarse fuera del repositorio.

## El claim `sub` y el client scope `basic`

Desde Keycloak 25, los claims `sub` y `auth_time` los aporta el client scope **`basic`**, que
Keycloak agrega por defecto a los clientes nuevos. Este realm importa el cliente con
`defaultClientScopes` explícito; si `basic` no está en esa lista, **los access tokens salen sin
`sub`** y el BFF los rechaza con 401 (`Token OIDC sin claim sub`).

Por eso la lista incluye `basic` primero. Si se agrega un cliente nuevo a este realm, verificar que
`basic` esté entre sus default client scopes.

## Verificación end-to-end

Con Keycloak y el BFF levantados en modo Keycloak:

```bash
npm run test:e2e:keycloak --workspace @proyectodacs/bff
```

El script (`apps/bff/scripts/e2e-keycloak.mjs`) recorre: discovery del realm, token de usuario,
validación JWKS + sync JIT, acceso a `/api/parcelas`, rechazo de un JWT local y bloqueo del login
local. Lee las credenciales del usuario de prueba desde este mismo archivo, así que no hay secretos
duplicados.

## Cómo levantarlo

```bash
docker compose up -d keycloak
```

- Puerto del host: `${KEYCLOAK_PORT:-8081}` → 8080 del contenedor.
- Consola: <http://localhost:8081/admin> (`admin` / `admin` por defecto, configurables con
  `KEYCLOAK_ADMIN` y `KEYCLOAK_ADMIN_PASSWORD`).
- Discovery: <http://localhost:8081/realms/dacs/.well-known/openid-configuration>

El contenedor no monta volumen de datos: cada recreación vuelve a importar este realm desde cero.
Si cambiás el JSON, recreá el contenedor:

```bash
docker compose up -d --force-recreate keycloak
```
