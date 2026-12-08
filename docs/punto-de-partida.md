# Punto de Partida

> Documento de arranque del proyecto. **Objetivo:** que cualquier integrante del equipo pueda
> abrir el repo, entender el estado real y saber exactamente por dónde empezar.
>
> **Última actualización:** 2026-12-07 · **Commit de referencia:** `7d1e57b` (main)

---

## 1. Qué es este proyecto

**ProyectoDACS** es el Trabajo Práctico de **Desarrollo de Aplicaciones Cliente-Servidor (DACS)**.

El dominio del negocio es un **Sistema de Apoyo a Pequeños Agricultores** (contexto argentino): el
productor delimita su parcela en un mapa, consulta el pronóstico de clima, recibe una recomendación
de rotación de cultivos, sigue las cotizaciones de mercado, simula la rentabilidad del ciclo y
descarga un informe en PDF.

La definición funcional completa (APIs, requisitos, historias de usuario) está transcripta en
[`definicion-mvp.md`](./definicion-mvp.md), y la arquitectura del sistema en
[`arquitectura.md`](./arquitectura.md).

### Panorama funcional (resumen)

**Las 11 historias de usuario (US-01 a US-11) están implementadas y mergeadas en `main`.** No queda
ninguna historia pendiente. Las de fase 2 son **US-10 (simulación de rentabilidad)** y **US-11
(informe en PDF)**.

| Área funcional | Qué resuelve | Estado |
| -------------- | ------------ | ------ |
| **Parcelas** | Dibujar la parcela en un mapa, calcular hectáreas y CRUD completo | ✅ Implementada |
| **Autenticación** | Registro/login local y OIDC + PKCE con Keycloak | ✅ Implementada y verificada end-to-end |
| **Clima** | Pronóstico por parcela con cache en base de datos | ✅ Implementada |
| **Rotación** | Catálogo, plan de rotación y recomendación agronómica | ✅ Implementada |
| **Mercado** | Cotizaciones y precios de referencia | ✅ Implementada |
| **Alertas** | Riesgo climático con notificación por email | ✅ Implementada |
| **Simulación** | Rentabilidad del ciclo productivo (US-10) | ✅ Implementada |
| **Reportes** | Informe descargable en PDF (US-11) | ✅ Implementada |

### Integraciones externas

| Integración | Estado |
| ----------- | ------ |
| **Open-Meteo** (pronóstico por parcela) | ✅ Implementada, con cache en base de datos |
| **Leaflet + OpenStreetMap** (mapa) | ✅ Implementada |
| **Keycloak** (identidad OIDC) | ✅ Integrada y verificada end-to-end |
| **BCRA** (tipo de cambio para simulaciones) | ✅ Integrada, con valor de respaldo |
| **Bolsa de Cereales** (cotizaciones de mercado) | ✅ Implementada (`apps/bff/src/services/bolsaCereales.ts`) |
| **Matba Rofex / Remarkets** (futuros agrícolas) | ⬜ No integrada |

---

## 2. Estado actual del repo (verificado 2026-12-07)

> El repositorio es un **monorepo de npm workspaces** con dos aplicaciones: `apps/frontend` y
> `apps/bff`. El BFF **existe y funciona**, pero es un **monolito**: concentra toda la lógica de
> dominio. Los paths `services/*` y `packages/*` están declarados en `workspaces` pero **no existen
> como directorios**, así que **no hay microservicios**.

| Check | Comando (desde la raíz) | Estado |
| ----- | ----------------------- | ------ |
| Dependencias | `npm install` | ✅ Resuelve los workspaces `apps/frontend` y `apps/bff` |
| Build | `npm run build` | ✅ Frontend: `tsc -b && vite build`. BFF: `prisma generate && tsc` |
| Lint | `npm run lint` | ✅ ESLint en ambos workspaces |
| Tests | `npm run test` | ✅ BFF: 151 tests en 34 suites. Frontend: 24 tests en 5 archivos |
| Dev frontend | `npm run dev` | ✅ `http://localhost:5173` (raíz `/`) |
| Dev BFF | `npm run dev --workspace @proyectodacs/bff` | ✅ `http://localhost:8080` |
| Infraestructura | `docker compose up -d db` | ✅ PostgreSQL/PostGIS (Keycloak opcional) |
| CI | `.github/workflows/ci.yml` | ✅ Jobs `frontend` y `bff` sobre Node 24 |

> Esta tabla describe **qué hace cada comando**, no un resultado de ejecución: en la verificación
> del 2026-12-07 se inspeccionó el código y la configuración, pero **no se corrieron** build, lint,
> tests ni la CI. El estado real de la CI se consulta en GitHub Actions.

### Stack del frontend

| Capa | Tecnología |
| ---- | ---------- |
| Build tool | Vite 8.2 (`base: '/'`) |
| UI | React 19.2 |
| Lenguaje | TypeScript ~6.0 |
| Ruteo | react-router-dom 7.18 |
| Mapas | Leaflet 1.9 + react-leaflet 5 + Geoman 2.20 + Turf 7.4 |
| Estilos | Tailwind CSS 3.4 |
| Autenticación | `keycloak-js` (OIDC + PKCE) |
| Tests | **Vitest 5** + Testing Library + jsdom |

### Stack del BFF

| Capa | Tecnología |
| ---- | ---------- |
| Framework | Fastify 5.12 |
| Auth | `@fastify/jwt` 10 + `bcryptjs`; validación RS256 por JWKS con `jose` |
| Documentación | `@fastify/swagger` 9 + `@fastify/swagger-ui` 6 (UI en `/docs`) |
| ORM | Prisma 7.10.1 con `@prisma/adapter-pg` y `pg` |
| Base de datos | PostgreSQL 16 + PostGIS 3.4 |
| Email | Nodemailer |
| Geo | Turf 7.4 en JS; PostGIS disponible vía `$queryRaw` |
| Dev runner | `tsx watch` |
| Tests | Runner nativo de Node (`node --import tsx --test`) |

---

## 3. Estructura actual

```
ProyectoDACS/
├── apps/
│   ├── frontend/            # ✅ SPA React + Vite (base '/')
│   │   ├── src/
│   │   │   ├── api/         # cliente HTTP (apiFetch)
│   │   │   ├── components/  # layout, auth, mapa
│   │   │   ├── config/      # keycloak.ts
│   │   │   ├── context/     # estado de autenticación
│   │   │   ├── pages/       # parcelas, recomendación, simulación
│   │   │   ├── test/        # setup de Vitest
│   │   │   ├── types/
│   │   │   ├── views/       # home, login, registro, panel, mercado
│   │   │   └── router.tsx   # rutas públicas y protegidas
│   │   ├── vite.config.ts
│   │   └── .env.example
│   └── bff/                 # ✅ Fastify + Prisma
│       ├── src/
│       │   ├── routes/      # auth, parcelas, clima, rotacion, mercado,
│       │   │                # recomendacion, simulacion, alertas, reportes, health
│       │   ├── services/    # dominio: rotacion, openmeteo, keycloak, etc.
│       │   ├── plugins/     # auth, swagger
│       │   ├── utils/       # circuit-breaker
│       │   ├── db.ts
│       │   └── index.ts
│       ├── prisma/          # schema, 7 migraciones y seed.ts
│       └── .env.example
├── infra/
│   └── keycloak/            # realm-dacs.json (importado por el compose)
├── docs/                    # documentación del proyecto
├── odd/tasks/               # fichas de trabajo por rama/tarea
├── .github/workflows/       # CI (ci.yml)
├── docker-compose.yml       # db, keycloak, bff, frontend
├── package.json             # raíz de npm workspaces
└── package-lock.json
```

> `services/` y `packages/` están declarados en los workspaces pero **todavía no existen**. Se
> crean cuando se extraiga el primer servicio o se necesite código compartido. Mientras tanto, la
> lógica de dominio vive en `apps/bff/src/services/` (por ejemplo, el motor de rotación en
> `rotacion.ts`).

### Migraciones

Siete migraciones, aplicadas en este orden:

`init`, `auth_and_campanias`, `add_pronostico_clima`, `add_agronomic_catalogs`,
`add_posicion_and_moneda_to_precio`, `add_alertas_us06`, `add_asociacion_productor_us11`.

Modelos Prisma: `Usuario`, `Parcela`, `CampaniaCultivo`, `PronosticoClima`, `Precio` (con `posicion`
y `moneda`), `Cultivo`, `ReglaRotacion`, `ParametroEconomico`, `Alerta`, `AsociacionProductor`.

---

## 4. Decisiones: tomadas y abiertas

### ✅ Ya tomadas

1. **Monorepo:** el repo contiene frontend y BFF con **npm workspaces**.
2. **Stack:** **Node + TypeScript** en ambas aplicaciones.
3. **Framework del BFF:** **Fastify** (D1 en [`decisiones.md`](./decisiones.md)).
4. **Persistencia:** **Prisma 7** con `@prisma/adapter-pg` sobre **PostgreSQL 16 + PostGIS 3.4**
   (D2). El polígono se guarda como GeoJSON en una columna `Json` y las áreas se calculan con
   Turf; PostGIS queda disponible vía `$queryRaw`.
5. **BFF como única API del frontend:** el navegador solo conoce `VITE_API_URL`.
6. **Identidad:** **Keycloak 26** con OIDC + PKCE en el frontend y validación de tokens por JWKS en
   el BFF (D7). **Si Keycloak no está configurado, el BFF sigue operando con JWT local.**
7. **Infraestructura con Docker Compose:** `db` y `keycloak` en contenedores; modo de trabajo
   **híbrido** con BFF y frontend en el host.
8. **Mensajería:** **RabbitMQ descartado para el MVP** (D3 cerrada en KAN-24). Los jobs periódicos
   corren *in-process* dentro del BFF.
9. **Estilos:** **Tailwind** (D6).
10. **Tests del frontend:** **Vitest 5** con Testing Library y jsdom.
11. **Deploy:** se descartó GitHub Pages. El destino real todavía no está definido.

### ⬜ Abiertas

1. **Microservicios (D4):** no se inició la separación. Falta decidir **cuándo** dividir y con qué
   granularidad (¿3–4 servicios agrupados o los 7 del documento?). Hoy todo el dominio está en el
   BFF, y eso deja sin defensa los RNF-04, RNF-11 y RNF-12.
2. **Deploy de producción:** plataforma, variables, gestión de secretos y proceso de migraciones.
   No existe workflow de deploy, entorno de producción ni hosting.
3. **Keycloak obligatorio o no:** hoy es opcional y el JWT local sigue disponible como respaldo;
   falta decidir si la autenticación federada pasa a ser el único camino.
4. **Tests end-to-end:** no hay ninguno; la cobertura es de unitarios e integración.
5. **Advisories de `npm audit`:** quedan 6 (ver punto 8).

---

## 5. Por dónde arrancar

El alcance funcional está cerrado. Lo que queda es **deuda arquitectónica y de entrega**, no
historias de usuario.

### Frente A — Separar microservicios (prioridad de defensa)

⬜ No hay que "completar" servicios existentes: hay que **extraerlos** desde el monolito. El plan
propuesto (`packages/contratos` → mercado → agro → parcelas/usuarios → BFF de composición), con
criterios de entrada/salida y riesgos, está en [`microservicios.md`](./microservicios.md).

> Mientras esto no avance, el TP no puede defender los RNF asociados a arquitectura distribuida.

### Frente B — Deploy

⬜ No existe deploy. Las opciones (VPS + Compose, Render + Neon, Fly.io), los faltantes por
aplicación, infraestructura y seguridad, y el procedimiento de migraciones están en
[`deploy.md`](./deploy.md).

### Frente C — Verificación y calidad

- ✅ **Keycloak verificado de punta a punta** con `npm run test:e2e:keycloak
  --workspace @proyectodacs/bff`: discovery → token → JWKS → sync JIT → recurso protegido, más el
  rechazo de tokens locales. En la verificación se encontró y corrigió un defecto del realm: al
  cliente le faltaba el client scope `basic`, así que los access tokens **no traían `sub`** y el BFF
  los rechazaba con 401.
- ⬜ **Tests end-to-end de navegador:** el e2e de Keycloak cubre el circuito HTTP completo, pero no
  hay automatización de la UI (Playwright/Cypress).
- ⬜ **Cerrar o aceptar los 6 advisories de `npm audit`.** Quedan `prisma` / `@prisma/config` /
  `effect` (high), `nodemailer` (high) y `glob` / `minimatch` (moderate). Las sugerencias de npm son
  semver-major y engañosas: propone bajar Prisma a 6.12.0 y subir `nodemailer` a 10.x. No se
  aplicaron.

### Deuda operativa menor

- Si venís de la versión anterior del compose (con RabbitMQ), limpiá el contenedor huérfano:
  `docker compose down --remove-orphans`.
- Después de cada `git pull`, corré `npm install`.

---

## 6. Cómo levantar el proyecto hoy

Modo **híbrido**: `db` (y opcionalmente `keycloak`) en Docker, BFF y frontend con npm en el host.

### Paso a paso

```bash
npm install
docker compose up -d db
npm run db:deploy --workspace @proyectodacs/bff
npm run db:seed --workspace @proyectodacs/bff
```

Si querés autenticación federada, agregá Keycloak al primer comando:

```bash
docker compose up -d db keycloak
```

Luego, en **dos terminales** desde la raíz:

```bash
# Terminal 1 — frontend
npm run dev                                   # http://localhost:5173

# Terminal 2 — BFF
npm run dev --workspace @proyectodacs/bff     # http://localhost:8080
```

> `npm run dev` en la raíz **solo arranca el frontend**. El BFF requiere el segundo comando.

### Puertos de infraestructura

| Servicio | Puerto de host | Configuración |
| -------- | -------------- | ------------- |
| `db` | `${DB_PORT:-5432}` | Por defecto 5432; en la máquina de referencia se usa **5433** porque un PostgreSQL local ocupa el 5432 |
| `keycloak` | `${KEYCLOAK_PORT:-8081}` | Contenedor en 8080; health endpoint habilitado |

### Variables de entorno

**Frontend — `apps/frontend/.env.local`**

| Variable | Descripción | Valor para desarrollo |
| -------- | ----------- | --------------------- |
| `VITE_APP_NAME` | Nombre de la app expuesto al cliente | `dacs-showcase` |
| `VITE_API_URL` | URL base del BFF, **sin `/api`** | `http://localhost:8080` |
| `VITE_KEYCLOAK_URL` | URL del IdP (opcional) | `http://localhost:8081` |
| `VITE_KEYCLOAK_REALM` | Realm (opcional) | `dacs` |
| `VITE_KEYCLOAK_CLIENT_ID` | Client ID público SPA (opcional) | `dacs-frontend` |

**BFF — `apps/bff/.env`**

| Variable | Descripción | Valor para desarrollo |
| -------- | ----------- | --------------------- |
| `PORT` | Puerto HTTP | `8080` |
| `HOST` | Interfaz de escucha | `0.0.0.0` |
| `DATABASE_URL` | Conexión a PostgreSQL | `postgres://dacs:dacs@localhost:5432/dacs` (o `:5433` según `DB_PORT`) |
| `JWT_SECRET` | Secreto para firmar tokens locales | valor propio, no versionado |
| `CORS_ORIGIN` | Orígenes permitidos, separados por coma | por defecto `localhost:5173` y `:3000` |
| `NODE_ENV` | Entorno | `development` |
| `KEYCLOAK_URL` | URL pública del IdP (opcional) | `http://localhost:8081` |
| `KEYCLOAK_INTERNAL_URL` | URL interna para JWKS dentro de Compose (opcional) | `http://keycloak:8080` |
| `KEYCLOAK_REALM` | Realm (opcional) | `dacs` |
| `KEYCLOAK_CLIENT_ID` | Client ID esperado en `azp` (opcional) | `dacs-frontend` |
| `AUTH_ALLOW_LOCAL_JWT` | Habilita JWT local aun con Keycloak activo (opcional) | no definir |
| `TIPO_CAMBIO_BCRA_URL` | Endpoint del BCRA para el tipo de cambio | según `.env.example` |
| `TIPO_CAMBIO_FALLBACK_ARS` | Valor de respaldo si el BCRA no responde | `1628` en el ejemplo |

> En modo híbrido `DATABASE_URL` debe apuntar a **`localhost:<DB_PORT>`**. El hostname `db` solo
> resuelve dentro de la red de Compose.
>
> El BFF **no arranca** sin `DATABASE_URL` y `JWT_SECRET`. El script `dev` usa
> `--env-file-if-exists=.env`: el archivo tiene que estar en `apps/bff/.env`, porque ni `tsx` ni
> Node cargan el `.env` de forma implícita.

### Verificación rápida

| URL | Qué comprueba |
| --- | ------------- |
| `http://localhost:8080/health` | Liveness del BFF |
| `http://localhost:8080/ready` | Readiness (conexión a PostgreSQL) |
| `http://localhost:8080/docs` | Swagger UI |
| `http://localhost:5173` | SPA |
| `http://localhost:8081` | Consola de administración de Keycloak (si está levantado) |

> No ejecutar un `docker compose up` completo mientras se desarrolla en el host: los servicios
> `bff` y `frontend` del compose publican los puertos **8090** y **5173** y colisionan con los
> servidores locales.

### Endpoints del BFF

| Prefijo | Contenido |
| ------- | --------- |
| `/api/auth` | Registro, login y `me` (JWT local) |
| `/api/parcelas` | CRUD, campañas, clima, rotación, recomendación, simulación |
| `/api/mercado` | Cotizaciones y precios |
| `/api/alertas` | Alertas climáticas |
| `/api/reportes` | Informe en PDF |
| `/health`, `/api/health`, `/ready`, `/api/ready` | Liveness y readiness |
| `/docs` | Swagger UI |

---

## 7. Mapa de documentos

| Documento | Contenido |
| --------- | --------- |
| [`../README.md`](../README.md) | Visión del monorepo y puesta en marcha |
| [`../apps/frontend/README.md`](../apps/frontend/README.md) | Detalle del workspace frontend |
| [`definicion-mvp.md`](./definicion-mvp.md) | Definición funcional del MVP: APIs, requisitos e historias de usuario |
| [`deploy.md`](./deploy.md) | Estado y plan de deploy: opciones, faltantes, variables y checklist |
| [`microservicios.md`](./microservicios.md) | Monolito actual, arquitectura objetivo y orden de extracción |
| [`arquitectura.md`](./arquitectura.md) | Componentes, flujo de una request y estructura |
| [`decisiones.md`](./decisiones.md) | Registro D1–D7 y estado de implementación |
| [`../odd/tasks/`](../odd/tasks/) | Fichas de trabajo por rama/tarea |
| `punto-de-partida.md` | *Este documento* — estado y próximo paso |
