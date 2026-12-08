# Deploy — estado y plan

> Documento de trabajo. **No hay deploy**: no existe entorno de producción, ni imágenes, ni workflow.
> Verificado el 2026-12-08 sobre `main`: qué falta, con qué opciones y en qué orden, para que cualquier
> integrante ejecute el frente sin redescubrir el estado.

## 1. Estado hoy (verificado)

| Pieza | Estado real |
| ----- | ----------- |
| `Dockerfile` (BFF o frontend) | ⬜ No existe ninguno |
| Workflow y hosting | ⬜ No existe deploy. `.github/workflows/` solo tiene `ci.yml`; no hay hosting ni dominio |
| `docker-compose.yml` | ✅ Existe, pero es **solo de desarrollo** |
| Imagen de producción del BFF | ⬜ No existe. El `build` genera `dist/`, pero nadie lo empaqueta |
| Builds y migraciones | ✅ Frontend a `apps/frontend/dist`; BFF a `dist/`; 7 migraciones con `prisma migrate deploy` y seed |
| Keycloak de producción | ⬜ No existe. El realm versionado es de desarrollo |
| `/health` y `/ready` | ✅ Implementados en el BFF |

`ci.yml` corre en `push` a `main`, en pull requests y manualmente: lint, build, tests y
`prisma validate` sobre Node 24 con `npm ci`. **No publica artefactos ni despliega.**

El compose actual no sirve para producción: `db` usa credenciales fijas `dacs`/`dacs`, publica el
puerto y no tiene backups; `keycloak` corre con `start-dev --import-realm` y `admin`/`admin`; `bff` y
`frontend` usan `image: node:24`, montan el repo y ejecutan `npm install` + modo dev. Ninguno es un
artefacto inmutable.

## 2. Qué significa "deploy" acá

1. Una URL pública con **HTTPS** (TLS 1.2+) sirve la SPA y el BFF (RNF-01). El BFF corre desde una
   imagen construida (`prisma generate` + `tsc`) y arranca con `node dist/index.js`; la SPA se sirve
   como archivos estáticos, no con Vite.
2. PostgreSQL 16 + **PostGIS 3.4** disponible, las **7 migraciones** aplicadas con
   `prisma migrate deploy` y el seed corrido **una vez**.
3. Los secretos viven en variables de entorno, **fuera del repo** (RNF-05), y el entorno se levanta
   de forma reproducible (RNF-13).
4. `/health` y `/ready` responden desde el host público; hay backups y un rollback escrito.

## 3. Opciones (ninguna está decidida)

| Criterio | VPS + Docker Compose | Render + Neon + Keycloak en Render | Fly.io |
| -------- | -------------------- | ---------------------------------- | ------ |
| Fidelidad a RNF-13 | **Alta**: db + keycloak + bff + frontend juntos | Baja: servicios gestionados por separado | Media: contenedores, db como add-on |
| Esfuerzo operativo | Alto: servidor, TLS, proxy, backups | Bajo: deploy desde Git, TLS incluido | Medio |
| Costo aproximado | ~USD 5/mes + dominio | Capa gratuita con límites; sube con uso | Similar a Render |
| PostGIS | ✅ La imagen `postgis/postgis` ya lo trae | ✅ Neon lo soporta | Requiere configuración extra |
| Keycloak | ✅ Contenedor propio | Otro servicio con URL y secretos propios | Contenedor con configuración extra |
| Migraciones | Paso manual o entrypoint | Job de release o comando manual | `release_command` (a crear) |

**Recomendación tentativa, no decisión:** VPS + Compose es la que mejor defiende RNF-13 y menos
cambia el modelo mental del equipo (el compose ya existe); el costo es operar el servidor.

## 4. Lo que falta (checklist)

### Aplicaciones

- ⬜ `Dockerfile` multi-stage del BFF: dependencias, `prisma generate`, `tsc`, imagen final con
  `node dist/index.js`, usuario no root y healthcheck sobre `/ready`.
- ⬜ `Dockerfile` del frontend (o pipeline que publique `apps/frontend/dist` en un estático). Las
  `VITE_*` son de **build**: cambiarlas exige reconstruir.
- ⬜ `.dockerignore` en la raíz (hoy no existe): excluir `node_modules`, `.git` y `.env`.

### Infraestructura

- ⬜ `docker-compose.prod.yml` (**a crear**): sin volúmenes de código, con `restart: unless-stopped`.
- ⬜ Proxy inverso con TLS (Caddy o Traefik) delante de SPA y BFF.
- ⬜ Variables por entorno **no versionadas**, migraciones en el release y seed único.
- ⬜ Backups de PostgreSQL con restauración probada, logs a stdout y retención.

### Seguridad

- ⬜ Realm de Keycloak de producción (§8), sin el JSON de desarrollo.
- ⬜ Secretos reales: `JWT_SECRET`, contraseña de base, SMTP y Keycloak.
- ⬜ `CORS_ORIGIN` con el dominio real, `AUTH_ALLOW_LOCAL_JWT` sin definir y rotación de secretos.

## 5. Camino recomendado (VPS + Compose), paso a paso

> **No está decidido.** Si el equipo elige esta opción, este es el orden. Los archivos marcados
> **"a crear"** no existen todavía.

1. **Servidor:** VPS con Docker y Compose v2, usuario sin privilegios, firewall con solo 80/443. La
   base y Keycloak **no** publican puertos al host.
2. **Imagen del BFF** (`apps/bff/Dockerfile`, a crear): dependencias → build → runtime, con
   `npm ci` y `npm run build --workspace @proyectodacs/bff`.
3. **Frontend** (imagen o servicio, a crear): compilar con
   `npm run build --workspace apps/frontend` y servir `apps/frontend/dist` con nginx o Caddy. Las
   `VITE_*` se pasan como build args.
4. **`docker-compose.prod.yml`** (a crear): `db`, `keycloak`, `bff`, `frontend` y el proxy, sin
   `volumes: .:/app` ni `npm install` al arrancar.
5. **Secretos** en el servidor (`.env.production` fuera del repo, permisos restringidos), base y
   Keycloak arriba, migraciones con el `DATABASE_URL` de producción, seed una vez y luego BFF y
   frontend arriba. Verificar `https://<dominio>/health` y `/ready`.
6. **Automatizar** con un workflow de deploy (a crear) que construya, publique y ejecute el release.
   Hoy no existe ninguno. Documentar rollback y backups antes de invitar usuarios.

Comandos que **sí** existen hoy en el repo:

```bash
npm ci
npm run build --workspace @proyectodacs/bff
npm run build --workspace apps/frontend
npm run db:deploy --workspace @proyectodacs/bff
npm run db:seed --workspace @proyectodacs/bff
npm run start --workspace @proyectodacs/bff
```

Todo lo que diga `docker compose -f docker-compose.prod.yml ...` es **a crear**.

## 6. Variables de entorno

### BFF (runtime)

| Variable | Obligatoria | Nota de producción |
| -------- | ----------- | ------------------ |
| `PORT` / `HOST` | Sí | Puerto interno (8080) y `0.0.0.0` dentro del contenedor |
| `DATABASE_URL` | Sí | PostgreSQL con PostGIS; nunca en el repo |
| `JWT_SECRET` | Sí | Secreto largo y único, distinto del de desarrollo |
| `CORS_ORIGIN` | Sí | Dominio real del frontend |
| `NODE_ENV` | Sí | `production` |
| `KEYCLOAK_URL` | Si hay IdP | URL pública HTTPS del realm |
| `KEYCLOAK_INTERNAL_URL` | Opcional | URL interna para JWKS dentro del compose |
| `KEYCLOAK_REALM` | Si hay IdP | Realm de producción |
| `KEYCLOAK_CLIENT_ID` | Si hay IdP | Client ID de la SPA |
| `AUTH_ALLOW_LOCAL_JWT` | No | **No definir** en producción |
| `TIPO_CAMBIO_BCRA_URL` | No | Endpoint del BCRA |
| `TIPO_CAMBIO_FALLBACK_ARS` | No | Respaldo si el BCRA no responde |
| `SMTP_*` | No | Alertas por email (`SMTP_SERVICE` o `SMTP_HOST`/`PORT`/`USER`/`PASS`/`FROM`) |

### Frontend (build-time)

| Variable | Nota |
| -------- | ---- |
| `VITE_API_URL` | URL base del BFF **sin** `/api`; el cliente agrega `/api/...` |
| `VITE_KEYCLOAK_URL` | URL pública del IdP |
| `VITE_KEYCLOAK_REALM` / `..._CLIENT_ID` | Realm y client ID de la SPA |
| `VITE_APP_NAME` | Nombre visible de la app |

> Las `VITE_*` se **hornean en el bundle**. Cambiar cualquiera obliga a reconstruir la SPA; no
> alcanza con reiniciar el contenedor.

## 7. Migraciones y seed en el release

- El paso de release es `prisma migrate deploy` (script `db:deploy`). **Nunca** `migrate dev` fuera
  de desarrollo: puede generar migraciones y reescribir el historial.
- Hoy **no hay entrypoint** que aplique migraciones al arrancar. Agregarlo al release o ejecutarlo
  como paso explícito antes de levantar la versión nueva.
- El seed carga catálogos agronómicos y debe correr **una vez** por entorno; verificar si es
  idempotente antes de repetirlo. Si una migración falla, restaurar el backup y corregir, sin
  reintentar a ciegas.

## 8. Keycloak de producción (checklist)

- ⬜ Crear un realm propio; **no** importar `infra/keycloak/realm-dacs.json`.
- ⬜ Deshabilitar `Direct Access Grants` (hoy habilitado en desarrollo).
- ⬜ Contraseñas reales; nada de `12345678`.
- ⬜ `sslRequired: external` y HTTPS obligatorio (RNF-01).
- ⬜ `redirectUris` y `post.logout.redirect.uris` con el dominio real, no `localhost:5173`.
- ⬜ Administrador con credenciales fuertes, fuera del repo, y login local apagado de forma
  definitiva.
- ⬜ Client `dacs-frontend` con PKCE y el scope `basic` presente (sin él, el token sale sin `sub` y
  el BFF responde 401).

## 9. Rollback y backups

- **Imágenes y rollback:** publicar cada versión con tag (por ejemplo, el SHA del commit). Volver a
  la anterior y reiniciar; si la migración es incompatible hacia atrás, restaurar la base (planificarlo
  antes) y versionar el realm de producción sin secretos.
- **Base:** backup antes de cada release, backup diario y una restauración probada. Un backup que
  nunca se restauró no es un backup.
- **Orden de release:** backup → `db:deploy` → levantar la versión nueva → verificar `/ready`.

## 10. Decisiones abiertas

1. **Plataforma:** VPS + Compose, Render + Neon o Fly.io; cada una cambia workflow, secretos y migraciones.
2. **Dominio y TLS:** quién lo registra y con qué proxy si se elige VPS.
3. **Keycloak:** ¿se despliega en producción o el MVP sale solo con JWT local?
4. **Secretos:** variables del proveedor, gestor de secretos o archivo en el servidor.
5. **Automatización y costo:** deploy manual o workflow en GitHub Actions; quién paga el hosting.
6. **Verificación previa:** antes de desplegar, confirmar el circuito de identidad con
   `docker compose up -d db keycloak` y
   `npm run test:e2e:keycloak --workspace @proyectodacs/bff` (6 pasos; no prueba producción).
