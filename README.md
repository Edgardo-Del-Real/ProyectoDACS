# ProyectoDACS — Sistema de Apoyo a Pequeños Agricultores

Trabajo Práctico de **Desarrollo de Aplicaciones Cliente-Servidor (DACS)**.

MVP de una plataforma para pequeños productores agropecuarios argentinos. El productor dibuja su
parcela sobre un mapa, consulta el pronóstico de clima, recibe una recomendación de rotación de
cultivos, sigue las cotizaciones de mercado, simula la rentabilidad del ciclo y descarga un informe
en PDF.

> **Este repositorio es un MONOREPO** con **npm workspaces**. Contiene la SPA (`apps/frontend`), el
> BFF (`apps/bff`), tres servicios internos (`services/mercado`: precios, tipo de cambio y
> simulación; `services/agro`: clima, rotación, recomendación y alertas; `services/parcelas`: parcelas,
> campañas y usuarios) y los tipos compartidos (`packages/contratos`). El BFF valida y firma los
> tokens, chequea roles y compone los reportes; el plan de extracción está en [`docs/microservicios.md`](./docs/microservicios.md).

## Documentación

Toda la documentación del proyecto está en [`docs/`](./docs/):

| Documento | Contenido |
| --------- | --------- |
| [`docs/punto-de-partida.md`](./docs/punto-de-partida.md) | Estado verificado, decisiones tomadas y abiertas, por dónde arrancar |
| [`docs/deploy.md`](./docs/deploy.md) | Estado y plan de deploy: opciones, faltantes, variables y checklist de release |
| [`docs/microservicios.md`](./docs/microservicios.md) | Monolito actual, arquitectura objetivo y orden de extracción |
| [`docs/arquitectura.md`](./docs/arquitectura.md) | Componentes, flujo de una request y estructura del monorepo |
| [`docs/decisiones.md`](./docs/decisiones.md) | Registro histórico D1–D7 y su estado de implementación |
| [`docs/definicion-mvp.md`](./docs/definicion-mvp.md) | Definición funcional del MVP: APIs, requisitos e historias de usuario |

## Estructura

```
apps/
  frontend/        SPA React 19 + Vite 8 + TypeScript + Tailwind
  bff/             Fastify 5 + Prisma 7 (única API del frontend)
services/
  mercado/         servicio interno: precios, tipo de cambio y simulación (solo lo llama el BFF)
  agro/            servicio interno: clima, rotación, recomendación y worker de alertas con email
  parcelas/        servicio interno: parcelas, campañas, acceso por dueño/técnico y usuarios
packages/
  contratos/       tipos compartidos BFF ↔ servicios (solo .d.ts)
docs/              documentación del proyecto
infra/keycloak/    realm de desarrollo importado por Keycloak
odd/tasks/         fichas de trabajo por rama/tarea
.github/workflows/ CI de GitHub Actions
docker-compose.yml PostgreSQL/PostGIS, Keycloak (+ servicios mercado, parcelas, agro, bff y frontend)
package.json       raíz de npm workspaces
```

`services/mercado` es dueño de `Precio` y `ParametroEconomico`; `services/agro`, de `PronosticoClima`,
`Alerta`, `Cultivo` y `ReglaRotacion`; `services/parcelas`, de `Usuario`, `Parcela`, `CampaniaCultivo` y
`AsociacionProductor`. Ningún servicio lee tablas de otro: se piden los datos por HTTP interno. El BFF
ya no lee tablas de dominio. Las migraciones siguen en `apps/bff/prisma/migrations`: los servicios
solo generan su cliente de Prisma.

## Requisitos

- **Node.js 20 o superior**. La CI y el `docker-compose.yml` usan Node 24.
- **npm 11 o superior**, porque el repo usa **npm workspaces**.
- **Docker con Compose v2**, para la base de datos y, opcionalmente, Keycloak.

## Puesta en marcha (modo híbrido)

Modo de trabajo adoptado: **`db` (y opcionalmente `keycloak`) en Docker; BFF y frontend con npm en
el host**. Así se evita reconstruir imágenes en cada cambio de código.

### 1. Instalar dependencias

Desde la raíz:

```bash
npm install
```

> Después de **cada** `git pull` volvé a correr `npm install`. Ya hubo corridas locales rotas por
> dependencias nuevas sin instalar (`nodemailer`, `vitest`, las librerías de Keycloak).

### 2. Configurar variables de entorno

Cada aplicación carga su propio archivo; **no hay un `.env` único en la raíz**.

| Aplicación | Archivo | Variables |
| ---------- | ------- | --------- |
| Frontend | `apps/frontend/.env.local` | `VITE_APP_NAME`<br>`VITE_API_URL`<br>`VITE_KEYCLOAK_URL`, `VITE_KEYCLOAK_REALM`, `VITE_KEYCLOAK_CLIENT_ID` (opcionales) |
| BFF | `apps/bff/.env` | `PORT`, `HOST`, `DATABASE_URL`, `JWT_SECRET`, `CORS_ORIGIN`, `NODE_ENV`<br>`KEYCLOAK_URL`, `KEYCLOAK_INTERNAL_URL`, `KEYCLOAK_REALM`, `KEYCLOAK_CLIENT_ID`, `AUTH_ALLOW_LOCAL_JWT` (opcionales)<br>`MERCADO_SERVICE_URL` (por defecto `http://localhost:8082`), `AGRO_SERVICE_URL` (por defecto `http://localhost:8083`), `PARCELAS_SERVICE_URL` (por defecto `http://localhost:8084`) |
| Servicio mercado | `services/mercado/.env` | `PORT` (8082), `HOST`, `DATABASE_URL`<br>`TIPO_CAMBIO_BCRA_URL`, `TIPO_CAMBIO_FALLBACK_ARS` |
| Servicio parcelas | `services/parcelas/.env` | `PORT` (8084), `HOST`, `DATABASE_URL` (sin `JWT_SECRET`: los tokens solo los maneja el BFF) |
| Servicio agro | `services/agro/.env` | `PORT` (8083), `HOST`, `DATABASE_URL`, `MERCADO_SERVICE_URL`, `PARCELAS_SERVICE_URL`<br>`ALERTA_UMBRAL_HELADA_C`, `ALERTA_UMBRAL_SEQUIA_MM`, `ALERTAS_WORKER_INTERVAL_MS`<br>`SMTP_SERVICE`, `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM` |

Hay un `.env.example` versionado en cada workspace.

Dos reglas que ya causaron problemas:

1. **`VITE_API_URL` no debe terminar en `/api`.** El cliente HTTP arma la URL como
   `${VITE_API_URL}${path}` y cada llamada pasa un path que empieza con `/api/...`. Si la base
   incluye `/api`, las rutas quedan duplicadas.
2. **En modo híbrido, `DATABASE_URL` apunta a `localhost:<DB_PORT>`**, no al hostname `db` de
   Compose. El BFF no arranca sin `DATABASE_URL` y `JWT_SECRET`.

> El script `dev` del BFF usa `tsx watch --env-file-if-exists=.env`: ni `tsx` ni Node cargan el
> `.env` de forma implícita, así que el archivo tiene que estar en `apps/bff/.env`.

### 3. Levantar la infraestructura

```bash
docker compose up -d db
```

- `db`: PostgreSQL 16 con PostGIS 3.4, con usuario `dacs`, contraseña `dacs` y base `dacs`.
- **Puerto del host:** publicado según `${DB_PORT:-5432}`. Por defecto es **5432**; en una máquina
  con un PostgreSQL local ocupando ese puerto se define `DB_PORT=5433` (el `.env` de la raíz o el
  entorno) y `DATABASE_URL` pasa a `localhost:5433`.

Si además querés autenticación federada:

```bash
docker compose up -d db keycloak
```

- `keycloak`: `quay.io/keycloak/keycloak:26.0` con `start-dev --import-realm`, que importa
  `./infra/keycloak` (realm `dacs`) en modo lectura. Publica `${KEYCLOAK_PORT:-8081}` → 8080.
  Usuario administrador tomado de `KEYCLOAK_ADMIN` / `KEYCLOAK_ADMIN_PASSWORD` (por defecto
  `admin` / `admin`). Health endpoint habilitado.

### 4. Aplicar migraciones y catálogos

```bash
npm run db:deploy --workspace @proyectodacs/bff
npm run db:seed --workspace @proyectodacs/bff
```

`db:deploy` aplica las **7 migraciones** existentes (`init`, `auth_and_campanias`,
`add_pronostico_clima`, `add_agronomic_catalogs`, `add_posicion_and_moneda_to_precio`,
`add_alertas_us06`, `add_asociacion_productor_us11`); `db:seed` carga los catálogos agronómicos
(cultivos, reglas de rotación y parámetros económicos). Para desarrollo con cambios de schema existe
`db:migrate`, que corre `prisma migrate dev`.

### 5. Levantar las aplicaciones

En **cinco terminales distintas** desde la raíz:

```bash
# Terminal 1 — frontend
npm run dev                                       # http://localhost:5173

# Terminal 2 — BFF
npm run dev --workspace @proyectodacs/bff         # http://localhost:8080

# Terminal 3 — servicio mercado (generar su cliente de Prisma la primera vez)
npm run prisma:generate --workspace @proyectodacs/mercado
npm run dev --workspace @proyectodacs/mercado     # http://localhost:8082

# Terminal 4 — servicio agro (también genera su cliente la primera vez)
npm run prisma:generate --workspace @proyectodacs/agro
npm run dev --workspace @proyectodacs/agro        # http://localhost:8083

# Terminal 5 — servicio parcelas (también genera su cliente la primera vez)
npm run prisma:generate --workspace @proyectodacs/parcelas
npm run dev --workspace @proyectodacs/parcelas    # http://localhost:8084
```

Sin el servicio mercado, `/api/mercado` y `/api/parcelas/:id/simulacion` responden **502**, la
recomendación se calcula sin precios de mercado y el informe PDF no se puede generar. Sin el servicio
agro, clima, rotación, recomendación, alertas y simulación responden **502** y el informe PDF responde
**500**. Sin el servicio parcelas, todas las rutas que usan parcelas o usuarios (incluidos registro,
login y `/me`) responden **502**. El worker de alertas corre dentro de `services/agro` y, si parcelas no
responde, registra el error y reintenta en el siguiente ciclo.

`npm run dev` en la raíz arranca **solo el frontend**. El BFF no se inicia con ese comando.

### 6. Verificar

```bash
curl http://localhost:8080/health     # liveness
curl http://localhost:8080/ready      # readiness: comprueba la conexión a PostgreSQL
```

La documentación OpenAPI interactiva queda en `http://localhost:8080/docs`.

> No ejecutar un `docker compose up` completo mientras se desarrolla en el host: los servicios
> `bff` y `frontend` del compose publican los puertos **8090** y **5173**, y colisionan con los
> servidores locales.

## Autenticación: con y sin Keycloak

La autenticación federada está **integrada y verificada de punta a punta** contra un Keycloak real
(ver [Verificación end-to-end de Keycloak](#verificación-end-to-end-de-keycloak)).

**Con Keycloak.** El frontend usa OIDC + PKCE (`keycloak-js`, configuración en
`apps/frontend/src/config/keycloak.ts`); el BFF valida los tokens contra el JWKS del realm
(`apps/bff/src/services/keycloak.ts`) y vincula/sincroniza el usuario en la tabla `Usuario`. Las
variables que lee el código son `KEYCLOAK_URL`, `KEYCLOAK_INTERNAL_URL`, `KEYCLOAK_REALM`,
`KEYCLOAK_CLIENT_ID` y `AUTH_ALLOW_LOCAL_JWT`.

**Sin Keycloak.** Si el IdP no está configurado, el BFF sigue funcionando con **JWT local**
(`register`, `login`, `me`). Por eso un integrante sin Keycloak puede correr todo el sistema: alcanza
con no definir las variables `KEYCLOAK_*`.

## Scripts

### Raíz del monorepo

| Comando | Qué hace |
| ------- | -------- |
| `npm run dev` | Levanta **solo el frontend** en modo desarrollo |
| `npm run build` | Build de todos los workspaces que lo definan (`--if-present`) |
| `npm run lint` | Lint de todos los workspaces |
| `npm run test` | Tests de todos los workspaces que los definan (BFF y frontend) |

### BFF (`apps/bff`)

| Comando | Qué hace |
| ------- | -------- |
| `npm run dev` | `tsx watch --env-file-if-exists=.env src/index.ts` |
| `npm run build` | `prisma generate` + `tsc` |
| `npm run start` | Ejecuta `dist/index.js` |
| `npm run test` | Runner nativo de Node (`node --import tsx --test`) sobre `src/**/*.test.ts` |
| `npm run test:watch` | Igual, en modo watch |
| `npm run db:migrate` | `prisma migrate dev` |
| `npm run db:deploy` | `prisma migrate deploy` |
| `npm run db:seed` | Carga los catálogos agronómicos |
| `npm run db:studio` | Prisma Studio |
| `npm run prisma:validate` | Valida el schema de Prisma |

### Frontend (`apps/frontend`)

| Comando | Qué hace |
| ------- | -------- |
| `npm run dev` | Servidor de Vite en `http://localhost:5173` |
| `npm run build` | `tsc -b && vite build` |
| `npm run preview` | Sirve el build local |
| `npm run lint` | ESLint |
| `npm run test` | Vitest en modo `run` |
| `npm run test:watch` | Vitest en modo watch |

Para acotar un comando a un workspace puntual:

```bash
npm run build --workspace @proyectodacs/bff
```

## Tests

| Workspace | Runner | Volumen |
| --------- | ------ | ------- |
| `apps/bff` | Runner nativo de Node (`node --import tsx --test`) | **235 tests** en **18 suites** (incluye los contract tests) |
| `services/mercado` | Runner nativo de Node (`node --import tsx --test`) | **62 tests** en **16 suites** |
| `services/agro` | Runner nativo de Node (`node --import tsx --test`) | **74 tests** en **22 suites** |
| `services/parcelas` | Runner nativo de Node (`node --import tsx --test`) | **25 tests** en **4 suites** |
| `apps/frontend` | **Vitest 5** + Testing Library + jsdom | **29 tests** en **7 archivos** (unitarios + integración) |

La CI (`.github/workflows/ci.yml`) corre los cinco: los jobs `bff`, `mercado`, `agro` y `parcelas` ejecutan lint,
build, tests y `prisma validate` (el job `bff` genera antes los clientes de Prisma de los servicios,
porque los contract tests los levantan en proceso); el job `frontend` ejecuta lint, build y tests. El workflow se dispara en `push` a
`main`, en pull requests y de forma manual. **No hay tests end-to-end de navegador**: la cobertura es
de unitarios e integración.

### Verificación end-to-end de Keycloak

Existe un script que valida el circuito federado completo contra un Keycloak real:

```bash
docker compose up -d db keycloak

# BFF en modo Keycloak (en otra terminal)
KEYCLOAK_URL=http://localhost:8081 \
KEYCLOAK_INTERNAL_URL=http://localhost:8081 \
KEYCLOAK_REALM=dacs \
KEYCLOAK_CLIENT_ID=dacs-frontend \
npm run dev --workspace @proyectodacs/bff

# Verificación
npm run test:e2e:keycloak --workspace @proyectodacs/bff
```

Comprueba seis pasos: discovery del realm, obtención de token, validación JWKS + sync JIT del
usuario, acceso a un recurso respaldado por Postgres, rechazo de un JWT local y deshabilitación del
login local. Ver [`infra/keycloak/README.md`](./infra/keycloak/README.md).

## CI

`.github/workflows/ci.yml` corre sobre Node 24 con `npm ci`. No incluye deploy ni publica artefactos:
solo valida lint, build, tests y el schema de Prisma.

## Estado

### Implementado

- ✅ Monorepo con npm workspaces (`apps/frontend`, `apps/bff`, `services/mercado`, `services/agro`, `services/parcelas`, `packages/contratos`).
- ✅ Microservicios extraídos: `services/mercado`, `services/agro` y `services/parcelas` (pasos 2 a 4 del plan), sin puerto
  publicado fuera de Docker y con el contrato público de `/api` congelado por tests.
- ✅ **Todas las historias de usuario, US-01 a US-11**, incluida la fase 2: simulación de
  rentabilidad (US-10) e informe en PDF (US-11).
- ✅ Alta de parcela dibujada en el mapa, cálculo de superficie y CRUD completo.
- ✅ Autenticación: JWT local y, además, OIDC + PKCE con Keycloak (verificado end-to-end).
- ✅ Catálogo y plan de rotación de cultivos, recomendación agronómica por parcela.
- ✅ Clima por parcela con Open-Meteo y cache en base de datos.
- ✅ Mercado y cotizaciones, alertas climáticas y reportes.
- ✅ Dashboard con datos reales e historial de campañas.
- ✅ Swagger UI, endpoints `health`/`ready` y CORS con whitelist.
- ✅ `docker-compose.yml` con PostgreSQL/PostGIS y Keycloak (RabbitMQ retirado en KAN-24).
- ✅ Tests en todos los workspaces y CI en GitHub Actions con jobs `bff`, `mercado`, `agro`, `parcelas` y `frontend`.

### Deuda pendiente

- ⬜ **Separación en microservicios:** los tres servicios están extraídos; faltan
  mover las tablas de cada servicio a su propio schema (con backup) y dejar el BFF solo como
  composición (paso 5). El estado y el plan de extracción están
  en [`docs/microservicios.md`](./docs/microservicios.md).
- ⬜ **Deploy:** no existe workflow de deploy, entorno de producción ni hosting. Opciones, faltantes
  y checklist de release en [`docs/deploy.md`](./docs/deploy.md).
- ⬜ **Tests end-to-end:** no hay ninguno; solo unitarios e integración.
- ⬜ **Advisories de `npm audit`:** quedan 6 (ver abajo).

### Seguridad de dependencias

`npm audit` pasó de 21 vulnerabilidades (1 crítica: inyección de comandos en `cross-spawn` en
Windows) a **6 restantes** después de `npm audit fix`:

| Paquete | Severidad |
| ------- | --------- |
| `prisma` / `@prisma/config` / `effect` | high |
| `nodemailer` | high |
| `glob` / `minimatch` | moderate |

Las correcciones sugeridas por npm son **semver-major y engañosas**: propone bajar Prisma a 6.12.0
(un downgrade de major) y subir `nodemailer` a 10.x. No se aplicaron.

El detalle del plan y de las decisiones abiertas está en
[`docs/punto-de-partida.md`](./docs/punto-de-partida.md).
