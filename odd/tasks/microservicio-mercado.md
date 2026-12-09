# Microservicio mercado (paso 1 y 2 del plan de extracción)

**Objective:** extract `mercado + simulacion` from the BFF monolith into `services/mercado`, with shared types in `packages/contratos`, without changing the public `/api` contract.
**Branch:** `feature/microservicio-mercado` (from `main` @ `9696b84`) · **Delivery:** ask-on-risk · **Runner:** `node --import tsx --test` (BFF and service), Vitest (frontend, untouched)

## Specs

- **S1** — `packages/contratos`: request/response types for mercado and simulacion shared by the BFF and the service; types are not duplicated between them.
- **S2** — `services/mercado`: its own Fastify app with mercado, simulacion, tipo de cambio and the Bolsa de Cereales sync. It exposes `/health` and OpenAPI, and does **not** publish a port outside Docker. It is the only owner of the `Precio` and `ParametroEconomico` tables.
- **S3** — Recomendación and reportes stop reading the `Precio` table; they ask the service over internal HTTP. Existing behavior (including the informe PDF price lookup) is preserved exactly.
- **S4** — The BFF keeps validating the token and checking parcela ownership; it passes the service the data it needs (parcela superficie, rindes históricos, catálogo de cultivos). For the frontend, `/api/mercado` and `/api/simulacion` stay **exactly the same**.
- **S5** — Database: the `Precio` table stays where it is; its owner becomes the service. Moving it to its own schema is a separate later step (with backup). Migrations stay owned by the BFF in this feature.
- **S6** — Before moving any line, tests freeze how `/api/mercado` and `/api/simulacion` respond today, so any change during the extraction is caught.
- Assumption (from `docs/microservicios.md` §9.3, approved by the user): internal auth = the BFF validates; the service trusts the internal Docker network and receives no user token.

## Tasks

| ID | Specs | Route | Status | Evidence |
| -- | ----- | ----- | ------ | -------- |
| T1 | S6 | inline | done | `605849a` |
| T2 | S1 | inline | done | `7a49819` |
| T3 | S2, S5 | inline | done | `8a5e583` (with T4: files moved, a split commit would not build) |
| T4 | S3, S4 | inline | done | `8a5e583` |
| T5 | S2 | inline | done | compose, CI, docs (commit below) |

- **T1** — Contract tests for `GET /api/mercado/{cotizaciones,historico,cultivos}` and `GET|POST /api/parcelas/:id/simulacion[/parametros]` against the current BFF.
- **T2** — `packages/contratos` (types only).
- **T3** — `services/mercado`: move `mercado`, `mercadoCatalogo`, `mercadoMetricas`, `bolsaCereales`, `simulacion`, `tipoCambio`, `circuit-breaker` copy, sync script and their tests; own Prisma client (subset schema, no migrations); `/health`, `/ready`, OpenAPI; internal endpoints.
- **T4** — BFF: HTTP client to the service; mercado and simulacion routes become proxies/composition; recomendación and informe PDF use the client.
- **T5** — Compose service without published port, CI job, docs (`microservicios.md`, `arquitectura.md`, README).

Route evidence: one understood change done sequentially by the parent; no Writer trigger (no parallel independent units, context below backstop).

## Log

- **L1** (2026-12-09, user, verbatim) — "Si mandale" — approving this design:
  1. `packages/contratos`: los tipos compartidos de mercado y simulación.
  2. `services/mercado`: una app Fastify propia con mercado, simulación y el job que sincroniza con la Bolsa. Tiene su `/health` y su documentación OpenAPI, y no expone puerto fuera de Docker. Es el único que toca la tabla de precios.
  3. Recomendación y reportes dejan de leer la tabla y le piden los precios al servicio por HTTP interno.
  4. El BFF sigue validando el token y chequeando que la parcela sea del usuario. Para el frontend, `/api/mercado` y `/api/simulacion` quedan exactamente iguales.
  5. Base de datos: la tabla de precios se queda donde está por ahora, y su dueño pasa a ser el servicio.
  6. Antes de mover una línea, tests que congelan cómo responden hoy `/api/mercado` y `/api/simulacion`.
- **L2** — Coupling found before starting: `routes/simulacion.ts` reads `prisma.precio`, `cultivo`, `parametroEconomico`, `campaniaCultivo`; `routes/recomendacion.ts` imports `obtenerUltimoPrecioCultivo`; `services/reportes/informe-pdf.ts:335` reads `prisma.precio` directly.
- **L3** — Advisory (pre-existing, not fixed here to preserve behavior): `informe-pdf.ts` filters `Precio.cultivo IN ('Soja 1ra', 'Maíz tardío', ...)` but synced rows store normalized names (`Soja`, `Maíz`), so the PDF likely always falls back to reference prices.
- **L4** (2026-12-09) — Verification before closing T3/T4: service 62/62 tests, BFF 129/129 (contract tests included), typecheck and lint clean in both (one unused-import lint error fixed in `clients/mercado.test.ts`). BFF has no `prisma.precio`/`prisma.parametroEconomico` reads left.
- **L5** (2026-12-09) — T5: compose `mercado` service with no published port, healthcheck on `/health`; BFF waits for it healthy (also avoids two concurrent `npm install` on the shared volume) and gets `MERCADO_SERVICE_URL=http://mercado:8082`. CI job `mercado` (lint, build, tests, prisma validate). `docker compose config` OK; service build + `prisma validate` OK locally. Docs: README, `arquitectura.md`, `microservicios.md`.
- **L6** — Behavior note: with the service down, `/api/mercado` and simulación answer 502, recomendación computes without market prices, and the informe PDF fails (same as before when the DB was down). Documented in README.
- **Next:** feature complete. Pending human decisions: push / PR. Full `docker compose up` not run end-to-end in this session.
