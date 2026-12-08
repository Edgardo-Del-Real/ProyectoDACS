# Deploy y Keycloak e2e

**Rama:** `chore/deploy-y-keycloak-e2e` (basada en `chore/puesta-a-punto-tests-audit-docs`)
**Inicio:** 2026-12-08 · **Base:** `7d1e57b` + PR #33
**Origen:** la integración de Keycloak (PR #32) se mergeó **sin verificación end-to-end**.

## Objetivo

1. Verificar de punta a punta el circuito federado: Keycloak emite el token → el BFF valida la
   firma contra JWKS → resuelve el usuario en Postgres → responde un recurso protegido.
2. Dejar el proyecto listo para deployar.

## Hallazgo principal

La verificación **encontró un defecto real** en la integración mergeada:

- El cliente `dacs-frontend` del realm importado no incluía el client scope **`basic`** entre sus
  `defaultClientScopes`.
- Desde Keycloak 25, el claim `sub` lo aporta ese scope. Sin él, **el access token sale sin `sub`**.
- El BFF exige `sub` (`verifyKeycloakAccessToken`) y respondía **401** a cualquier token válido.

Corrección: agregar `basic` a `defaultClientScopes`. Verificado: `sub` presente y `/api/auth/me`
responde 200.

Segundo ajuste: el realm de desarrollo habilita **Direct Access Grants** para poder obtener un token
sin navegador. Está documentado como exclusivo de desarrollo en `infra/keycloak/README.md`.

## Tareas

- [x] **T1** — Levantar Keycloak, verificar discovery e importación del realm.
- [x] **T2** — Diagnosticar el 401: token sin `sub` por falta del scope `basic`.
- [x] **T3** — Corregir el realm y documentar la causa.
- [x] **T4** — Script `apps/bff/scripts/e2e-keycloak.mjs` + `npm run test:e2e:keycloak`.
- [x] **T5** — Verificación manual completa (6 pasos) y documentación en README/punto de partida.
- [ ] **T6** — **Pendiente.** Deploy: imágenes de producción y workflow. Plan y faltantes en
  [`docs/deploy.md`](../../docs/deploy.md).
- [ ] **T7** — **Pendiente.** Runbook de deploy (variables, secretos, migraciones `migrate deploy`).
  Procedimiento propuesto en [`docs/deploy.md`](../../docs/deploy.md).

## Evidencia

```
Keycloak e2e · realm=dacs · client=dacs-frontend
1. Discovery del realm                 ✅ http://localhost:8081/realms/dacs
2. Token de usuario                    ✅ sub=10260448… email=productor@dacs.com
3. BFF valida el token (JWKS + JIT)    ✅ /api/auth/me · productor@dacs.com · AGRICULTOR
4. Recurso protegido (Postgres)        ✅ /api/parcelas · HTTP 200
5. Rechazo de JWT local                ✅ HTTP 401
6. Login local deshabilitado           ✅ HTTP 403

✅ Keycloak e2e: todos los pasos pasaron.
```

## Pendiente de decisión

La plataforma de deploy (VPS con Docker Compose, Render/Railway + Neon/Supabase, o Fly.io) **queda
diferida al equipo**: cada una cambia el workflow, el manejo de secretos y la ejecución de
migraciones. Las tres opciones, con tradeoffs, están en [`docs/deploy.md`](../../docs/deploy.md).
