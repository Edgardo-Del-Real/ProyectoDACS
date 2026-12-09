# Microservicio agro (paso 3 del plan de extracción)

**Objective:** extract `agro` (clima, rotación, recomendación, alertas + mailer) from the BFF into `services/agro`, following the `services/mercado` pattern, without changing the public `/api` contract.
**Branch:** `feature/microservicio-agro` (from `main` @ `a75dda8`) · **Delivery:** ask-on-risk · **Runner:** `node --import tsx --test` (BFF and service), Vitest (frontend, untouched)

## Specs

- **S1** — Contract tests first: freeze how `GET /api/parcelas/:id/clima`, `GET /api/parcelas/catalogo-rotacion`, `GET /api/parcelas/:id/rotacion`, `POST /api/parcelas/:id/recomendacion` and `/api/alertas` (`GET /`, `POST /verificar`, `PATCH /:id/leida`, `POST /test-email`, `POST /:id/reenviar-email`) respond today.
- **S2** — `services/agro`: own Fastify app with clima (Open-Meteo), rotación, recomendación, alertas and the mailer; `/health`, `/ready`, OpenAPI; no published port outside Docker. Owner of `PronosticoClima`, `Alerta`, `Cultivo` and `ReglaRotacion`. The alertas worker runs in this service, not in the BFF.
- **S3** — The BFF keeps validating the token and parcela ownership, and passes agro the data it needs (parcela, campañas). Informe PDF and simulación ask agro over internal HTTP for rotación and cultivos. For the frontend, `/api/*` stays exactly the same.
- **S4** — Decision (user, option A): the alertas worker reads `Parcela` and `Usuario` **read-only** directly from the database; documented as temporary coupling until step 4 (`parcelas + usuarios`).
- **S5** — Compose service without published port, CI job, docs. Migrations stay owned by the BFF.
- Assumption (same as mercado, approved in `docs/microservicios.md` §9.3): internal auth = the BFF validates; agro trusts the internal Docker network.

## Tasks

| ID | Specs | Route | Status | Evidence |
| -- | ----- | ----- | ------ | -------- |
| T1 | S1 | inline | done | 28 snapshot cases, BFF suite 157/157 |
| T2 | S2, S4 | delegated (context backstop) | done | see L4 |
| T3 | S3 | delegated (context backstop) | done | see L4 |
| T4 | S5 | inline | done | compose/CI/docs commit |

- **T1** — Contract tests (snapshot) for every agro route against the current BFF.
- **T2** — `services/agro`: move openmeteo, rotacion, recomendacion, alertas, mailer and their tests; Prisma subset client (owned tables + read-only `Parcela`, `Usuario`, `CampaniaCultivo`, `AsociacionProductor` if needed); internal endpoints; worker.
- **T3** — BFF: `clients/agro.ts`; agro routes become proxies with ownership checks; informe PDF and simulación use the client; worker removed from BFF `index.ts`.
- **T4** — Compose, CI, README / `arquitectura.md` / `microservicios.md`.

Route evidence: one understood change done sequentially by the parent; T2+T3 likely one commit (files move). No Writer trigger.
Risk: item 4 (background worker), item 1 (table ownership change, no data change).

## Log

- **L1** (2026-12-09, user, verbatim) — "Mergea nomas y segui, dale que es tarde" → after merging #35, continue with step 3 (`agro`).
- **L2** (2026-12-09, user, verbatim) — "vamos con la A" — approving the proposed design: contract tests first; `services/agro` owning `PronosticoClima`, `Alerta`, `Cultivo`, `ReglaRotacion`; BFF validates and passes data; PDF and simulación use HTTP; compose/CI/docs; option A = worker reads `Parcela`/`Usuario` read-only, temporary until step 4.
- **L3** — Coupling map: `parcela` used by agro (`openmeteo.ts:123`, `alertas.ts:585`, `routes/recomendacion.ts:79`, `routes/alertas.ts:106`) and by BFF; `campaniaCultivo` written by `parcelas.ts`, read by `rotacion.ts:773`, `routes/recomendacion.ts:90`, `simulacion.ts:47`; `cultivo` read by `simulacion.ts:43`; `informe-pdf.ts:5` imports `obtenerPlanRotacion`; `Alerta` accessed through a cast delegate (`alertas.ts:350`); worker started at `index.ts:109`.
- **L4** (2026-12-09) — T2+T3 by one bounded writer (context backstop). Parent spot check: snapshots unchanged, BFF 109/109, agro 68/68, lint/typecheck clean, no BFF reads of owned tables. Independent verifier (high risk: item 4 worker, item 1 ownership): S2/S3/S4 pass, no blockers. Design: agro calls mercado itself for recomendación prices (new agro → mercado dependency); BFF reads `CampaniaCultivo` and sends it; worker starts in `services/agro/src/index.ts`, stops on close.
- **L5** — Advisory: with agro down, PDF/informe answer the generic 500 (reportes routes catch everything), while agro routes and simulación answer 502. Same pattern as mercado; left as is. T4 leftovers: move SMTP_*/ALERTA_* from `apps/bff/.env.example`; BFF `utils/circuit-breaker.ts` now unused.
- **L6** (2026-12-09) — T4: compose `agro` service (no published port, healthcheck, waits for mercado; BFF waits for agro, gets `AGRO_SERVICE_URL`), CI job `agro`, `.env.example` per service (SMTP_*/ALERTA_* moved to agro, TIPO_CAMBIO_* to mercado), unused BFF circuit breaker removed, README / `arquitectura.md` / `microservicios.md` updated. `docker compose config` OK.
- **L7** — Incident: `main` CI has been red since merging #35 (parent merged without waiting for CI). Cause: the BFF job never generated the services' Prisma clients (gitignored), so the contract tests that boot the services failed. Fix in this branch: CI step `prisma:generate` for mercado and agro before BFF tests; reproduced locally by deleting the generated clients (contract tests skipped) and regenerating (102/102).
- **Next:** push + PR + merge are user decisions; that merge also turns `main` green again. `docker compose up` not run end-to-end.
