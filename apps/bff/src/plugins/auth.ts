import fastifyJwt from '@fastify/jwt';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import {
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

export async function setupAuth(app: FastifyInstance): Promise<void> {
  const keycloakConfig = getKeycloakConfig();
  const secret = process.env.JWT_SECRET;

  if (!keycloakConfig && !secret) {
    throw new Error(
      'Configurá KEYCLOAK_URL + KEYCLOAK_REALM (OIDC) o JWT_SECRET (local) antes de levantar el BFF.',
    );
  }

  // Registramos @fastify/jwt siempre que haya JWT_SECRET (o un fallback inerte en modo Keycloak puro)
  // para mantener compatibilidad con los tipos de request.user y endpoints locales si se habilitan.
  await app.register(fastifyJwt, {
    secret: secret || 'keycloak-oidc-mode-unused-local-secret',
    sign: {
      expiresIn: '8h',
    },
  });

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
      try {
        const claims = await verifyKeycloakAccessToken(token, keycloakConfig);
        const user = await syncKeycloakUser(claims, keycloakConfig);
        request.user = {
          id: user.id,
          email: user.email,
          rol: user.rol,
        };
        return;
      } catch (kcErr) {
        // Si además existe JWT_SECRET configurado (transición/tests), intentamos validar JWT local.
        if (!secret) {
          request.log.warn({ err: kcErr }, '[auth] Token de Keycloak rechazado');
          reply.code(401).send({ error: 'Unauthorized', message: 'Token inválido o expirado' });
          return;
        }
      }
    }

    // 2. Fallback a JWT local (@fastify/jwt)
    try {
      await request.jwtVerify();
    } catch {
      reply.code(401).send({ error: 'Unauthorized', message: 'Token inválido o expirado' });
    }
  });
}
