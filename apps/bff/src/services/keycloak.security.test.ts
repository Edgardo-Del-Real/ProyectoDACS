import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair, type JWK } from 'jose';
import {
  KEYCLOAK_MANAGED_PASSWORD_HASH,
  buildKeycloakIssuer,
  syncKeycloakUser,
  verifyKeycloakAccessToken,
  type KeycloakConfig,
  type SyncedUsuario,
  type UsuarioSyncRepository,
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

function repoWith(existing: SyncedUsuario | null, overrides: Partial<UsuarioSyncRepository> = {}) {
  const calls = { create: 0, update: 0 };
  const repo: UsuarioSyncRepository = {
    findUnique: async () => existing,
    create: async (args) => {
      calls.create += 1;
      return { id: 'nuevo', ...args.data };
    },
    update: async (args) => {
      calls.update += 1;
      return { ...(existing as SyncedUsuario), ...args.data };
    },
    ...overrides,
  };
  return { repo, calls };
}

describe('services/keycloak — account linking safety', () => {
  const localAccount: SyncedUsuario = {
    id: 'victima',
    email: 'victima@dacs.com',
    nombre: 'Víctima',
    rol: 'AGRICULTOR',
    passwordHash: '$2b$10$hashlocal',
  };

  it('refuses to link a pre-existing local account when the email is not verified', async () => {
    const { repo, calls } = repoWith(localAccount);
    await assert.rejects(
      syncKeycloakUser(
        { sub: 'atacante', email: 'victima@dacs.com', email_verified: false },
        config,
        repo,
      ),
      /verificado/,
    );
    assert.deepEqual(calls, { create: 0, update: 0 });
  });

  it('links a pre-existing local account when the email is verified', async () => {
    const { repo } = repoWith(localAccount);
    const user = await syncKeycloakUser(
      { sub: 'kc-victima', email: 'victima@dacs.com', email_verified: true, name: 'Víctima' },
      config,
      repo,
    );
    assert.equal(user.id, 'victima');
    assert.equal('passwordHash' in user, false);
  });

  it('keeps working for a Keycloak-managed row with an unverified email', async () => {
    const { repo } = repoWith({ ...localAccount, passwordHash: KEYCLOAK_MANAGED_PASSWORD_HASH });
    const user = await syncKeycloakUser(
      { sub: 'kc-1', email: 'victima@dacs.com', email_verified: false, name: 'Víctima' },
      config,
      repo,
    );
    assert.equal(user.id, 'victima');
  });

  it('does not use preferred_username as the email', async () => {
    const { repo, calls } = repoWith(localAccount);
    await assert.rejects(
      syncKeycloakUser(
        { sub: 'kc-1', preferred_username: 'victima@dacs.com', email_verified: true },
        config,
        repo,
      ),
      /email/,
    );
    assert.deepEqual(calls, { create: 0, update: 0 });
  });

  it('recovers when a parallel request created the row first (unique violation)', async () => {
    const created = { ...localAccount, passwordHash: KEYCLOAK_MANAGED_PASSWORD_HASH };
    let lookups = 0;
    const { repo } = repoWith(null, {
      findUnique: async () => (lookups++ === 0 ? null : created),
      create: async () => {
        throw Object.assign(new Error('Unique constraint failed'), { code: 'P2002' });
      },
    });
    const user = await syncKeycloakUser(
      { sub: 'kc-1', email: 'victima@dacs.com', email_verified: true, name: 'Víctima' },
      config,
      repo,
    );
    assert.equal(user.id, 'victima');
  });
});
