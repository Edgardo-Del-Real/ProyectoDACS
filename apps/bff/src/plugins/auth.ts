import { randomBytes } from 'node:crypto';
import fastifyJwt from '@fastify/jwt';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import {
  KeycloakAccountLinkError,
  getKeycloakConfig,
  syncKeycloakUser,
  verifyKeycloakAccessToken,
} from '../services/keycloak.js';

declare module 'fastify' {
  interface FastifyInstance {
    authenticate: (request: FastifyRequest, reply: FastifyReply) => Promise<void>;
  }
}

declare module '@fastify/jwt' {
  interface FastifyJWT {
    payload: { id: string; email: string; rol: string };
    user: { id: string; email: string; rol: string };
  }
}

function extractBearerToken(request: FastifyRequest): string | null {
  const header = request.headers.authorization;
  if (!header) return null;
  const [scheme, token] = header.split(' ');
  if (!scheme || scheme.toLowerCase() !== 'bearer' || !token) return null;
  return token.trim();
}

/**
 * Local (HS256, JWT_SECRET) tokens are accepted only when Keycloak is not configured, or when
 * explicitly re-enabled with AUTH_ALLOW_LOCAL_JWT=true for a migration window. Otherwise anyone
 * knowing the shared secret could mint tokens with any role and bypass Keycloak.
 */
export function isLocalJwtEnabled(env: Record<string, string | undefined> = process.env): boolean {
  if (!env.JWT_SECRET) return false;
  if (!getKeycloakConfig(env)) return true;
  return env.AUTH_ALLOW_LOCAL_JWT === 'true';
}

export async function setupAuth(app: FastifyInstance): Promise<void> {
  const keycloakConfig = getKeycloakConfig();
  const secret = process.env.JWT_SECRET;
  const localJwtEnabled = isLocalJwtEnabled();

  if (!keycloakConfig && !secret) {
    throw new Error(
      'Configurá KEYCLOAK_URL + KEYCLOAK_REALM (OIDC) o JWT_SECRET (local) antes de levantar el BFF.',
    );
  }

  // @fastify/jwt se registra siempre por los tipos de request.user. Sin JWT_SECRET se usa un secreto
  // aleatorio por proceso: los tokens locales nunca se aceptan en ese caso (ver isLocalJwtEnabled).
  await app.register(fastifyJwt, {
    secret: secret || randomBytes(32).toString('hex'),
    sign: {
      expiresIn: '8h',
    },
  });

  if (keycloakConfig && localJwtEnabled) {
    app.log.warn('[auth] AUTH_ALLOW_LOCAL_JWT=true: se aceptan tokens locales además de Keycloak');
  }

  if (keycloakConfig) {
    app.log.info(
      {
        keycloakUrl: keycloakConfig.url,
        realm: keycloakConfig.realm,
        clientId: keycloakConfig.clientId,
      },
      '[auth] Autenticación OIDC con Keycloak habilitada (JWKS + JIT sync)',
    );
  }

  app.decorate('authenticate', async (request: FastifyRequest, reply: FastifyReply) => {
    const token = extractBearerToken(request);
    if (!token) {
      reply.code(401).send({ error: 'Unauthorized', message: 'Token inválido o expirado' });
      return;
    }

    // 1. Si Keycloak está configurado, validamos primero contra JWKS de Keycloak.
    if (keycloakConfig) {
      let claims;
      try {
        claims = await verifyKeycloakAccessToken(token, keycloakConfig);
      } catch (kcErr) {
        if (!localJwtEnabled) {
          request.log.warn({ err: kcErr }, '[auth] Token de Keycloak rechazado');
          reply.code(401).send({ error: 'Unauthorized', message: 'Token inválido o expirado' });
          return;
        }
      }

      if (claims) {
        try {
          const user = await syncKeycloakUser(claims, keycloakConfig);
          request.user = { id: user.id, email: user.email, rol: user.rol };
          return;
        } catch (syncErr) {
          if (syncErr instanceof KeycloakAccountLinkError) {
            reply.code(403).send({ error: 'Forbidden', message: syncErr.message });
            return;
          }
          // Database failures are server errors, not invalid tokens.
          request.log.error({ err: syncErr }, '[auth] Falló la sincronización JIT del usuario');
          reply.code(500).send({ error: 'Internal Server Error', message: 'Error al autenticar' });
          return;
        }
      }
    }

    // 2. Fallback a JWT local (@fastify/jwt), solo si está habilitado.
    if (!localJwtEnabled) {
      reply.code(401).send({ error: 'Unauthorized', message: 'Token inválido o expirado' });
      return;
    }
    try {
      await request.jwtVerify();
    } catch {
      reply.code(401).send({ error: 'Unauthorized', message: 'Token inválido o expirado' });
    }
  });
}
