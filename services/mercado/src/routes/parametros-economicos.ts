import type { FastifyPluginAsync } from 'fastify';
import type { ParametroEconomicoResponse } from '@proyectodacs/contratos';
import { prisma } from '../db.js';

/** Internal lookup of the economic parameters this service owns (used by the BFF PDF report). */
export const parametrosEconomicosRoutes: FastifyPluginAsync = async (app) => {
  // GET /parametros-economicos/ultimo?cultivo= — latest row for the exact crop name (US-11)
  app.get<{ Querystring: { cultivo: string } }>(
    '/ultimo',
    {
      schema: {
        tags: ['Parametros economicos'],
        summary: 'Último parámetro económico (retención y costo por ha) de un cultivo',
        querystring: {
          type: 'object',
          required: ['cultivo'],
          properties: { cultivo: { type: 'string', minLength: 1, maxLength: 80 } },
        },
      },
    },
    async (request): Promise<ParametroEconomicoResponse> => {
      const parametro = await prisma.parametroEconomico.findFirst({
        where: { cultivo: request.query.cultivo },
        orderBy: { fechaVigenteDesde: 'desc' },
        select: { retencionPct: true, costoPorHa: true },
      });
      return { parametro };
    },
  );
};
