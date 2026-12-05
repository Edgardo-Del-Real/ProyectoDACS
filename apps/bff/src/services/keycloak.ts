import { createRemoteJWKSet, jwtVerify, type JWTPayload } from 'jose';
import type { RolUsuario } from '@prisma/client';
import { prisma } from '../db.js';

export const KEYCLOAK_MANAGED_PASSWORD_HASH = 'KEYCLOAK_MANAGED_NO_LOCAL_PASSWORD';

export interface KeycloakConfig {
  url: string;
  internalUrl: string;
  realm: string;
  clientId: string;
}

export interface KeycloakClaims extends JWTPayload {
  sub: string;
  email?: string;
  preferred_username?: string;
  name?: string;
  given_name?: string;
  family_name?: string;
  azp?: string;
  realm_access?: {
    roles?: string[];
  };
  resource_access?: Record<string, { roles?: string[] }>;
}

export interface AuthenticatedUser {
  id: string;
  email: string;
  rol: RolUsuario;
  nombre?: string | null;
}

/**
 * Lee la configuración de Keycloak desde variables de entorno.
 * Devuelve `null` si Keycloak no está habilitado (fallback a JWT local).
 */
export function getKeycloakConfig(
  env: Record<string, string | undefined> = process.env,
): KeycloakConfig | null {
  const url = env.KEYCLOAK_URL?.trim().replace(/\/+$/, '');
  const realm = env.KEYCLOAK_REALM?.trim();
  if (!url || !realm) {
    return null;
  }

  const internalUrl = (env.KEYCLOAK_INTERNAL_URL?.trim() || url).replace(/\/+$/, '');
  const clientId = env.KEYCLOAK_CLIENT_ID?.trim() || 'dacs-frontend';

  return {
    url,
    internalUrl,
    realm,
    clientId,
  };
}

/**
 * Construye la URL del emisor (iss) esperada en los tokens de Keycloak.
 */
export function buildKeycloakIssuer(config: KeycloakConfig): string {
  return `${config.url}/realms/${encodeURIComponent(config.realm)}`;
}

/**
 * Construye la URL del endpoint JWKS interno/público para validar firmas RS256.
 */
export function buildKeycloakJwksUrl(config: KeycloakConfig): URL {
  return new URL(
    `${config.internalUrl}/realms/${encodeURIComponent(config.realm)}/protocol/openid-connect/certs`,
  );
}

/**
 * Extrae el rol de dominio (`AGRICULTOR` | `COOPERATIVA` | `TECNICO`) desde los claims
 * de Keycloak (`realm_access.roles` o `resource_access[clientId].roles`).
 */
export function resolveRoleFromKeycloakClaims(
  claims: Pick<KeycloakClaims, 'realm_access' | 'resource_access'>,
  clientId?: string,
): RolUsuario {
  const realmRoles = claims.realm_access?.roles ?? [];
  const clientRoles = clientId ? (claims.resource_access?.[clientId]?.roles ?? []) : [];
  const normalized = new Set(
    [...realmRoles, ...clientRoles].map((r) => r.trim().toUpperCase()),
  );

  if (normalized.has('TECNICO')) return 'TECNICO';
  if (normalized.has('COOPERATIVA')) return 'COOPERATIVA';
  return 'AGRICULTOR';
}

/**
 * Extrae email y nombre normalizados desde los claims OIDC de Keycloak.
 */
export function extractIdentityFromKeycloakClaims(claims: KeycloakClaims): {
  email: string;
  nombre: string | null;
} {
  const rawEmail = claims.email || claims.preferred_username || '';
  const email = rawEmail.toLowerCase().trim();
  if (!email) {
    throw new Error('El token de Keycloak no contiene email ni preferred_username.');
  }

  const fullName =
    claims.name?.trim() ||
    [claims.given_name, claims.family_name].filter(Boolean).join(' ').trim() ||
    null;

  return { email, nombre: fullName };
}

const jwksCache = new Map<string, ReturnType<typeof createRemoteJWKSet>>();

function getJwks(config: KeycloakConfig): ReturnType<typeof createRemoteJWKSet> {
  const jwksUrl = buildKeycloakJwksUrl(config);
  const key = jwksUrl.toString();
  let jwks = jwksCache.get(key);
  if (!jwks) {
    jwks = createRemoteJWKSet(jwksUrl);
    jwksCache.set(key, jwks);
  }
  return jwks;
}

/**
 * Verifica la firma criptográfica (JWKS) y el emisor (`iss`) de un access token de Keycloak.
 */
export async function verifyKeycloakAccessToken(
  token: string,
  config: KeycloakConfig,
): Promise<KeycloakClaims> {
  const issuer = buildKeycloakIssuer(config);
  const jwks = getJwks(config);

  const { payload } = await jwtVerify(token, jwks, {
    issuer,
  });

  if (!payload.sub) {
    throw new Error('Token OIDC sin claim sub.');
  }

  return payload as KeycloakClaims;
}

export interface UsuarioSyncRepository {
  findUnique: (args: {
    where: { email: string };
    select: { id: true; email: true; nombre: true; rol: true };
  }) => Promise<AuthenticatedUser | null>;
  create: (args: {
    data: { email: string; passwordHash: string; nombre: string | null; rol: RolUsuario };
    select: { id: true; email: true; nombre: true; rol: true };
  }) => Promise<AuthenticatedUser>;
  update: (args: {
    where: { id: string };
    data: { nombre?: string | null; rol?: RolUsuario };
    select: { id: true; email: true; nombre: true; rol: true };
  }) => Promise<AuthenticatedUser>;
}

/**
 * Sincronización Just-In-Time (JIT): asegura que el usuario autenticado por Keycloak
 * exista en la tabla `Usuario` de Prisma para mantener integridad referencial con
 * Parcelas, Alertas y Recomendaciones.
 */
export async function syncKeycloakUser(
  claims: KeycloakClaims,
  config: KeycloakConfig,
  repo: UsuarioSyncRepository = prisma.usuario,
): Promise<AuthenticatedUser> {
  const { email, nombre } = extractIdentityFromKeycloakClaims(claims);
  const rol = resolveRoleFromKeycloakClaims(claims, config.clientId);

  const existing = await repo.findUnique({
    where: { email },
    select: { id: true, email: true, nombre: true, rol: true },
  });

  if (!existing) {
    return repo.create({
      data: {
        email,
        passwordHash: KEYCLOAK_MANAGED_PASSWORD_HASH,
        nombre,
        rol,
      },
      select: { id: true, email: true, nombre: true, rol: true },
    });
  }

  const needsUpdate =
    existing.rol !== rol || (nombre !== null && existing.nombre !== nombre);

  if (needsUpdate) {
    return repo.update({
      where: { id: existing.id },
      data: {
        rol,
        ...(nombre !== null ? { nombre } : {}),
      },
      select: { id: true, email: true, nombre: true, rol: true },
    });
  }

  return existing;
}
