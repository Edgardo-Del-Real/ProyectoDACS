import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  KEYCLOAK_MANAGED_PASSWORD_HASH,
  buildKeycloakIssuer,
  buildKeycloakJwksUrl,
  extractIdentityFromKeycloakClaims,
  getKeycloakConfig,
  resolveRoleFromKeycloakClaims,
  syncKeycloakUser,
  type SyncedUsuario,
  type KeycloakConfig,
  type UsuarioSyncRepository,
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

describe('services/keycloak — Sincronización JIT de Usuario en Prisma', () => {
  it('crea el usuario local con hash centinela si todavía no existe', async () => {
    let createdPayload: unknown = null;
    const repo: UsuarioSyncRepository = {
      findUnique: async () => null,
      create: async (args) => {
        createdPayload = args.data;
        return { id: 'usr-nuevo-1', ...args.data };
      },
      update: async () => {
        throw new Error('No debería llamar a update');
      },
    };

    const user = await syncKeycloakUser(
      {
        sub: 'kc-sub-1',
        email: 'nuevo@dacs.com',
        name: 'Productor Nuevo',
        realm_access: { roles: ['AGRICULTOR'] },
      },
      sampleConfig,
      repo,
    );

    assert.equal(user.id, 'usr-nuevo-1');
    assert.equal(user.rol, 'AGRICULTOR');
    assert.deepEqual(createdPayload, {
      email: 'nuevo@dacs.com',
      passwordHash: KEYCLOAK_MANAGED_PASSWORD_HASH,
      nombre: 'Productor Nuevo',
      rol: 'AGRICULTOR',
    });
  });

  it('actualiza el rol o nombre del usuario existente si cambió en Keycloak', async () => {
    const existing: SyncedUsuario = {
      id: 'usr-1',
      email: 'tecnico@dacs.com',
      nombre: 'Nombre Viejo',
      rol: 'AGRICULTOR',
      passwordHash: KEYCLOAK_MANAGED_PASSWORD_HASH,
    };
    let updatedData: unknown = null;

    const repo: UsuarioSyncRepository = {
      findUnique: async () => existing,
      create: async () => {
        throw new Error('No debería llamar a create');
      },
      update: async (args) => {
        updatedData = args.data;
        return {
          ...existing,
          nombre: args.data.nombre ?? existing.nombre,
          rol: args.data.rol ?? existing.rol,
        };
      },
    };

    const user = await syncKeycloakUser(
      {
        sub: 'kc-sub-2',
        email: 'tecnico@dacs.com',
        name: 'Ing. María',
        realm_access: { roles: ['TECNICO'] },
      },
      sampleConfig,
      repo,
    );

    assert.equal(user.rol, 'TECNICO');
    assert.equal(user.nombre, 'Ing. María');
    assert.deepEqual(updatedData, { rol: 'TECNICO', nombre: 'Ing. María' });
  });

  it('devuelve el usuario existente sin escribir en DB si rol y nombre ya coinciden', async () => {
    const existing: SyncedUsuario = {
      id: 'usr-2',
      email: 'ok@dacs.com',
      nombre: 'Juan',
      rol: 'AGRICULTOR',
      passwordHash: KEYCLOAK_MANAGED_PASSWORD_HASH,
    };
    const repo: UsuarioSyncRepository = {
      findUnique: async () => existing,
      create: async () => {
        throw new Error('No debería llamar a create');
      },
      update: async () => {
        throw new Error('No debería llamar a update');
      },
    };

    const user = await syncKeycloakUser(
      {
        sub: 'kc-sub-3',
        email: 'ok@dacs.com',
        name: 'Juan',
        realm_access: { roles: ['AGRICULTOR'] },
      },
      sampleConfig,
      repo,
    );

    assert.deepEqual(user, {
      id: existing.id,
      email: existing.email,
      nombre: existing.nombre,
      rol: existing.rol,
    });
  });
});
