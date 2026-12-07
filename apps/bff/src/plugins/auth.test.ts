import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import Fastify from 'fastify';
import { setupAuth } from './auth.js';

const ENV_KEYS = [
  'KEYCLOAK_URL',
  'KEYCLOAK_INTERNAL_URL',
  'KEYCLOAK_REALM',
  'JWT_SECRET',
  'AUTH_ALLOW_LOCAL_JWT',
] as const;
const original = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));

function setEnv(values: Partial<Record<(typeof ENV_KEYS)[number], string>>) {
  for (const key of ENV_KEYS) delete process.env[key];
  Object.assign(process.env, values);
}

async function buildApp() {
  const app = Fastify();
  await setupAuth(app);
  app.get('/protegida', { preHandler: [app.authenticate] }, async (request) => request.user);
  await app.ready();
  return app;
}

// Port 9 (discard) refuses connections, so the JWKS fetch fails fast and offline.
const KEYCLOAK_ENV = {
  KEYCLOAK_URL: 'http://127.0.0.1:9',
  KEYCLOAK_REALM: 'dacs',
  JWT_SECRET: 'dev-only-jwt-secret-change-me',
};

describe('plugins/auth — local JWT fallback', () => {
  afterEach(() => setEnv(original as Record<string, string>));

  it('rejects a locally signed token when Keycloak is enabled', async () => {
    setEnv(KEYCLOAK_ENV);
    const app = await buildApp();
    const forged = app.jwt.sign({ id: 'x', email: 'x@dacs.com', rol: 'TECNICO' });
    const res = await app.inject({
      url: '/protegida',
      headers: { authorization: `Bearer ${forged}` },
    });
    assert.equal(res.statusCode, 401);
    await app.close();
  });

  it('accepts a locally signed token only with AUTH_ALLOW_LOCAL_JWT=true', async () => {
    setEnv({ ...KEYCLOAK_ENV, AUTH_ALLOW_LOCAL_JWT: 'true' });
    const app = await buildApp();
    const token = app.jwt.sign({ id: 'x', email: 'x@dacs.com', rol: 'AGRICULTOR' });
    const res = await app.inject({
      url: '/protegida',
      headers: { authorization: `Bearer ${token}` },
    });
    assert.equal(res.statusCode, 200);
    await app.close();
  });

  it('keeps local JWT mode working when Keycloak is not configured', async () => {
    setEnv({ JWT_SECRET: 'secreto-local-de-prueba' });
    const app = await buildApp();
    const token = app.jwt.sign({ id: 'x', email: 'x@dacs.com', rol: 'AGRICULTOR' });
    const res = await app.inject({
      url: '/protegida',
      headers: { authorization: `Bearer ${token}` },
    });
    assert.equal(res.statusCode, 200);
    await app.close();
  });

  it('returns 401 without a bearer token', async () => {
    setEnv({ JWT_SECRET: 'secreto-local-de-prueba' });
    const app = await buildApp();
    const res = await app.inject({ url: '/protegida' });
    assert.equal(res.statusCode, 401);
    await app.close();
  });
});

describe('routes/auth — local credentials in Keycloak mode', () => {
  afterEach(() => setEnv(original as Record<string, string>));

  async function buildAuthRoutesApp() {
    const { authRoutes } = await import('../routes/auth.js');
    const app = Fastify();
    await setupAuth(app);
    await app.register(authRoutes, { prefix: '/api/auth' });
    await app.ready();
    return app;
  }

  for (const path of ['/api/auth/register', '/api/auth/login']) {
    it(`rejects POST ${path} with 403 when Keycloak is enabled`, async () => {
      setEnv(KEYCLOAK_ENV);
      const app = await buildAuthRoutesApp();
      const res = await app.inject({
        method: 'POST',
        url: path,
        payload: { email: 'victima@dacs.com', password: '12345678' },
      });
      assert.equal(res.statusCode, 403);
      assert.match(res.json().message, /Keycloak/);
      await app.close();
    });
  }
});
