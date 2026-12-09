import type { FastifyPluginAsync } from 'fastify';
import type { PlanRotacionInternalRequest } from '@proyectodacs/contratos';
import { prisma } from '../db.js';
import {
  HORIZONTE_MAXIMO,
  HORIZONTE_MINIMO,
  HORIZONTE_POR_DEFECTO,
  obtenerCatalogoRotacion,
  obtenerPlanRotacion,
} from '../services/rotacion.js';

const errorSchema = {
  type: 'object',
  properties: { error: { type: 'string' } },
};

export const rotacionRoutes: FastifyPluginAsync = async (app) => {
  // GET /rotacion/catalogo - Catálogo semilla de cultivos y reglas de rotación (US-09)
  app.get(
    '/catalogo',
    {
      schema: {
        tags: ['Rotacion'],
        summary: 'Consultar catálogo de cultivos y reglas de rotación del INTA (US-09)',
        response: { 500: errorSchema },
      },
    },
    async (request, reply) => {
      try {
        const catalogo = await obtenerCatalogoRotacion();
        return { catalogo };
      } catch (error) {
        request.log.error({ err: error }, 'Error al obtener el catálogo de rotación');
        return reply.code(500).send({ error: 'Error al obtener el catálogo de rotación' });
      }
    },
  );

  // GET /rotacion/cultivos - Nombre y familia de cada cultivo (lo usa la simulación del BFF)
  app.get(
    '/cultivos',
    {
      schema: {
        tags: ['Rotacion'],
        summary: 'Listar cultivos del catálogo con su familia botánica',
        response: { 500: errorSchema },
      },
    },
    async (request, reply) => {
      try {
        const cultivos = await prisma.cultivo.findMany({
          orderBy: { nombre: 'asc' },
          select: { nombre: true, familiaBotanica: true },
        });
        return { cultivos };
      } catch (error) {
        request.log.error({ err: error }, 'Error al obtener los cultivos del catálogo');
        return reply.code(500).send({ error: 'Error al obtener los cultivos del catálogo' });
      }
    },
  );

  // POST /rotacion/plan - Plan plurianual a partir de las campañas que envía el BFF (US-09)
  app.post<{ Body: PlanRotacionInternalRequest }>(
    '/plan',
    {
      schema: {
        tags: ['Rotacion'],
        summary: 'Calcular el plan de rotación plurianual sugerido (US-09)',
        description:
          'Genera una secuencia plurianual de cultivos alternando familias botánicas según los años de espera del catálogo. El BFF envía los registros de campañas de la parcela (que obtiene del servicio parcelas, dueño de `CampaniaCultivo`).',
        body: {
          type: 'object',
          required: ['registros'],
          properties: {
            registros: {
              type: 'array',
              items: {
                type: 'object',
                required: ['campania', 'cultivo', 'createdAt'],
                properties: {
                  campania: { type: 'string' },
                  cultivo: { type: 'string' },
                  createdAt: { type: 'string' },
                },
              },
            },
            anios: {
              type: 'integer',
              minimum: HORIZONTE_MINIMO,
              maximum: HORIZONTE_MAXIMO,
              default: HORIZONTE_POR_DEFECTO,
            },
            excluir: { type: 'array', items: { type: 'string' } },
          },
        },
        response: { 400: errorSchema, 500: errorSchema },
      },
    },
    async (request, reply) => {
      const { registros, anios = HORIZONTE_POR_DEFECTO, excluir = [] } = request.body;
      try {
        return await obtenerPlanRotacion(
          registros.map((r) => ({ ...r, createdAt: new Date(r.createdAt) })),
          anios,
          excluir,
        );
      } catch (error) {
        request.log.error({ err: error }, 'Error al obtener el plan de rotación');
        return reply.code(500).send({ error: 'Error al obtener el plan de rotación' });
      }
    },
  );
};
