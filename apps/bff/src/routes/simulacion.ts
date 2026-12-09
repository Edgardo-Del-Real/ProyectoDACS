import type { FastifyPluginAsync, FastifyReply } from 'fastify';
import type { ContextoParcelaSimulacion, SimulacionRequest } from '@proyectodacs/contratos';
import { prisma } from '../db.js';
import {
  ERROR_SERVICIO_NO_DISPONIBLE,
  MercadoServiceError,
  ejecutarSimulacion,
  obtenerParametrosSimulacion,
} from '../clients/mercado.js';
import { obtenerCultivosAgro, responderErrorAgro } from '../clients/agro.js';

/**
 * Public input limits. They mirror the ones the mercado service enforces
 * (services/mercado/src/services/simulacion.ts): the BFF validates at the edge so the public
 * error responses stay the same, and the service validates again as its own contract.
 */
const MAX_INVERSION_POR_HA_USD = 100_000;
const MAX_TIPO_CAMBIO_ARS_USD = 1_000_000;
const MAX_RINDE_TN_HA = 50;
const MAX_PRECIO_FOB_USD_TN = 100_000;

const ERROR_RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    error: { type: 'string' },
  },
} as const;

/**
 * Loads the parcela-domain data the simulation needs, only if the parcela belongs to the user.
 * Returns null when it does not exist or is someone else's (the route answers 404).
 */
async function cargarContextoParcela(
  parcelaId: string,
  userId: string,
): Promise<ContextoParcelaSimulacion | null> {
  const parcela = await prisma.parcela.findFirst({
    where: { id: parcelaId, userId },
    select: { id: true, nombre: true, hectareas: true },
  });
  if (!parcela) return null;

  // El catálogo de cultivos es del servicio agro; las campañas con rinde siguen siendo del BFF.
  const [{ cultivos }, campaniasConRinde] = await Promise.all([
    obtenerCultivosAgro(),
    prisma.campaniaCultivo.findMany({
      where: { parcelaId: parcela.id, rindeReal: { not: null } },
      select: { cultivo: true, rindeReal: true },
    }),
  ]);

  return {
    parcela,
    cultivos,
    rindesHistoricos: campaniasConRinde.flatMap((c) =>
      c.rindeReal === null ? [] : [{ cultivo: c.cultivo, rindeReal: c.rindeReal }],
    ),
  };
}

/** Relays the service error (status + body); 502 when the service cannot be reached. */
function responderErrorServicio(reply: FastifyReply, error: unknown, mensaje500: string) {
  if (error instanceof MercadoServiceError) {
    return reply.code(error.status).send(error.body ?? { error: mensaje500 });
  }
  return reply.code(502).send(ERROR_SERVICIO_NO_DISPONIBLE);
}

export const simulacionRoutes: FastifyPluginAsync = async (app) => {
  /**
   * GET /api/parcelas/:id/simulacion/parametros
   * Devuelve parámetros económicos, precios vigentes, tipo de cambio y escenarios climáticos
   * para precargar la pantalla P7 de simulación.
   */
  app.get<{ Params: { id: string } }>(
    '/:id/simulacion/parametros',
    {
      preHandler: [app.authenticate],
      schema: {
        tags: ['Simulacion'],
        summary: 'Obtener parámetros económicos, precios y tipo de cambio para simular escenarios (US-10)',
        security: [{ bearerAuth: [] }],
        params: {
          type: 'object',
          required: ['id'],
          properties: { id: { type: 'string', minLength: 1 } },
        },
        response: {
          401: ERROR_RESPONSE_SCHEMA,
          404: ERROR_RESPONSE_SCHEMA,
          500: ERROR_RESPONSE_SCHEMA,
        },
      },
    },
    async (request, reply) => {
      let contexto: ContextoParcelaSimulacion | null;
      try {
        contexto = await cargarContextoParcela(request.params.id, request.user.id);
      } catch (error) {
        app.log.error(error);
        const respondido = responderErrorAgro(reply, error);
        if (respondido) return respondido;
        return reply
          .code(500)
          .send({ error: 'No se pudieron obtener los parámetros de simulación' });
      }
      if (!contexto) {
        return reply.code(404).send({ error: 'Parcela no encontrada' });
      }

      try {
        return await obtenerParametrosSimulacion(contexto);
      } catch (error) {
        request.log.error({ err: error }, 'Error al obtener parámetros del servicio de mercado');
        return responderErrorServicio(
          reply,
          error,
          'No se pudieron obtener los parámetros de simulación',
        );
      }
    },
  );

  /**
   * POST /api/parcelas/:id/simulacion
   * Ejecuta y compara entre 1 y 4 escenarios financieros para la parcela a 1, 3 o 5 años.
   */
  app.post<{ Params: { id: string }; Body: SimulacionRequest }>(
    '/:id/simulacion',
    {
      preHandler: [app.authenticate],
      schema: {
        tags: ['Simulacion'],
        summary: 'Simular y comparar escenarios de rentabilidad por cultivo, inversión y clima (US-10)',
        security: [{ bearerAuth: [] }],
        params: {
          type: 'object',
          required: ['id'],
          properties: { id: { type: 'string', minLength: 1 } },
        },
        body: {
          type: 'object',
          required: ['horizonteAnios', 'escenarios'],
          properties: {
            horizonteAnios: { type: 'integer', enum: [1, 3, 5] },
            tipoCambioOverride: {
              type: 'number',
              exclusiveMinimum: 0,
              maximum: MAX_TIPO_CAMBIO_ARS_USD,
            },
            escenarios: {
              type: 'array',
              minItems: 1,
              maxItems: 4,
              items: {
                type: 'object',
                required: ['cultivo'],
                properties: {
                  id: { type: 'string', minLength: 1, maxLength: 60 },
                  nombre: { type: 'string', minLength: 1, maxLength: 100 },
                  cultivo: { type: 'string', minLength: 2, maxLength: 80 },
                  inversionPorHaUsd: {
                    type: 'number',
                    exclusiveMinimum: 0,
                    maximum: MAX_INVERSION_POR_HA_USD,
                  },
                  escenarioClima: {
                    type: 'string',
                    enum: ['normal', 'favorable', 'seco', 'sequia_severa', 'heladas'],
                  },
                  rindeBaseTnHa: {
                    type: 'number',
                    exclusiveMinimum: 0,
                    maximum: MAX_RINDE_TN_HA,
                  },
                  precioFobUsdOverride: {
                    type: 'number',
                    exclusiveMinimum: 0,
                    maximum: MAX_PRECIO_FOB_USD_TN,
                  },
                },
              },
            },
          },
        },
        response: {
          400: ERROR_RESPONSE_SCHEMA,
          401: ERROR_RESPONSE_SCHEMA,
          404: ERROR_RESPONSE_SCHEMA,
          500: ERROR_RESPONSE_SCHEMA,
        },
      },
    },
    async (request, reply) => {
      let contexto: ContextoParcelaSimulacion | null;
      try {
        contexto = await cargarContextoParcela(request.params.id, request.user.id);
      } catch (error) {
        app.log.error(error);
        const respondido = responderErrorAgro(reply, error);
        if (respondido) return respondido;
        return reply.code(500).send({ error: 'No se pudo ejecutar la simulación de escenarios' });
      }
      if (!contexto) {
        return reply.code(404).send({ error: 'Parcela no encontrada' });
      }

      try {
        return await ejecutarSimulacion({ ...contexto, ...request.body });
      } catch (error) {
        request.log.error({ err: error }, 'Error al ejecutar la simulación en el servicio de mercado');
        return responderErrorServicio(reply, error, 'No se pudo ejecutar la simulación de escenarios');
      }
    },
  );
};
