# Microservicios — estado y plan de extracción

> **Actualización 2026-12-09:** los pasos 1 a 5 están hechos. Existen `packages/contratos`,
> `services/mercado`, `services/agro` y `services/parcelas`. El BFF opera como capa pura de
> composición, validación de tokens y roles (sin conexión directa a PostgreSQL en runtime; `/ready`
> consulta el estado de los 3 microservicios internos por HTTP). La §1
> describe el punto de partida (2026-12-08) y se conserva como referencia.
>
> Documento de trabajo. Verificado el 2026-12-08 sobre `main`. Este documento
> describe el monolito actual, la arquitectura objetivo y un orden de extracción con criterios de
> entrada y salida, para que el equipo pueda ejecutarlo sin redescubrir el estado.

## 1. Estado actual: un monolito

El BFF concentra **todas** las rutas y **toda** la lógica de dominio. Hay una sola base PostgreSQL y
un solo schema de Prisma.

```
Navegador (SPA React)
   |  VITE_API_URL (sin /api) --> cada llamada usa /api/...
   v
+---------------------------- apps/bff (Fastify 5.12, monolito) ----------------------------+
| plugins/   auth (JWT local | Keycloak JWKS) - swagger - cors                              |
| routes/    auth      parcelas   clima      rotacion    recomendacion                      |
|            mercado   simulacion alertas    reportes    health                             |
| services/  rotacion (~28 KB)   recomendacion   simulacion   mercado   bolsaCereales       |
|            alertas/ (worker)   reportes/       openmeteo    keycloak   tipoCambio          |
|            acceso-parcela      mercadoCatalogo mercadoMetricas                            |
+--------------+-------------------------------------------+--------------------------------+
               | Prisma 7 (@prisma/adapter-pg)             | HTTPS
               v                                           v
   PostgreSQL 16 + PostGIS 3.4                  Open-Meteo - BCRA - Bolsa - SMTP - Keycloak JWKS
   (una instancia, un schema, 7 migraciones)
```

- **Un solo proceso** atiende todas las rutas; los jobs de alertas y cotizaciones corren *in-process*.
- **Una sola base**: no hay segregación por servicio, ni schema por dominio.
- **Sin contratos compartidos**: el frontend tiene sus propios tipos y el BFF los suyos; no existe
  `packages/contratos`.
- **Auth centralizada**: `apps/bff/src/plugins/auth.ts` valida JWT local o tokens Keycloak por JWKS
  (`src/services/keycloak.ts`).
- **Tests**: 151 en el BFF (34 suites) y 29 en el frontend. **No hay contract tests entre servicios**
  porque no hay servicios.

## 2. Qué dice D4

[`decisiones.md`](./decisiones.md) **D4** decide agrupar en **3–4 servicios lógicos**:

| Servicio | Dominio |
| -------- | ------- |
| `bff` | Composición, auth, contrato público `/api` |
| `parcelas + usuarios` | Datos núcleo: usuarios, parcelas, campañas |
| `mercado + simulacion` | Cotizaciones, precios, rentabilidad |
| `agro + alertas` | Clima, rotación, recomendación, alertas |

Dividir en las **7 piezas** del documento solo si la cátedra lo exige. D4 sigue **no iniciada**.

## 3. Arquitectura objetivo

```
Navegador
   |  contrato unico: VITE_API_URL + /api/... (sin cambios)
   v
+---------------- BFF (composicion + auth) ----------------+
|  valida el token - agrega respuestas - aplica CORS       |
+-------+------------------+------------------+------------+
        | REST interno     | REST interno     | REST interno
        v                  v                  v
+---------------+  +------------------+  +------------------+
| parcelas +    |  | mercado +        |  | agro + alertas   |
| usuarios      |  | simulacion       |  |                  |
| schema propio |  | schema propio    |  | schema propio    |
+-------+-------+  +--------+---------+  +--------+---------+
        v                   v                     v
   PostgreSQL          PostgreSQL            PostgreSQL
```

Cada servicio expone su `/health` (RNF-16) y su OpenAPI (RNF-12). **Solo el BFF tiene URL pública**
(RNF-04); los demás viven en la red interna.

## 4. RNF que habilita cada paso

| Paso | RNF-04 (solo gateway expuesto) | RNF-11 (sin estado, deploy independiente) | RNF-12 (schema y contrato propios) | RNF-16 (`/health`) |
| ---- | ------------------------------ | ----------------------------------------- | ---------------------------------- | ------------------ |
| `packages/contratos` | — | — | Parcial: contrato tipado | — |
| Servicio `mercado` | Parcial: deja de estar en el BFF | ✅ | Parcial: schema propio | ✅ |
| Servicio `agro` | Parcial | ✅ | Parcial | ✅ |
| Servicio `parcelas + usuarios` | ✅ | ✅ | ✅ | ✅ |
| BFF como composición | ✅ completo | ✅ | ✅ | ✅ |

> "Parcial" significa que el requisito queda mejor respaldado pero no se puede defender hasta que
> **todos** los servicios estén fuera del proceso del BFF y sin exposición pública.

## 5. Orden de extracción propuesto

El orden prioriza bajo acoplamiento y capacidad de revertir. **Es una propuesta, no una decisión.**

### Paso 1 — `packages/contratos`

- **Alcance:** tipos de request/response y un cliente HTTP interno compartido. Sin lógica de dominio.
- **Entrada:** D4 aceptada y este plan revisado por el equipo.
- **Salida:** el BFF y el primer servicio consumen el mismo paquete; los tipos no se duplican.
- **Riesgo:** bajo. Es la base para no repetir contratos a mano.
- **Estado: hecho.** Solo tipos (`.d.ts`) de mercado, simulación y tipo de cambio; el cliente HTTP
  interno vive en `apps/bff/src/clients/mercado.ts` porque por ahora tiene un solo consumidor.

### Paso 2 — `mercado`

- **Alcance:** `routes/mercado.ts`, `services/mercado.ts`, `bolsaCereales.ts`, `mercadoCatalogo.ts`,
  `mercadoMetricas.ts` y su worker de sincronización.
- **Por qué primero:** es el dominio menos acoplado, ya aislado en servicios y con tests propios.
- **Entrada:** contrato `/api/mercado` congelado con tests.
- **Salida:** servicio con `/health`, OpenAPI y tests verdes; el BFF lo llama por REST interno.
- **Riesgo:** medio por el worker y el acceso a la fuente externa.
- **Estado: hecho.** `services/mercado` incluye además `simulacion` y `tipoCambio` (comparten las
  tablas de precios). Detalles:
  - Es el único dueño de `Precio` y `ParametroEconomico`; tiene su propio cliente de Prisma con un
    schema parcial y **sin migraciones** (siguen en el BFF hasta mover las tablas a su schema, con
    backup).
  - Endpoints internos: `/mercado/*`, `/simulacion/*`, `/precios/*`, `/parametros-economicos/*`,
    más `/health`, `/ready` y OpenAPI en `/docs`. Escucha en 8082 y **no publica puerto** en el
    compose.
  - El BFF valida el token y la propiedad de la parcela, y le pasa superficie, rindes y catálogo.
    Recomendación e informe PDF ya no leen `Precio`: piden los datos al servicio.
  - `/api/mercado` y `/api/parcelas/:id/simulacion` no cambiaron: lo fijan los contract tests de
    `apps/bff/src/contract/`. Si el servicio no responde, el BFF contesta 502.

### Paso 3 — `agro` (clima + alertas + rotación)

- **Alcance:** `openmeteo`, `rotacion` (~28 KB), `recomendacion`, `alertas/` y sus rutas.
- **Por qué después:** comparte APIs externas y scheduling; moverlo antes duplica la resiliencia.
- **Entrada:** el servicio de mercado ya demostró el patrón (contrato, health, auth).
- **Salida:** clima, rotación y alertas fuera del BFF; el worker de alertas corre en su servicio.
- **Riesgo:** alto por volumen de lógica y por el worker con email.
- **Estado: hecho** (rama `feature/microservicio-agro`). Detalles:
  - `services/agro` (puerto 8083, sin puerto publicado) es dueño de `PronosticoClima`, `Alerta`,
    `Cultivo` y `ReglaRotacion`. Schema de Prisma parcial y **sin migraciones**.
  - El worker de alertas arranca en `services/agro/src/index.ts` y se detiene al cerrar el servicio.
    En el paso 3 leía `Parcela` y `Usuario` en modo solo lectura; desde el paso 4 se los pide al
    servicio parcelas por HTTP.
  - El BFF valida token y propiedad de la parcela (dueño o técnico asociado en clima y rotación;
    solo dueño en recomendación y alertas), lee las campañas y se las pasa a agro. El informe PDF y
    la simulación le piden a agro el plan de rotación y el catálogo de cultivos.
  - Agro le pide los precios a mercado (`MERCADO_SERVICE_URL`): primera dependencia entre servicios.
  - Contract tests en `apps/bff/src/contract/agro.contract.test.ts` (28 casos, incluidos los emails
    enviados). Si agro no responde, sus rutas y la simulación responden 502 y el informe PDF 500.

### Paso 4 — `parcelas + usuarios`

- **Alcance:** `parcelas`, `auth`, `acceso-parcela`, `keycloak` y los modelos núcleo.
- **Por qué al final:** es el dato central y el de mayor riesgo; tocarlo antes propaga errores a todo.
- **Entrada:** los pasos 2 y 3 estables y con contract tests.
- **Salida:** CRUD y auth en un servicio con su schema; el BFF deja de acceder a esas tablas.
- **Riesgo:** muy alto por claves foráneas, autorización por propietario y migración de datos.
- **Estado: hecho** (rama `feature/microservicio-parcelas`), **sin mover tablas de schema**: eso es
  migración de datos y queda como paso aparte, con backup. Detalles:
  - `services/parcelas` (puerto 8084, sin puerto publicado) es dueño de `Usuario`, `Parcela`,
    `CampaniaCultivo` y `AsociacionProductor`: CRUD de parcelas y campañas, chequeo de acceso (dueño
    o técnico asociado), vínculos productor–técnico, alta de usuarios, verificación de contraseña
    con bcrypt y la parte de base de datos de la sincronización con Keycloak.
  - **Decisión (opción A):** el BFF sigue validando los tokens (JWT local y Keycloak por JWKS) y
    firmando el JWT local; `JWT_SECRET` no existe en ningún servicio y el hash de la contraseña no
    sale de parcelas.
  - Los chequeos de propiedad corren en el servicio con el id/rol que manda el BFF (siempre 404 para
    no revelar parcelas ajenas). Los endpoints `/internos/*` no filtran por usuario: los usa solo agro.
  - **Confianza en la red interna:** el servicio no tiene autenticación propia y acepta el id/rol
    (incluido el `rol` de la sincronización con Keycloak) que le pasa el BFF. Exponerlo fuera de la
    red del compose rompería el modelo de seguridad.
  - El BFF ya no lee tablas de dominio. Contract tests: `apps/bff/src/contract/parcelas-auth.contract.test.ts`
    (138 casos). Si parcelas no responde, el BFF contesta 502.

### Paso 5 — BFF como composición

- **Alcance:** el BFF deja de tener lógica de dominio y conexión directa a PostgreSQL; solo compone, autentica y aplica CORS.
- **Salida:** RNF-04, RNF-11 y RNF-12 defendibles; `/api` sigue igual para el frontend.
- **Riesgo:** medio; el riesgo real estuvo en los pasos anteriores.
- **Estado: hecho.** `apps/bff/src/routes/health.ts` dejó de consultar Prisma (`SELECT 1`) y ahora
  verifica `/ready` de `parcelas`, `mercado` y `agro` por HTTP en paralelo (respondiendo `200`
  cuando los tres están `up` o `503` con detalle por servicio si alguno está degradado). En
  `docker-compose.yml`, el contenedor `bff` ya no recibe `DATABASE_URL` ni depende de `db`
  directamente. `apps/bff/prisma/` y `src/db.ts` se conservan temporalmente solo para correr
  migraciones y `db:seed` hasta separar los schemas por servicio.

## 6. Qué no puede cambiar

1. **El contrato `/api`**: el frontend solo conoce `VITE_API_URL` y llama `/api/...`. Ninguna ruta,
   verbo ni forma de respuesta puede cambiar sin actualizar la SPA en el mismo cambio.
2. **El frontend**: no debería requerir modificaciones para la extracción. Si un paso obliga a
   tocarlo, el diseño del servicio está mal.
3. **Las migraciones existentes**: no se reescriben; se agregan nuevas si hace falta mover datos.
4. **Los tests actuales**: los 151 del BFF y los 29 del frontend deben seguir pasando en cada paso.

## 7. Estrategia de pruebas por paso

- **Antes de mover:** escribir **contract tests** contra las rutas actuales del BFF para congelar el contrato.
- **Durante:** mover los tests unitarios junto con el código; no borrarlos.
- **Después:** el servicio nuevo expone `/health` y OpenAPI; un smoke test levanta todo con Compose
  (RNF-13) y verifica el circuito `frontend → BFF → servicio`.
- **Auth:** cada servicio valida el token igual que el BFF (JWKS) o confía en el BFF dentro de la red
  interna. La decisión está abierta (§9) y condiciona los tests.
- **Regresión:** la suite del frontend no se toca; si falla, el contrato se rompió.

## 8. Esfuerzo estimado (rangos, no compromiso)

| Paso | Días-persona |
| ---- | ------------ |
| `packages/contratos` | 1–2 |
| `mercado` | 3–5 |
| `agro` | 5–8 |
| `parcelas + usuarios` | 6–10 |
| BFF como composición | 2–3 |
| **Total** | **17–28** |

El calendario depende de la disponibilidad y de la fecha de entrega. Si el tiempo alcanza solo para
una parte, el corte natural es **pasos 1 y 2**: dejan un servicio real y el patrón probado.

## 9. Decisiones abiertas

1. **Granularidad:** ¿3–4 servicios agrupados (D4) o las 7 piezas del documento?
2. **Base de datos:** ¿una instancia con un schema por servicio o una base por servicio? RNF-12 pide "base o esquema propio"; lo barato es un schema por servicio.
3. **Auth interna:** ~~¿cada servicio valida el JWT por JWKS o solo el BFF valida y los demás confían en la red interna?~~ **Decidido (2026-12-09):** solo valida el BFF; los servicios confían en la red interna de Docker y no reciben el token.
4. **Comunicación:** REST interno síncrono o eventos para los jobs (hoy son *in-process*).
5. **Prisma:** ¿un cliente por servicio o un paquete compartido? Duplicarlo es simple pero acopla versiones. **Aplicado en mercado:** un cliente por servicio, con schema parcial.
6. **Desarrollo local:** más contenedores en Compose; definir si se levantan todos siempre.
7. **Alcance:** ¿se extraen los 4 servicios o se entrega con 1–2 y el resto documentado?

## 10. Primer paso concreto

1. Congelar el contrato de `/api/mercado` con contract tests contra el BFF actual.
2. Crear `packages/contratos` con los tipos de ese contrato.
3. Crear `services/mercado` con su `package.json`, `/health` y OpenAPI.
4. Mover la lógica y los tests; dejar el BFF llamando por REST interno.
5. Verificar que el frontend no cambió y que los 151 + 29 tests siguen verdes.

**Estado:** los cinco puntos están hechos. Los tests de mercado y simulación se movieron con el
código: hoy son 129 en el BFF (incluidos los contract tests), 62 en el servicio y 29 en el frontend.
Después se hicieron el paso 3 (`agro`), el paso 4 (`parcelas + usuarios`) y el paso 5 (BFF puro sin
acceso a PostgreSQL en runtime), ver §5. Solo queda pendiente mover las tablas de cada servicio a
su propio schema de PostgreSQL (con backup).
