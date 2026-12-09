import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildKeycloakIssuer,
  buildKeycloakJwksUrl,
  extractIdentityFromKeycloakClaims,
  getKeycloakConfig,
  resolveRoleFromKeycloakClaims,
  type KeycloakConfig,
} from './keycloak.js';

const sampleConfig: KeycloakConfig = {
  url: 'http://localhost:8081',
  internalUrl: 'http://keycloak:8080',
  realm: 'dacs',
  clientId: 'dacs-frontend',
};

describe('services/keycloak — Configuración e URLs OIDC', () => {
  it('devuelve null cuando KEYCLOAK_URL o KEYCLOAK_REALM no están definidos', () => {
    assert.equal(getKeycloakConfig({}), null);
    assert.equal(getKeycloakConfig({ KEYCLOAK_URL: 'http://localhost:8081' }), null);
    assert.equal(getKeycloakConfig({ KEYCLOAK_REALM: 'dacs' }), null);
  });

  it('normaliza barras finales y usa KEYCLOAK_URL como fallback de internalUrl', () => {
    const cfg = getKeycloakConfig({
      KEYCLOAK_URL: 'http://localhost:8081///',
      KEYCLOAK_REALM: 'dacs',
    });
    assert.deepEqual(cfg, {
      url: 'http://localhost:8081',
      internalUrl: 'http://localhost:8081',
      realm: 'dacs',
      clientId: 'dacs-frontend',
    });
  });

  it('construye issuer público y JWKS interno correctamente', () => {
    assert.equal(buildKeycloakIssuer(sampleConfig), 'http://localhost:8081/realms/dacs');
    assert.equal(
      buildKeycloakJwksUrl(sampleConfig).toString(),
      'http://keycloak:8080/realms/dacs/protocol/openid-connect/certs',
    );
  });
});

describe('services/keycloak — Resolución de roles e identidad', () => {
  it('mapea TECNICO, COOPERATIVA y cae en AGRICULTOR por defecto', () => {
    assert.equal(
      resolveRoleFromKeycloakClaims({ realm_access: { roles: ['offline_access', 'TECNICO'] } }),
      'TECNICO',
    );
    assert.equal(
      resolveRoleFromKeycloakClaims({ realm_access: { roles: ['cooperativa'] } }),
      'COOPERATIVA',
    );
    assert.equal(
      resolveRoleFromKeycloakClaims({ realm_access: { roles: ['default-roles-dacs'] } }),
      'AGRICULTOR',
    );
  });

  it('soporta roles definidos a nivel de cliente en resource_access', () => {
    assert.equal(
      resolveRoleFromKeycloakClaims(
        {
          resource_access: {
            'dacs-frontend': { roles: ['TECNICO'] },
          },
        },
        'dacs-frontend',
      ),
      'TECNICO',
    );
  });

  it('extrae email normalizado y nombre desde claims OIDC', () => {
    const id = extractIdentityFromKeycloakClaims({
      sub: 'kc-1',
      email: '  Productor@DACS.com ',
      given_name: 'Juan',
      family_name: 'Pérez',
    });
    assert.deepEqual(id, { email: 'productor@dacs.com', nombre: 'Juan Pérez' });
  });

  it('lanza error si el token no trae el claim email', () => {
    assert.throws(() => extractIdentityFromKeycloakClaims({ sub: 'kc-empty' }), /email/);
  });
});
