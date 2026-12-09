# Microservicio parcelas + usuarios (paso 4 del plan de extracción)

**Objective:** extract `parcelas + usuarios` (user records, parcelas CRUD, campañas, acceso-parcela, asociación productor) from the BFF into `services/parcelas`, following the mercado/agro pattern, without changing the public `/api` contract.
**Branch:** `feature/microservicio-parcelas` (from `main` @ `b5aa2e8`) · **Delivery:** ask-on-risk · **Runner:** `node --import tsx --test` (BFF and services), Vitest (frontend, untouched)

## Specs

- **S1** — Contract tests first: freeze how `/api/parcelas` (CRUD + campañas), `/api/auth` (register, login, me) and `/api/reportes` respond today, before moving any line.
- **S2** — `services/parcelas`: own Fastify app; owner of `Usuario`, `Parcela`, `CampaniaCultivo` and `AsociacionProductor`; parcelas CRUD, campañas, the access check (owner or associated TECNICO), user create/lookup, password verification (bcrypt) and Keycloak just-in-time user sync. `/health`, `/ready`, OpenAPI; no published port outside Docker.
- **S3** — Decision (user, option A): the BFF **keeps validating tokens** (local JWT and Keycloak via JWKS) and **keeps signing** the local JWT. The service only stores users. Security boundary stays in the BFF (consistent with `docs/microservicios.md` §9.3).
- **S4** — Close option A coupling from step 3: the agro worker stops reading `Parcela`/`Usuario` from the DB and asks `services/parcelas` over internal HTTP.
- **S5** — Reportes stays in the BFF as composition (parcelas + agro + mercado). The BFF stops accessing the owned tables directly.
- **S6** — Tables do not move schema in this feature (data migration, separate step with backup). Migrations stay owned by the BFF. Compose (no published port), CI job, docs.

## Tasks

| ID | Specs | Route | Status | Evidence |
| -- | ----- | ----- | ------ | -------- |
| T1 | S1 | delegated (context backstop) | done | 138 cases in `parcelas-auth.contract.test.ts`; contract suite 184/184 x2 |
| T2 | S2, S3, S4, S5 | delegated (context backstop) | done | see L5 |
| T3 | S6 | inline | done | compose, CI, docs |

Risk: item 2 (auth, credentials, ownership checks), item 1 (table ownership change, no data change), item 4 (agro worker now depends on another service).

## Log

- **L1** (2026-12-09, user, verbatim) — "Mergea nomas con commits prolijos y seguimos" → after merging #36 (CI green), continue with step 4.
- **L2** (2026-12-09, user, verbatim) — "Metele con el A" — approving: contract tests first; `services/parcelas` owning `Usuario`, `Parcela`, `CampaniaCultivo`, `AsociacionProductor`; agro worker asks parcelas instead of reading the DB; reportes stays in the BFF as composition; no schema move; option A = BFF keeps validating tokens (local JWT + Keycloak JWKS) and signing the local JWT, the service only stores users (bcrypt check, create, Keycloak JIT sync).
- **L3** (2026-12-09) — T1: 138 snapshot cases (parcelas 59, auth 31 incl. Keycloak-active and `AUTH_ALLOW_LOCAL_JWT`, reportes 48). JWTs verified then normalized to `<jwt>`, bcrypt hashes to `<bcrypt>`, PDFs by headers + drawn text; every write snapshots resulting rows. Not covered: real Keycloak JWKS verification (needs network).
- **L4** — Advisory (pre-existing, not fixed): `PUT /api/parcelas/:id/campanias/:id` with no body at all answers 500 in the monolith.
- **L5** (2026-12-09) — T2 by one bounded writer. Parent spot check: snapshots unchanged, BFF 235/235, parcelas 25/25, no BFF/agro reads of the owned tables. Independent verifier (item 2 security, item 1, item 4): S2-S5 pass, no blockers. Login: BFF calls `POST /usuarios/verificar-credenciales` and signs; Keycloak: BFF verifies, service runs the DB half of the JIT sync; ownership checks run in the service with the BFF-supplied user; agro uses `/internos/parcelas*` (BFF never calls them).
- **L6** — Advisories (by design of option A, document in T3): the parcelas service has no auth of its own and trusts the internal network, the `userId` it receives and the `rol` sent to `/usuarios/sincronizar-keycloak`. If parcelas is down the BFF answers 502.
- **L7** (2026-12-09) — T3: compose `parcelas` service (no published port, healthcheck; agro and BFF wait for it, get `PARCELAS_SERVICE_URL`), CI job `parcelas` and its Prisma client generated in the BFF job, `.env.example` updates (parcelas has no `JWT_SECRET` on purpose), README / `arquitectura.md` / `microservicios.md` including the internal-network trust model (L6). `docker compose config` OK. Tests: BFF 235, agro 74, parcelas 25, mercado 62.
- **Next:** push / PR / merge are user decisions. Still pending in the plan: move each service's tables to its own schema (data migration, with backup) and step 5. `docker compose up` not run end-to-end.
