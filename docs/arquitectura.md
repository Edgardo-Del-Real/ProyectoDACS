# Arquitectura

> **Estado:** documento de arquitectura del sistema en su implementación actual.
> **Última actualización:** 2026-12-07 (commit `7d1e57b`).

---

## 1. Decisiones tomadas

- **Monorepo:** el repositorio contiene el sistema completo con **npm workspaces**. Hoy existen
  `apps/frontend` y `apps/bff`; `services/*` y `packages/*` están declarados pero **no existen
  como directorios**.
- **Stack:** **Node + TypeScript** en ambas aplicaciones.
- **BFF (Backend For Frontend):** el frontend **no** habla con servicios de dominio; habla contra
  una única API, el BFF.
- **BFF framework:** **Fastify 5.12** (ver [`decisiones.md`](./decisiones.md) D1).
- **Persistencia:** **Prisma 7.10.1** con `@prisma/adapter-pg` y `pg` sobre **PostgreSQL 16 +
  PostGIS 3.4** (D2). El polígono se guarda como GeoJSON en una columna `Json`; las áreas se
  calculan con Turf en JS y PostGIS queda disponible vía `$queryRaw` para `ST_Area`/`ST_Contains`.
- **Identidad:** **Keycloak 26** como IdP OIDC (D7). El frontend usa Authorization Code + PKCE con
  `keycloak-js`; el BFF valida tokens RS256 contra el JWKS del realm y sincroniza usuarios en la
  tabla `Usuario`. Si Keycloak no está configurado, el BFF mantiene el **JWT local** como respaldo.
- **Mensajería:** se retiró **RabbitMQ** de `docker-compose.yml` (KAN-24, ver
  [`decisiones.md`](./decisiones.md) D3). Los jobs periódicos (alertas y cotizaciones) corren
  *in-process* dentro del BFF.
- **Estilos:** **Tailwind CSS 3.4** en el frontend (D6).
- **Infraestructura:** **Docker Compose** para `db` y `keycloak`; el compose también define los
  servicios `bff` y `frontend`, que publican los puertos de host 8090 y 5173.
- **Tests del frontend:** **Vitest 5** + Testing Library + jsdom.
- **Deploy:** se descartó **GitHub Pages**. El destino de producción sigue sin definirse.

---

## 2. Por qué un BFF

El frontend es una SPA. Si hablara directo con múltiples servicios de dominio habría estos
problemas:

- Una sola pantalla terminaría disparando **N requests** (parcela + precio + alerta + …).
- El cliente conocería la **topología interna** y quedaría **acoplado** a cada servicio.
- Cosas transversales (sesión/auth, CORS, cache, agregación) tendrían que resolverse en el browser.

El BFF resuelve esto: es la **única API que consume el frontend** y se encarga de:

1. **Agregar/componer** datos de varias fuentes en una sola respuesta apta para la UI.
2. **Aislar** al frontend de cambios internos (contrato único).
3. **Centralizar** sesión/auth, CORS, cache y manejo de errores del lado servidor.

El contrato con el frontend es una sola URL base: `VITE_API_URL` → **BFF**.

> Hoy el BFF hace todo el trabajo **en proceso**: no orquesta servicios porque no existen. La
> composición de llamadas descripta arriba es el objetivo arquitectónico, no el estado actual.

---

## 3. Componentes

| Componente | Rol | Estado |
| ---------- | --- | ------ |
| **Frontend (SPA)** | React 19 + Vite 8 + TypeScript + Tailwind. Rutas públicas (`/`, `/login`, `/registro`), protegidas con `<ProtectedRoute>` (`/panel`, `/mercado`, `/parcelas/nueva`, `/parcelas/:id`, `/parcelas/:id/recomendacion`, `/parcelas/:id/simulacion`) y `*` → `/`. | Implementado |
| **BFF** | Fastify 5.12. Única API del navegador. Registra `/api/auth`, `/api/parcelas`, `/api/mercado`, `/api/alertas` y `/api/reportes`, más health/ready. | Implementado (monolito, salvo mercado) |
| **Autenticación local** | `@fastify/jwt` + `bcryptjs`: `register`, `login`, `me` con `JWT_SECRET`. Actúa como respaldo cuando no hay Keycloak. | Implementado |
| **Keycloak** | IdP OIDC 26 (`quay.io/keycloak/keycloak:26.0`), `start-dev --import-realm`, realm `dacs` importado desde `infra/keycloak/realm-dacs.json`. Cliente público SPA `dacs-frontend` con PKCE. | Integrado y verificado end-to-end |
| **Validación de identidad en el BFF** | `apps/bff/src/services/keycloak.ts`: valida firma RS256 por JWKS, `iss` del realm y `azp`; vincula/sincroniza el usuario en `Usuario`. | Implementado |
| **Motor de rotación** | Lógica de dominio dentro del BFF (`apps/bff/src/services/rotacion.ts`), apoyada en los catálogos `Cultivo` y `ReglaRotacion`. | Implementado en proceso |
| **Recomendación agronómica** | Servicio de dominio del BFF sobre la rotación y los datos de la parcela. | Implementado |
| **Servicio mercado** | `services/mercado`: Fastify propio con cotizaciones, sync con la Bolsa de Cereales, tipo de cambio (BCRA) y simulación. Dueño de `Precio` y `ParametroEconomico`. Sin puerto publicado: el BFF lo llama por HTTP interno (`MERCADO_SERVICE_URL`) y mantiene `/api/mercado` y la simulación con el mismo contrato. | Extraído (paso 2) |
| **Alertas** | Riesgo climático por parcela (`/api/alertas`), con notificación por email vía Nodemailer y ejecución *in-process*. | Implementado |
| **Simulación (US-10)** | Cálculo de rentabilidad por parcela en el servicio mercado; el BFF valida la propiedad de la parcela y le pasa superficie, rindes y catálogo. Usa el tipo de cambio del BCRA con valor de respaldo. | Implementado |
| **Reportes (US-11)** | Informe descargable en PDF (`/api/reportes`) y asociación de productor. | Implementado |
| **Persistencia** | PostgreSQL 16 + PostGIS 3.4 vía Prisma 7.10.1 y `@prisma/adapter-pg`. **Siete migraciones** y un seed de catálogos agronómicos. | Implementado |
| **Integración Open-Meteo** | Pronóstico por parcela, con cache en `PronosticoClima`. | Implementado |
| **Documentación de API** | OpenAPI 3 + Swagger UI montada en `/docs`. | Implementado |
| **CI** | GitHub Actions con tres jobs sobre Node 24: `frontend` (lint + build + tests), `bff` y `mercado` (lint + build + tests + `prisma validate`). Sin deploy. | Implementado |
| **Broker de mensajería** | RabbitMQ (D3). | Retirado del compose (KAN-24) |

### Exposición de red

Hay tres piezas con puerto de host: el **BFF** (8090 → 8080 en el compose, 8080 en modo híbrido), el
**frontend** (5173) y **Keycloak** (`${KEYCLOAK_PORT:-8081}` → 8080). PostgreSQL publica
`${DB_PORT:-5432}` → 5432. El **servicio mercado** no publica puerto: solo se alcanza desde la red
del compose (`http://mercado:8082`) y confía en ella (no recibe el token del usuario; el BFF ya lo
validó). El BFF accede a PostgreSQL, a Open-Meteo, al JWKS de Keycloak y al servicio mercado.

---

## 4. Flujo de una request

El BFF expone estos grupos de endpoints:

| Grupo | Endpoints |
| ----- | --------- |
| Sistema | `GET /health`, `GET /api/health`, `GET /ready`, `GET /api/ready` |
| Auth | `POST /api/auth/register`, `POST /api/auth/login`, `GET /api/auth/me` |
| Parcelas | CRUD de `/api/parcelas`, campañas, clima, rotación, recomendación y simulación |
| Mercado | `/api/mercado` |
| Alertas | `/api/alertas` |
| Reportes | `/api/reportes` |
| Documentación | `GET /docs` |

### Ejemplo real: consultar el clima de una parcela

```
Navegador ──(JWT)──▶ BFF  GET /api/parcelas/:id/clima
                        ├─▶ Prisma → PronosticoClima (cache, uno por parcela)
                        ├─ cache vigente ──▶ responde
                        └─ cache vencido o ausente
                             ├─▶ Open-Meteo (pronóstico por coordenadas)
                             ├─▶ upsert del cache en PostgreSQL
                             └─▶ responde
```

El frontend hace **una** llamada y no sabe que existe un proveedor externo ni un cache. Ese es el
valor del BFF. La rotación, la recomendación y la simulación siguen el mismo patrón: el BFF resuelve
todo en proceso contra los catálogos de la base y devuelve una respuesta ya armada para la UI.

### Flujo de autenticación

```
Navegador ──(PKCE)──▶ Keycloak  /realms/dacs/protocol/openid-connect/auth
                          └─▶ redirige con authorization code
Navegador ──(code)──▶ Keycloak  /token ──▶ access token (RS256)
Navegador ──(Bearer)──▶ BFF
                          ├─▶ JWKS del realm (cache de claves)
                          ├─▶ valida firma, iss y azp
                          └─▶ sincroniza el usuario en Prisma (JIT)
```

Sin Keycloak configurado, el BFF emite y valida sus propios tokens con `JWT_SECRET`, y el frontend
usa el formulario local de login/registro.

> Cuando existan microservicios, este mismo esquema se extiende: el BFF compone las llamadas
> internas y el navegador sigue viendo un único contrato `/api`.

---

## 5. Estructura del monorepo

```
ProyectoDACS/
├── apps/
│   ├── frontend/          # SPA React + Vite (base '/')
│   │   ├── src/
│   │   │   ├── api/       # cliente HTTP: apiFetch
│   │   │   ├── components/# layout, auth, mapa
│   │   │   ├── config/    # keycloak.ts
│   │   │   ├── context/   # estado de autenticación
│   │   │   ├── pages/     # parcelas, recomendación, simulación
│   │   │   ├── test/      # setup de Vitest
│   │   │   ├── types/
│   │   │   ├── views/
│   │   │   └── router.tsx
│   │   └── vite.config.ts
│   └── bff/               # Fastify + Prisma
│       ├── src/
│       │   ├── routes/    # auth, parcelas, clima, rotacion, mercado,
│       │   │              # recomendacion, simulacion, alertas, reportes, health
│       │   ├── clients/   # cliente HTTP del servicio mercado
│       │   ├── services/  # rotacion, recomendacion, keycloak, openmeteo,
│       │   │              # alertas, reportes
│       │   ├── plugins/   # auth, swagger
│       │   ├── utils/     # circuit-breaker
│       │   ├── db.ts
│       │   └── index.ts
│       └── prisma/        # schema, 7 migraciones, seed.ts
├── services/
│   └── mercado/           # Fastify + Prisma (subset, sin migraciones)
│       └── src/           # routes, services (mercado, simulacion, tipoCambio,
│                          # bolsaCereales), scripts/sync-mercado.ts
├── packages/
│   └── contratos/         # tipos .d.ts compartidos BFF ↔ servicios
├── infra/
│   └── keycloak/          # realm-dacs.json
├── docs/                  # documentación
├── odd/tasks/             # fichas de trabajo por rama/tarea
├── .github/workflows/     # ci.yml
├── docker-compose.yml     # db, keycloak, mercado, bff, frontend
├── package.json           # raíz de npm workspaces
└── package-lock.json
```

**Hecho:** `apps/frontend`, `apps/bff`, `services/mercado` y `packages/contratos` se construyen
desde la raíz. Un servicio nuevo entra sin tocar la configuración de workspaces.

**Falta:** extraer `agro` y `parcelas + usuarios`, y mover `Precio` a su propio schema (ver
[`microservicios.md`](./microservicios.md)).

---

## 6. Decisiones abiertas

1. **Modelo de microservicios:** cuándo y cómo dividir el monolito, y con qué granularidad (¿3–4
   servicios agrupados o los 7 del documento?). Mientras no se ejecute, RNF-04, RNF-11 y RNF-12
   quedan sin respaldo arquitectónico.
2. **Destino del deploy:** plataforma, gestión de secretos y ejecución de migraciones. Hoy no hay
   workflow de deploy, entorno de producción ni hosting.
3. **Keycloak obligatorio o no:** definir si la autenticación federada pasa a ser el único camino o
   si el JWT local se mantiene como opción permanente. La integración existe, pero **no está
   verificada end-to-end**.
