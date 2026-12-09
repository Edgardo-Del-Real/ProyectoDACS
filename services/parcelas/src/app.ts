import Fastify, { type FastifyInstance, type FastifyServerOptions } from 'fastify';
import swagger from '@fastify/swagger';
import swaggerUi from '@fastify/swagger-ui';
import { healthRoutes } from './routes/health.js';
import { parcelasRoutes } from './routes/parcelas.js';
import { contextosRoutes } from './routes/contextos.js';
import { usuariosRoutes } from './routes/usuarios.js';
import { asociacionesRoutes } from './routes/asociaciones.js';
import { internosRoutes } from './routes/internos.js';

/**
 * Builds the parcelas service app without listening, so tests can use `inject` or bind a port.
 *
 * Internal service: it has no authentication and no CORS because it is only reachable from the
 * BFF and the agro service inside the Docker network (RNF-04). It never receives or validates user
 * tokens: the BFF validates them (local JWT / Keycloak) and sends the `userId` / `rol` each
 * endpoint needs; the service applies the ownership rules with those values.
 */
export async function buildApp(options: FastifyServerOptions = {}): Promise<FastifyInstance> {
  const app = Fastify({ logger: true, ...options });

  // RNF-12: OpenAPI documentation of the internal contract.
  await app.register(swagger, {
    openapi: {
      info: {
        title: 'ProyectoDACS — servicio interno parcelas',
        description:
          'Usuarios, parcelas, campañas y asociaciones productor-técnico. Solo accesible desde el BFF y el servicio agro.',
        version: '1.0.0',
      },
    },
  });
  await app.register(swaggerUi, { routePrefix: '/docs' });

  await app.register(healthRoutes);
  await app.register(parcelasRoutes, { prefix: '/parcelas' });
  await app.register(contextosRoutes, { prefix: '/parcelas' });
  await app.register(usuariosRoutes, { prefix: '/usuarios' });
  await app.register(asociacionesRoutes, { prefix: '/asociaciones' });
  await app.register(internosRoutes, { prefix: '/internos' });

  return app;
}
