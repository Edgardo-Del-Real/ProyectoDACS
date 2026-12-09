import { createRemoteJWKSet, jwtVerify, type JWTPayload, type JWTVerifyGetKey } from 'jose';
import type {
  RolUsuarioInterno,
  SincronizarUsuarioKeycloakInternalRequest,
} from '@proyectodacs/contratos';
import { ParcelasServiceError, sincronizarUsuarioKeycloakRemoto } from '../clients/parcelas.js';

type RolUsuario = RolUsuarioInterno;

export interface KeycloakConfig {
  url: string;
  internalUrl: string;
  realm: string;
  clientId: string;
}

export interface KeycloakClaims extends JWTPayload {
  sub: string;
  email?: string;
  email_verified?: boolean;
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
  // Only the `email` claim identifies the account: `preferred_username` is user-editable
  // in some realm configurations and must never be used to link local accounts.
  const email = (claims.email ?? '').toLowerCase().trim();
  if (!email) {
    throw new Error('El token de Keycloak no contiene el claim email.');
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
 * Verifica la firma RS256 (JWKS), el emisor (`iss`) y el cliente autorizado (`azp`)
 * de un access token de Keycloak. `keys` permite inyectar un JWKS local en tests.
 */
export async function verifyKeycloakAccessToken(
  token: string,
  config: KeycloakConfig,
  keys: JWTVerifyGetKey = getJwks(config),
): Promise<KeycloakClaims> {
  const { payload } = await jwtVerify(token, keys, {
    issuer: buildKeycloakIssuer(config),
    algorithms: ['RS256'],
    clockTolerance: 30,
  });

  if (!payload.sub) {
    throw new Error('Token OIDC sin claim sub.');
  }

  // Keycloak access tokens carry `aud: account` by default; `azp` identifies the client the
  // token was issued to, so tokens minted for other clients of the realm are rejected.
  if ((payload as KeycloakClaims).azp !== config.clientId) {
    throw new Error('Token OIDC emitido para otro cliente (azp inválido).');
  }

  return payload as KeycloakClaims;
}

/** Raised when a valid token must not be linked to the local account (maps to 403). */
export class KeycloakAccountLinkError extends Error {}

/** Persists the identity of a verified Keycloak user and returns the stored user. */
export type SincronizadorUsuario = (
  identidad: SincronizarUsuarioKeycloakInternalRequest,
) => Promise<AuthenticatedUser>;

/**
 * Default synchronizer: the parcelas service owns `Usuario`, so the database half of the JIT sync
 * runs there. The token never leaves the BFF: only the identity extracted from it is sent.
 */
const sincronizarEnServicioParcelas: SincronizadorUsuario = async (identidad) => {
  try {
    const { body } = await sincronizarUsuarioKeycloakRemoto(identidad);
    return body.user;
  } catch (err) {
    if (err instanceof ParcelasServiceError && err.status === 403) {
      const message = (err.body as { message?: string } | null)?.message;
      throw new KeycloakAccountLinkError(message ?? 'No se puede vincular la cuenta local existente.');
    }
    throw err;
  }
};

/**
 * Sincronización Just-In-Time (JIT): asegura que el usuario autenticado por Keycloak exista en la
 * tabla `Usuario` para mantener integridad referencial con Parcelas, Alertas y Recomendaciones.
 *
 * El BFF extrae la identidad de los claims ya verificados; el alta / actualización la hace el
 * servicio parcelas (dueño de `Usuario`), incluida la regla de vinculación de cuentas locales.
 */
export async function syncKeycloakUser(
  claims: KeycloakClaims,
  config: KeycloakConfig,
  sincronizar: SincronizadorUsuario = sincronizarEnServicioParcelas,
): Promise<AuthenticatedUser> {
  const { email, nombre } = extractIdentityFromKeycloakClaims(claims);
  const rol = resolveRoleFromKeycloakClaims(claims, config.clientId);

  return sincronizar({ email, nombre, rol, emailVerified: claims.email_verified === true });
}
