import type { FastifyPluginAsync } from 'fastify';
import { prisma } from '../db.js';

const SERVICE_NAME = 'parcelas';

/** Liveness and readiness probes (RNF-16). */
export const healthRoutes: FastifyPluginAsync = async (app) => {
  app.get(
    '/health',
    {
      schema: {
        tags: ['Sistema'],
        summary: 'Liveness probe — el proceso está en ejecución',
        response: {
          200: {
            type: 'object',
            properties: {
              status: { type: 'string' },
              service: { type: 'string' },
              uptime: { type: 'number' },
              timestamp: { type: 'string' },
            },
          },
        },
      },
    },
    async () => ({
      status: 'ok',
      service: SERVICE_NAME,
      uptime: process.uptime(),
      timestamp: new Date().toISOString(),
    }),
  );

  app.get(
    '/ready',
    {
      schema: {
        tags: ['Sistema'],
        summary: 'Readiness probe — conectividad con PostgreSQL',
        response: {
          200: {
            type: 'object',
            properties: {
              status: { type: 'string' },
              service: { type: 'string' },
              db: { type: 'string' },
              timestamp: { type: 'string' },
            },
          },
          503: {
            type: 'object',
            properties: {
              status: { type: 'string' },
              service: { type: 'string' },
              db: { type: 'string' },
              timestamp: { type: 'string' },
            },
          },
        },
      },
    },
    async (request, reply) => {
      try {
        await prisma.$queryRaw`SELECT 1`;
        return { status: 'ready', service: SERVICE_NAME, db: 'up', timestamp: new Date().toISOString() };
      } catch (err) {
        request.log.error({ err }, '[ready] Base de datos no disponible');
        return reply.code(503).send({
          status: 'not_ready',
          service: SERVICE_NAME,
          db: 'down',
          timestamp: new Date().toISOString(),
        });
      }
    },
  );
};
