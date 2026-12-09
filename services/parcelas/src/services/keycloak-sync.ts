import type { RolUsuario } from '../generated/prisma/client.js';
import { prisma } from '../db.js';

/** Sentinel hash of rows created by the Keycloak JIT sync: no local password can ever match it. */
export const KEYCLOAK_MANAGED_PASSWORD_HASH = 'KEYCLOAK_MANAGED_NO_LOCAL_PASSWORD';

/** Identity the BFF extracted from an already verified Keycloak token. */
export interface IdentidadKeycloak {
  email: string;
  nombre: string | null;
  rol: RolUsuario;
  emailVerified: boolean;
}

export interface UsuarioSesion {
  id: string;
  email: string;
  rol: RolUsuario;
  nombre?: string | null;
}

/** Row shape read during JIT sync; `passwordHash` never leaves this module. */
export interface SyncedUsuario extends UsuarioSesion {
  passwordHash: string;
}

const USUARIO_SYNC_SELECT = {
  id: true,
  email: true,
  nombre: true,
  rol: true,
  passwordHash: true,
} as const;

export interface UsuarioSyncRepository {
  findUnique: (args: {
    where: { email: string };
    select: typeof USUARIO_SYNC_SELECT;
  }) => Promise<SyncedUsuario | null>;
  create: (args: {
    data: { email: string; passwordHash: string; nombre: string | null; rol: RolUsuario };
    select: typeof USUARIO_SYNC_SELECT;
  }) => Promise<SyncedUsuario>;
  update: (args: {
    where: { id: string };
    data: { nombre?: string | null; rol?: RolUsuario };
    select: typeof USUARIO_SYNC_SELECT;
  }) => Promise<SyncedUsuario>;
}

/** Raised when a valid token must not be linked to the local account (maps to 403). */
export class KeycloakAccountLinkError extends Error {}

function isUniqueViolation(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { code?: unknown }).code === 'P2002';
}

function toSesion({ id, email, nombre, rol }: SyncedUsuario): UsuarioSesion {
  return { id, email, nombre, rol };
}

/**
 * Sincronización Just-In-Time (JIT): asegura que el usuario autenticado por Keycloak exista en la
 * tabla `Usuario` para mantener integridad referencial con parcelas, alertas y recomendaciones.
 *
 * Only the database half lives here: the BFF verifies the token (signature, issuer, azp) and
 * extracts the identity; this service never sees the token.
 */
export async function sincronizarUsuarioKeycloak(
  identidad: IdentidadKeycloak,
  repo: UsuarioSyncRepository = prisma.usuario as unknown as UsuarioSyncRepository,
): Promise<UsuarioSesion> {
  const { email, nombre, rol } = identidad;

  let existing = await repo.findUnique({ where: { email }, select: USUARIO_SYNC_SELECT });

  if (!existing) {
    try {
      return toSesion(
        await repo.create({
          data: { email, passwordHash: KEYCLOAK_MANAGED_PASSWORD_HASH, nombre, rol },
          select: USUARIO_SYNC_SELECT,
        }),
      );
    } catch (err) {
      // A parallel request for the same first login won the insert: reuse its row.
      if (!isUniqueViolation(err)) throw err;
      existing = await repo.findUnique({ where: { email }, select: USUARIO_SYNC_SELECT });
      if (!existing) throw err;
    }
  }

  // A local (password-based) account may only be taken over by a Keycloak identity that proved
  // ownership of the email; otherwise anyone could self-register with that address.
  if (existing.passwordHash !== KEYCLOAK_MANAGED_PASSWORD_HASH && !identidad.emailVerified) {
    throw new KeycloakAccountLinkError(
      'El email de la cuenta de Keycloak no está verificado; no se puede vincular la cuenta local existente.',
    );
  }

  const needsUpdate = existing.rol !== rol || (nombre !== null && existing.nombre !== nombre);

  if (needsUpdate) {
    return toSesion(
      await repo.update({
        where: { id: existing.id },
        data: { rol, ...(nombre !== null ? { nombre } : {}) },
        select: USUARIO_SYNC_SELECT,
      }),
    );
  }

  return toSesion(existing);
}
