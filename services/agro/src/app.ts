import Fastify, { type FastifyInstance, type FastifyServerOptions } from 'fastify';
import swagger from '@fastify/swagger';
import swaggerUi from '@fastify/swagger-ui';
import { healthRoutes } from './routes/health.js';
import { climaRoutes } from './routes/clima.js';
import { rotacionRoutes } from './routes/rotacion.js';
import { recomendacionRoutes } from './routes/recomendacion.js';
import { alertasRoutes } from './routes/alertas.js';

/**
 * Builds the agro service app without listening, so tests can use `inject` or bind a port.
 *
 * Internal service: it has no authentication and no CORS because it is only reachable from the
 * BFF inside the Docker network (RNF-04). The BFF validates the user token and parcela ownership
 * and passes the user / parcela data each endpoint needs.
 */
export async function buildApp(options: FastifyServerOptions = {}): Promise<FastifyInstance> {
  const app = Fastify({ logger: true, ...options });

  // RNF-12: OpenAPI documentation of the internal contract.
  await app.register(swagger, {
    openapi: {
      info: {
        title: 'ProyectoDACS — servicio interno agro',
        description:
          'Pronóstico climático (Open-Meteo), rotación de cultivos, recomendación de cultivo y alertas climáticas. Solo accesible desde el BFF.',
        version: '1.0.0',
      },
    },
  });
  await app.register(swaggerUi, { routePrefix: '/docs' });

  await app.register(healthRoutes);
  await app.register(climaRoutes, { prefix: '/clima' });
  await app.register(rotacionRoutes, { prefix: '/rotacion' });
  await app.register(recomendacionRoutes, { prefix: '/recomendacion' });
  await app.register(alertasRoutes, { prefix: '/alertas' });

  return app;
}
