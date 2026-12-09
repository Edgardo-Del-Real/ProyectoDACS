import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair, type JWK } from 'jose';
import {
  buildKeycloakIssuer,
  KeycloakAccountLinkError,
  syncKeycloakUser,
  verifyKeycloakAccessToken,
  type KeycloakConfig,
} from './keycloak.js';

const config: KeycloakConfig = {
  url: 'http://localhost:8081',
  internalUrl: 'http://keycloak:8080',
  realm: 'dacs',
  clientId: 'dacs-frontend',
};

describe('services/keycloak — verifyKeycloakAccessToken', () => {
  let privateKey: CryptoKey;
  let jwks: ReturnType<typeof createLocalJWKSet>;

  before(async () => {
    const pair = await generateKeyPair('RS256');
    privateKey = pair.privateKey;
    const jwk: JWK = { ...(await exportJWK(pair.publicKey)), kid: 'test-kid', alg: 'RS256' };
    jwks = createLocalJWKSet({ keys: [jwk] });
  });

  function sign(claims: Record<string, unknown>, issuer = buildKeycloakIssuer(config)) {
    return new SignJWT(claims)
      .setProtectedHeader({ alg: 'RS256', kid: 'test-kid' })
      .setSubject('kc-sub-1')
      .setIssuer(issuer)
      .setIssuedAt()
      .setExpirationTime('5m')
      .sign(privateKey);
  }

  it('accepts a token issued by the realm for the configured client', async () => {
    const token = await sign({ azp: 'dacs-frontend', email: 'a@dacs.com' });
    const claims = await verifyKeycloakAccessToken(token, config, jwks);
    assert.equal(claims.sub, 'kc-sub-1');
  });

  it('rejects a token issued for another client of the realm (azp mismatch)', async () => {
    const token = await sign({ azp: 'otro-cliente', email: 'a@dacs.com' });
    await assert.rejects(verifyKeycloakAccessToken(token, config, jwks), /azp/);
  });

  it('rejects a token without azp', async () => {
    const token = await sign({ email: 'a@dacs.com' });
    await assert.rejects(verifyKeycloakAccessToken(token, config, jwks), /azp/);
  });

  it('rejects a token from another issuer', async () => {
    const token = await sign({ azp: 'dacs-frontend' }, 'http://evil/realms/dacs');
    await assert.rejects(verifyKeycloakAccessToken(token, config, jwks));
  });

  it('rejects an HS256 token signed with a shared secret', async () => {
    const token = await new SignJWT({ azp: 'dacs-frontend' })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject('kc-sub-1')
      .setIssuer(buildKeycloakIssuer(config))
      .setExpirationTime('5m')
      .sign(new TextEncoder().encode('dev-only-jwt-secret-change-me'));
    await assert.rejects(verifyKeycloakAccessToken(token, config, jwks));
  });
});

describe('services/keycloak — syncKeycloakUser (identity sent to the parcelas service)', () => {
  const sincronizado = { id: 'u1', email: 'victima@dacs.com', nombre: 'Víctima', rol: 'AGRICULTOR' as const };

  it('sends the normalized identity, the resolved role and the verified flag', async () => {
    let enviado: unknown;
    const user = await syncKeycloakUser(
      {
        sub: 'kc-1',
        email: '  Victima@DACS.com ',
        email_verified: true,
        name: 'Víctima',
        realm_access: { roles: ['TECNICO'] },
      },
      config,
      async (identidad) => {
        enviado = identidad;
        return { ...sincronizado, rol: 'TECNICO' };
      },
    );
    assert.deepEqual(enviado, {
      email: 'victima@dacs.com',
      nombre: 'Víctima',
      rol: 'TECNICO',
      emailVerified: true,
    });
    assert.equal(user.rol, 'TECNICO');
  });

  it('treats a missing or false email_verified claim as not verified', async () => {
    const flags: boolean[] = [];
    const registrar = async (identidad: { emailVerified: boolean }) => {
      flags.push(identidad.emailVerified);
      return sincronizado;
    };
    await syncKeycloakUser({ sub: 'kc-1', email: 'victima@dacs.com' }, config, registrar);
    await syncKeycloakUser({ sub: 'kc-1', email: 'victima@dacs.com', email_verified: false }, config, registrar);
    assert.deepEqual(flags, [false, false]);
  });

  it('does not use preferred_username as the email and never calls the service without one', async () => {
    let llamadas = 0;
    await assert.rejects(
      syncKeycloakUser(
        { sub: 'kc-1', preferred_username: 'victima@dacs.com', email_verified: true },
        config,
        async () => {
          llamadas += 1;
          return sincronizado;
        },
      ),
      /email/,
    );
    assert.equal(llamadas, 0);
  });
});

describe('services/keycloak — account linking refusal of the parcelas service', () => {
  const originalFetch = globalThis.fetch;
  const previousUrl = process.env.PARCELAS_SERVICE_URL;

  before(() => {
    process.env.PARCELAS_SERVICE_URL = 'http://parcelas.test:8084';
  });

  after(() => {
    globalThis.fetch = originalFetch;
    if (previousUrl === undefined) delete process.env.PARCELAS_SERVICE_URL;
    else process.env.PARCELAS_SERVICE_URL = previousUrl;
  });

  it('maps the service 403 to KeycloakAccountLinkError with its message', async () => {
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ error: 'Forbidden', message: 'El email no está verificado' }), {
        status: 403,
        headers: { 'content-type': 'application/json' },
      })) as typeof fetch;

    await assert.rejects(
      syncKeycloakUser({ sub: 'atacante', email: 'victima@dacs.com', email_verified: false }, config),
      (err: unknown) => err instanceof KeycloakAccountLinkError && /verificado/.test(err.message),
    );
  });

  it('posts the identity to the service and returns the stored user', async () => {
    let received: { url: string; body: unknown } | undefined;
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      received = { url: String(input), body: JSON.parse(String(init?.body)) };
      return new Response(JSON.stringify({ user: { id: 'victima', email: 'victima@dacs.com', nombre: 'Víctima', rol: 'AGRICULTOR' } }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }) as typeof fetch;

    const user = await syncKeycloakUser(
      { sub: 'kc-victima', email: 'victima@dacs.com', email_verified: true, name: 'Víctima' },
      config,
    );
    assert.equal(received?.url, 'http://parcelas.test:8084/usuarios/sincronizar-keycloak');
    assert.deepEqual(received?.body, {
      email: 'victima@dacs.com',
      nombre: 'Víctima',
      rol: 'AGRICULTOR',
      emailVerified: true,
    });
    assert.equal(user.id, 'victima');
    assert.equal('passwordHash' in user, false);
  });
});
