#!/usr/bin/env node
/**
 * Verificación end-to-end de Keycloak contra el BFF.
 *
 * Comprueba el circuito completo:
 *   1. Keycloak responde el discovery del realm.
 *   2. Un usuario del realm obtiene un access token (password grant, solo realm de desarrollo).
 *   3. El BFF valida la firma contra JWKS, hace el sync JIT del usuario y responde /api/auth/me.
 *   4. El BFF acepta el token en un recurso protegido que toca la base (/api/parcelas).
 *   5. En modo Keycloak, el BFF rechaza un JWT local firmado con JWT_SECRET.
 *   6. En modo Keycloak, el login local por contraseña responde 403.
 *
 * Requisitos:
 *   - `docker compose up -d db keycloak`
 *   - BFF corriendo con KEYCLOAK_URL, KEYCLOAK_REALM y KEYCLOAK_CLIENT_ID definidos.
 *   - `JWT_SECRET` disponible en el entorno para el paso 5 (si falta, ese paso se omite).
 *
 * Uso:
 *   npm run test:e2e:keycloak --workspace @proyectodacs/bff
 */

import { createHmac } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const AQUI = dirname(fileURLToPath(import.meta.url));
const RAIZ_REPO = resolve(AQUI, '../../..');
const REALM_FILE = resolve(RAIZ_REPO, 'infra/keycloak/realm-dacs.json');

const KEYCLOAK_URL = (process.env.KEYCLOAK_URL ?? 'http://localhost:8081').replace(/\/+$/, '');
const REALM = process.env.KEYCLOAK_REALM ?? 'dacs';
const CLIENT_ID = process.env.KEYCLOAK_CLIENT_ID ?? 'dacs-frontend';
const API_URL = (process.env.E2E_API_URL ?? 'http://localhost:8080').replace(/\/+$/, '');

let fallos = 0;

function ok(nombre, detalle = '') {
  console.log(`  ✅ ${nombre}${detalle ? ` — ${detalle}` : ''}`);
}

function fallo(nombre, detalle) {
  fallos += 1;
  console.log(`  ❌ ${nombre}${detalle ? ` — ${detalle}` : ''}`);
}

function base64url(buffer) {
  return Buffer.from(buffer).toString('base64url');
}

/** Firma un JWT HS256 igual al que emite el modo local del BFF. */
function firmarJwtLocal(secret, payload) {
  const header = base64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const body = base64url(JSON.stringify(payload));
  const firma = createHmac('sha256', secret).update(`${header}.${body}`).digest('base64url');
  return `${header}.${body}.${firma}`;
}

async function pedirJson(url, opciones = {}) {
  const respuesta = await fetch(url, opciones);
  let cuerpo = null;
  try {
    cuerpo = await respuesta.json();
  } catch {
    // respuestas sin JSON (204, HTML de error)
  }
  return { status: respuesta.status, cuerpo };
}

async function main() {
  console.log(`\nKeycloak e2e · realm=${REALM} · client=${CLIENT_ID}`);
  console.log(`Keycloak: ${KEYCLOAK_URL}`);
  console.log(`API:      ${API_URL}\n`);

  // 1. Discovery
  console.log('1. Discovery del realm');
  const discovery = await pedirJson(`${KEYCLOAK_URL}/realms/${REALM}/.well-known/openid-configuration`);
  if (discovery.status !== 200) {
    fallo('discovery', `HTTP ${discovery.status}. ¿Está Keycloak arriba? (docker compose up -d keycloak)`);
    return finalizar();
  }
  const issuer = discovery.cuerpo.issuer;
  ok('discovery', issuer);

  // 2. Token de un usuario del realm (credenciales leídas del propio realm de desarrollo)
  console.log('2. Token de usuario');
  let credenciales;
  try {
    const realm = JSON.parse(await readFile(REALM_FILE, 'utf8'));
    const usuario = realm.users?.[0];
    credenciales = { username: usuario.username, password: usuario.credentials[0].value };
  } catch (error) {
    fallo('lectura del realm', error.message);
    return finalizar();
  }

  const token = await pedirJson(`${KEYCLOAK_URL}/realms/${REALM}/protocol/openid-connect/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: CLIENT_ID,
      grant_type: 'password',
      username: credenciales.username,
      password: credenciales.password,
      scope: 'openid',
    }),
  });

  if (token.status !== 200) {
    fallo(
      'token',
      `HTTP ${token.status} ${JSON.stringify(token.cuerpo)}. ¿Direct Access Grants habilitado en el realm de desarrollo?`,
    );
    return finalizar();
  }
  const accessToken = token.cuerpo.access_token;
  const claims = JSON.parse(Buffer.from(accessToken.split('.')[1], 'base64url').toString('utf8'));

  if (!claims.sub) {
    fallo('claim sub', 'el token no trae sub (revisar el client scope "basic")');
  } else {
    ok('token', `sub=${claims.sub.slice(0, 8)}… email=${claims.email}`);
  }

  const auth = { Authorization: `Bearer ${accessToken}` };

  // 3. /api/auth/me
  console.log('3. BFF valida el token (JWKS + JIT sync)');
  const me = await pedirJson(`${API_URL}/api/auth/me`, { headers: auth });
  if (me.status === 200 && me.cuerpo?.user?.email === credenciales.username) {
    ok('/api/auth/me', `${me.cuerpo.user.email} · rol=${me.cuerpo.user.rol}`);
  } else {
    fallo('/api/auth/me', `HTTP ${me.status} ${JSON.stringify(me.cuerpo)}. ¿El BFF corre en modo Keycloak?`);
  }

  // 4. Recurso protegido que toca la base
  console.log('4. Recurso protegido respaldado por Postgres');
  const parcelas = await pedirJson(`${API_URL}/api/parcelas`, { headers: auth });
  if (parcelas.status === 200) {
    ok('/api/parcelas', `HTTP 200`);
  } else {
    fallo('/api/parcelas', `HTTP ${parcelas.status} ${JSON.stringify(parcelas.cuerpo)}`);
  }

  // 5. Un JWT local no debe servir cuando Keycloak está activo
  console.log('5. Rechazo de JWT local');
  if (!process.env.JWT_SECRET) {
    console.log('  ⚠️  omitido: JWT_SECRET no está en el entorno');
  } else {
    const ahora = Math.floor(Date.now() / 1000);
    const local = firmarJwtLocal(process.env.JWT_SECRET, {
      id: 'usuario-falso',
      email: 'falso@dacs.local',
      rol: 'AGRICULTOR',
      iat: ahora,
      exp: ahora + 3600,
    });
    const intento = await pedirJson(`${API_URL}/api/auth/me`, {
      headers: { Authorization: `Bearer ${local}` },
    });
    if (intento.status === 401) {
      ok('JWT local rechazado', 'HTTP 401');
    } else {
      fallo('JWT local aceptado', `HTTP ${intento.status}: el modo Keycloak no está bloqueando tokens locales`);
    }
  }

  // 6. El login local no debe existir en modo Keycloak
  console.log('6. Login local deshabilitado');
  const login = await pedirJson(`${API_URL}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'nadie@dacs.local', password: '12345678' }),
  });
  if (login.status === 403) {
    ok('/api/auth/login', 'HTTP 403');
  } else {
    fallo('/api/auth/login', `HTTP ${login.status}. ¿El BFF está en modo JWT local?`);
  }

  finalizar();
}

function finalizar() {
  console.log('');
  if (fallos === 0) {
    console.log('✅ Keycloak e2e: todos los pasos pasaron.\n');
    process.exit(0);
  }
  console.log(`❌ Keycloak e2e: ${fallos} paso(s) fallaron.\n`);
  process.exit(1);
}

main().catch((error) => {
  console.error('\n❌ Error inesperado:', error);
  process.exit(1);
});
