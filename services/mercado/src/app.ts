import Fastify, { type FastifyInstance, type FastifyServerOptions } from 'fastify';
import swagger from '@fastify/swagger';
import swaggerUi from '@fastify/swagger-ui';
import { healthRoutes } from './routes/health.js';
import { mercadoRoutes } from './routes/mercado.js';
import { parametrosEconomicosRoutes } from './routes/parametros-economicos.js';
import { preciosRoutes } from './routes/precios.js';
import { simulacionRoutes } from './routes/simulacion.js';

/**
 * Builds the mercado service app without listening, so tests can use `inject` or bind a port.
 *
 * Internal service: it has no authentication and no CORS because it is only reachable from the
 * BFF inside the Docker network (RNF-04). The BFF validates the user token and parcela ownership.
 */
export async function buildApp(options: FastifyServerOptions = {}): Promise<FastifyInstance> {
  const app = Fastify({ logger: true, ...options });

  // RNF-12: OpenAPI documentation of the internal contract.
  await app.register(swagger, {
    openapi: {
      info: {
        title: 'ProyectoDACS — servicio interno de mercado',
        description:
          'Cotizaciones FOB (Bolsa de Cereales), tipo de cambio (BCRA) y simulación de rentabilidad. Solo accesible desde el BFF.',
        version: '1.0.0',
      },
    },
  });
  await app.register(swaggerUi, { routePrefix: '/docs' });

  await app.register(healthRoutes);
  await app.register(mercadoRoutes, { prefix: '/mercado' });
  await app.register(preciosRoutes, { prefix: '/precios' });
  await app.register(simulacionRoutes, { prefix: '/simulacion' });
  await app.register(parametrosEconomicosRoutes, { prefix: '/parametros-economicos' });

  return app;
}
