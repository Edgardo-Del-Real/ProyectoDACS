# Puesta a punto — tests de integración, auditoría y documentación

**Rama:** `chore/puesta-a-punto-tests-audit-docs`
**Inicio:** 2026-12-07 · **Base:** `main` @ `7d1e57b`
**Origen:** cierre de US-01…US-11 y merge de los PR #28, #29, #31 y #32.

## Objetivo

Dejar el repositorio coherente después de cuatro PRs mergeados en el mismo día: seguridad de
dependencias, tests de integración del frontend y documentación alineada con el estado real.

## Problema

1. `docs/punto-de-partida.md` documenta `docker compose up -d db broker`, comando que **falla**
   (`no such service: broker`) desde el retiro de RabbitMQ (KAN-24).
2. `npm audit` reporta 21 vulnerabilidades, incluida **1 crítica** (`cross-spawn`, inyección de
   comandos en Windows).
3. Los 24 tests del frontend son unitarios con mocks; no hay ningún test que ejercite rutas,
   contexto de auth y render real de punta a punta.

## Alcance

- Migración pendiente `add_asociacion_productor_us11` aplicada en la base local (aditiva).
- `npm audit fix` y verificación de que no rompe build/tests.
- Tests de integración del frontend (rutas + auth + render con `fetch` mockeado).
- Documentación: README, punto de partida, arquitectura y decisiones.

## Fuera de alcance

- Deploy y verificación end-to-end de Keycloak (rama siguiente).
- Separación en microservicios.
- Tests end-to-end con navegador real (Playwright/Cypress).

## Tareas

- [x] **T0** — Aplicar `20261114160000_add_asociacion_productor_us11` en la base local.
- [x] **T1** — `npm audit fix`: 21 → 6 vulnerabilidades, sin críticas; build y tests en verde.
- [ ] **T2** — Tests de integración del frontend.
- [ ] **T3** — Documentación alineada al estado real.
- [ ] **T4** — Verificación final: `test`, `lint`, `build` (ambos workspaces) + smoke.

## Evidencia

### T0

```
7 migrations found · Database schema is up to date!
```

La migración es **aditiva** (`CREATE TABLE "AsociacionProductor"` + índices + FKs). No modifica
tablas existentes. El código ya la usa en `acceso-parcela.ts:65` y `routes/reportes.ts`, así que
sin ella esas rutas fallan con "table does not exist".

### T1

| Momento | Critical | High | Moderate | Total |
| ------- | -------- | ---- | -------- | ----- |
| Antes   | 1        | 9    | 11       | 21    |
| Después | 0        | 4    | 2        | 6     |

Restantes: `prisma`/`@prisma/config`/`effect` (high), `nodemailer` (high), `glob`/`minimatch`
(moderate). Los "fix" que propone npm son **semver-major engañosos**: bajar Prisma a 6.12.0 o subir
nodemailer a 10.x. No se aplican.

`npm run build`, `npm run test` (BFF 151) y `npm run test` (frontend 24) pasan después del fix.

## Ruta de trabajo

| Tarea | Ruta | Evidencia del trigger |
| ----- | ---- | --------------------- |
| T0–T1 | Inline | comandos acotados sobre la base y el lockfile |
| T2 | Delegada (exploración + writer) | superficie de tests desconocida, varios archivos nuevos |
| T3 | Delegada (writer) | 4 documentos extensos, hechos ya verificados |
| T4 | Inline | verificación acotada |

## Checks

```bash
npm run test --workspace @proyectodacs/bff
npm run test --workspace apps/frontend
npm run lint
npm run build
npm audit
```
