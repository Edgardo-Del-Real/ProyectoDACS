import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  KEYCLOAK_MANAGED_PASSWORD_HASH,
  KeycloakAccountLinkError,
  sincronizarUsuarioKeycloak,
  type IdentidadKeycloak,
  type SyncedUsuario,
  type UsuarioSyncRepository,
} from './keycloak-sync.js';

const identidad = (parcial: Partial<IdentidadKeycloak> & { email: string }): IdentidadKeycloak => ({
  nombre: null,
  rol: 'AGRICULTOR',
  emailVerified: true,
  ...parcial,
});

describe('services/keycloak-sync — Sincronización JIT de Usuario', () => {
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

    const user = await sincronizarUsuarioKeycloak(
      identidad({ email: 'nuevo@dacs.com', nombre: 'Productor Nuevo' }),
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

    const user = await sincronizarUsuarioKeycloak(
      identidad({ email: 'tecnico@dacs.com', nombre: 'Ing. María', rol: 'TECNICO' }),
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

    const user = await sincronizarUsuarioKeycloak(identidad({ email: 'ok@dacs.com', nombre: 'Juan' }), repo);

    assert.deepEqual(user, {
      id: existing.id,
      email: existing.email,
      nombre: existing.nombre,
      rol: existing.rol,
    });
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

describe('services/keycloak-sync — account linking safety', () => {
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
      sincronizarUsuarioKeycloak(identidad({ email: 'victima@dacs.com', emailVerified: false }), repo),
      (err: unknown) => err instanceof KeycloakAccountLinkError && /verificado/.test(err.message),
    );
    assert.deepEqual(calls, { create: 0, update: 0 });
  });

  it('links a pre-existing local account when the email is verified', async () => {
    const { repo } = repoWith(localAccount);
    const user = await sincronizarUsuarioKeycloak(
      identidad({ email: 'victima@dacs.com', nombre: 'Víctima' }),
      repo,
    );
    assert.equal(user.id, 'victima');
    assert.equal('passwordHash' in user, false);
  });

  it('keeps working for a Keycloak-managed row with an unverified email', async () => {
    const { repo } = repoWith({ ...localAccount, passwordHash: KEYCLOAK_MANAGED_PASSWORD_HASH });
    const user = await sincronizarUsuarioKeycloak(
      identidad({ email: 'victima@dacs.com', emailVerified: false, nombre: 'Víctima' }),
      repo,
    );
    assert.equal(user.id, 'victima');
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
    const user = await sincronizarUsuarioKeycloak(
      identidad({ email: 'victima@dacs.com', nombre: 'Víctima' }),
      repo,
    );
    assert.equal(user.id, 'victima');
  });
});
