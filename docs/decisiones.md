# Decisiones de arranque — ProyectoDACS

> Estado: aceptadas 2026-10-12 en `feature/esqueleto-bff-compose`. Todas son **reversibles** y pueden mutar si la cátedra impone otra herramienta. Cada cambio debe actualizar este archivo y el `## Log` de `odd/tasks/esqueleto-bff-compose.md`.

## D1 — BFF con Fastify (Node + TS)
- **Decisión:** Fastify para `apps/bff` y futuros microservicios.
- **Por qué:** minimalista y explícito, sin magia de DI. El TP evalúa que entiendas request/response, validación por schema y orquestación BFF → micros. Performance alta y plugins nativos.
- **Alternativa descartada:** NestJS (módulos + DI por reflection). Ordena 7 micros pero esconde lo que el TP quiere enseñar y suma boilerplate para defender.
- **Si muta:** si la cátedra exige Nest, el contrato `VITE_API_URL → BFF` y `GET /health` no cambian. Solo cambia el scaffolding de `apps/bff` (módulos/controllers). Este doc se versiona con el cambio.

## D2 — Prisma + Postgres como capa DB (muta 2026-10-12)
- **Decisión:** Prisma ORM con Postgres (compose sigue en `postgis/postgis:16-3.4` como Postgres compatible). Schema en `apps/bff/prisma/schema.prisma`: `Usuario`, `Parcela {polígono Json + hectáreas}`, `Precio {cultivo, fecha, fuente, valor}`.
- **Por qué:** priorizás DX y velocidad sobre SQL explícito. Migraciones, cliente tipado y studio sin escribir SQL a mano.
- **Alternativa descartada:** `pg` + `node-pg-migrate` con SQL PostGIS explícito (más didáctico para defender geo, pero más boilerplate).
- **Geo:** Prisma Postgres no mapea `geometry` nativo; se guarda GeoJSON en `Json` y el cálculo va en JS (turf) por ahora. PostGIS queda disponible vía `$queryRaw` cuando se necesite `ST_Area`/`ST_Contains` sin cambiar de motor.
- **Si muta:** si la cátedra impone otro ORM o SQL puro, se aísla en `apps/bff/src/db`. El contrato `/api/parcelas` y el compose no cambian.

## D3 — Comunicación por mensajería async (RabbitMQ)
- **Decisión:** REST interno para sync (`BFF → micros` por DNS de Compose) + RabbitMQ para jobs async (precios US-02, alertas US-05).
- **Por qué:** US-02 pide worker 1×/día y US-05 alertas sin bloquear al BFF. Elegido por vos en arranque.
- **Alternativa descartada:** solo REST + Compose DNS (más simple, sin broker, suficiente para US-01 pero sin jobs nativos).
- **Si muta:** si la cátedra pide solo REST, se baja `broker` del compose y el worker pasa a cron interno del BFF. Contrato `/api` no cambia.

## D4 — Granularidad agrupada en 3-4 servicios
- **Decisión:** arrancar con `bff`, `parcelas+usuarios`, `mercado+simulacion`, `agro+alertas`. Dividir a 7 solo si el TP lo exige.
- **Por qué:** 7 micros desde el día uno son 7 package.json vacíos que mantener. Agrupados avanzás US-01 en días.
- **Si muta:** si la cátedra exige las 7 piezas, se splitea por carpetas en `services/` sin cambiar el BFF.

## D5 — Precios US-02: ambas fuentes + worker diario
- **Decisión:** Remarkets (futuros) + scraping Bolsa (pizarra) con worker 1×/día en `mercado`.
- **Por qué:** futuros para simulación creíble + pizarra real del productor. El documento del TP lo valida.
- **Si muta:** si la cátedra define una sola fuente, se desactiva la otra en el worker. Schema `Precio {cultivo, fecha, fuente, valor}` ya lo soporta.

## D6 — Estilos con Tailwind (frontend base, siguiente tarea)
- **Decisión:** Tailwind para layout/shell/tarjetas. No entra en este esqueleto, queda para Paso 1.
- **Por qué:** velocidad para `/parcelas` y `/panel` con mapa.
- **Si muta:** si la cátedra pide CSS Modules, se limita a `apps/frontend` sin tocar BFF/Compose.

---

## Actualización 2026-11-09

Registro del estado de implementación de cada decisión al commit `46786e3`. Las secciones D1–D6
de arriba se conservan como registro histórico: no se reescriben.

> **Aviso:** esta tabla es una **foto del 2026-11-09** y no refleja el estado actual. En particular,
> donde dice "D3 No implementada" ya no aplica: RabbitMQ se retiró del compose. Para el estado
> vigente ver [`## Actualización 2026-12-07`](#actualización-2026-12-07).

| Decisión | Estado | Detalle |
| -------- | ------ | ------- |
| **D1 — BFF con Fastify** | Implementada | `apps/bff` corre Fastify 5.12 con los plugins `@fastify/jwt`, `@fastify/cors`, `@fastify/swagger` y `@fastify/swagger-ui`. Health y readiness en `/health`, `/api/health`, `/ready`, `/api/ready`. |
| **D2 — Prisma + Postgres** | Implementada, con ajustes | Prisma 7.10 sobre PostgreSQL 16 + PostGIS 3.4, con `@prisma/adapter-pg` y `pg`. El schema creció a `Usuario`, `Parcela`, `CampaniaCultivo`, `PronosticoClima`, `Precio`, `Cultivo`, `ReglaRotacion` y `ParametroEconomico`. Cuatro migraciones aplicadas y seed de catálogos agronómicos. El polígono sigue como GeoJSON en `Json` y las áreas se calculan con Turf. |
| **D3 — RabbitMQ para jobs async** | **No implementada** | El servicio `broker` está en `docker-compose.yml` y el contenedor levanta, pero **no hay dependencia de cliente AMQP ni código que publique o consuma mensajes**. `RABBITMQ_URL` figura en `apps/bff/.env.example` y en el compose, y ningún módulo la lee. |
| **D4 — Granularidad en 3–4 servicios** | **No iniciada** | No existen `services/` ni `packages/`. El BFF es un monolito que concentra todo el dominio; el motor de rotación vive en `apps/bff/src/services/rotacion.ts` (≈28 KB). |
| **D5 — Precios US-02 con ambas fuentes** | Pendiente | La rama `feature/KAN-33-mercado-cotizaciones-futuros` **no está mergeada**. Existe el modelo `Precio` en el schema, pero no hay worker, cliente de Remarkets ni scraping. El modelo `Precio` no equivale a funcionalidad entregada. |
| **D6 — Estilos con Tailwind** | Implementada | Tailwind CSS 3.4 en `apps/frontend`, usado en layout, dashboard, parcelas y detalle. |

### Preguntas abiertas (no son decisiones tomadas)

1. **Microservicios:** ¿cuándo se separa el BFF y con qué granularidad? D4 sigue siendo una
   intención, no un plan ejecutado.
2. **US-02:** ¿Remarkets, scraping de la Bolsa o ambos? La decisión original (D5) no se validó
   contra una fuente concreta ni se implementó.
3. **RabbitMQ:** ¿se implementa para jobs async o se retira del compose? Hoy es infraestructura
   declarada sin consumidor.
4. **Deploy de producción:** no hay plataforma, proceso de migraciones ni gestión de secretos
   definidos.
5. **Testing:** ¿se incorpora un runner al frontend y pruebas end-to-end en CI? Hoy el BFF tiene
   solo dos suites (`rotacion.test.ts`, `circuit-breaker.test.ts`) y la SPA no tiene tests.
6. **Entorno:** ¿qué esquema de archivos `.env` se adopta? Los `env.development` y
   `env.production` de la raíz están mal ubicados, incluyen `/api` en `VITE_API_URL` y no están
   cubiertos por `.gitignore`.

---

## Actualización 2026-12-05 — Retiro de RabbitMQ (KAN-24)

- **Decisión:** retirar el servicio `broker` (RabbitMQ 3), el volumen `rabbitdata` y la variable
  `RABBITMQ_URL` de `docker-compose.yml` y `apps/bff/.env.example`. Se cierra la pregunta abierta #3
  y se actualiza el estado de **D3** a **Descartada para el MVP**.
- **Motivos:**
  1. Los trabajos periódicos previstos en D3 ya fueron implementados y verificados *in-process*
     dentro del BFF: el worker de alertas climáticas (US-06, con control de concurrencia, reclamo
     atómico y backoff ante fallas SMTP) y la sincronización de cotizaciones de mercado (US-07).
  2. Mantener un broker AMQP sin productores ni consumidores agregaba consumo innecesario de memoria
     (~250 MB), demora en el arranque del BFF (por `depends_on` con healthcheck) y complejidad extra
     de infraestructura para el despliegue a producción.
- **Cuándo reconsiderarlo:** si en una fase posterior se separa el BFF en múltiples réplicas o
  microservicios independientes que requieran colas distribuidas con entrega garantizada, se puede
  reintroducir un broker AMQP (o equivalente gestionado) detrás de los mismos servicios de dominio sin
  alterar el contrato HTTP `/api`.

---

## D7 — Autenticación federada con Keycloak (OIDC + PKCE + JWKS)

- **Decisión:** incorporar **Keycloak 26** como proveedor de identidad (IdP) OIDC en
  `docker-compose.yml` con importación automática del realm `dacs` (`infra/keycloak/realm-dacs.json`),
  cliente público SPA `dacs-frontend` con flujo Authorization Code + PKCE (`S256`) vía `keycloak-js`
  en el frontend, y validación de tokens RS256 por JWKS (`jose`) con sincronización *Just-In-Time*
  (JIT) hacia la tabla `Usuario` de Prisma en el BFF.
- **Por qué:** requisito de la cátedra para centralizar identidad, SSO y gestión de roles
  (`AGRICULTOR`, `COOPERATIVA`, `TECNICO`). La sincronización JIT en `apps/bff/src/services/keycloak.ts`
  conserva intactas las claves foráneas existentes (`Parcela.userId`, `Alerta.userId`) sin romper
  el esquema de base de datos ni las rutas de dominio.
- **Seguridad:** el autorregistro en el realm `dacs` asigna únicamente el rol por defecto
  `AGRICULTOR`; los roles `TECNICO` y `COOPERATIVA` se asignan desde la consola de administración de
  Keycloak o en el realm seedeado (`tecnico@dacs.com`, `cooperativa@dacs.com`).
- **Compatibilidad:** si `KEYCLOAK_URL` / `KEYCLOAK_REALM` no están definidos en el entorno, el BFF
  y el frontend mantienen el modo JWT local como respaldo para entornos de prueba sin contenedor de
  Keycloak.
- **Validación de tokens:** el BFF exige firma RS256 del JWKS del realm, `iss` del realm y
  `azp = KEYCLOAK_CLIENT_ID`. Con Keycloak activo **no** se aceptan tokens locales firmados con
  `JWT_SECRET` ni se habilitan `/api/auth/register` y `/api/auth/login`, salvo
  `AUTH_ALLOW_LOCAL_JWT=true` (solo para una ventana de migración).
- **Vinculación de cuentas:** la sincronización JIT vincula por el claim `email`. Una cuenta local
  preexistente (con contraseña propia) solo se vincula si el token trae `email_verified: true`; así
  nadie puede autorregistrarse en Keycloak con un email ajeno y heredar sus parcelas.
- **Realm de desarrollo:** `infra/keycloak/realm-dacs.json` (usuarios con contraseña `12345678`,
  `sslRequired: none`, admin `admin/admin` por defecto) es **solo para desarrollo** y no debe
  importarse en producción.

---

## Actualización 2026-12-07

Estado vigente al commit `7d1e57b` (main). A esta altura **todas las historias US-01 a US-11 están
implementadas y mergeadas**, incluidas las de fase 2: US-10 (simulación) y US-11 (informe PDF). No
quedan historias pendientes.

### D3 — cerrada: RabbitMQ retirado

Se confirma el cierre registrado en
[`## Actualización 2026-12-05 — Retiro de RabbitMQ (KAN-24)`](#actualización-2026-12-05--retiro-de-rabbitmq-kan-24).
El servicio `broker`, el volumen `rabbitdata` y la variable `RABBITMQ_URL` **ya no existen** en
`docker-compose.yml`; el único volumen declarado es `pgdata`. Los jobs periódicos de alertas y
cotizaciones corren *in-process* dentro del BFF. La pregunta abierta de RabbitMQ queda eliminada.

### D7 — Keycloak para identidad

La sección [D7](#d7--autenticación-federada-con-keycloak-oidc--pkce--jwks) registra la decisión
completa. Resumen:

- **Decisión:** Keycloak 26 como IdP OIDC, cliente público SPA con Authorization Code + PKCE
  (`keycloak-js`), validación de tokens RS256 por JWKS en el BFF (`jose`) y sincronización JIT del
  usuario en `Usuario`.
- **Por qué:** centralizar identidad, SSO y roles sin romper las claves foráneas existentes
  (`Parcela.userId`, `Alerta.userId`) ni el contrato `/api`.
- **Respaldo:** si `KEYCLOAK_URL` / `KEYCLOAK_REALM` no están definidos, el BFF sigue funcionando
  con **JWT local** (`register`, `login`, `me`). Con Keycloak activo, el JWT local solo se acepta
  con `AUTH_ALLOW_LOCAL_JWT=true`.
- **Variables:** `KEYCLOAK_URL`, `KEYCLOAK_INTERNAL_URL`, `KEYCLOAK_REALM`, `KEYCLOAK_CLIENT_ID`,
  `AUTH_ALLOW_LOCAL_JWT`. El realm de desarrollo está en `infra/keycloak/realm-dacs.json` y se
  importa con `start-dev --import-realm`.
- **Estado:** integrado, mergeado y **verificado end-to-end** con
  `npm run test:e2e:keycloak --workspace @proyectodacs/bff` (6 pasos: discovery, token, JWKS + sync
  JIT, recurso protegido, rechazo de JWT local y bloqueo del login local). La verificación encontró
  que el cliente del realm no incluía el client scope `basic`, por lo que los access tokens salían
  sin `sub`; corregido en `infra/keycloak/realm-dacs.json`.

### Testing del frontend: Vitest

Se adoptó **Vitest 5** + Testing Library + jsdom en `apps/frontend`. Hoy hay **24 tests en 5
archivos** (`npm run test` en el workspace), y el job `frontend` de la CI los ejecuta. El BFF
mantiene el runner nativo de Node: **151 tests en 34 suites**. No hay tests end-to-end.

### Seguridad de dependencias

`npm audit` bajó de **21 vulnerabilidades** (1 crítica: inyección de comandos en `cross-spawn` en
Windows) a **6**, después de `npm audit fix`:

| Paquete | Severidad |
| ------- | --------- |
| `prisma` / `@prisma/config` / `effect` | high |
| `nodemailer` | high |
| `glob` / `minimatch` | moderate |

Las correcciones sugeridas por npm son **semver-major y engañosas**: propone bajar Prisma a 6.12.0
(un downgrade de major) y subir `nodemailer` a 10.x. **No se aplicaron**; quedan como deuda
consciente del MVP.
