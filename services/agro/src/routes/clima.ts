import type { FastifyPluginAsync } from 'fastify';
import { obtenerPronostico, obtenerPronosticoCacheado } from '../services/openmeteo.js';
import { encolarVerificacionParcela } from '../services/alertas/alertas.js';

export const climaRoutes: FastifyPluginAsync = async (app) => {
  // GET /clima/:parcelaId/cache - Último pronóstico cacheado, sin consultar Open-Meteo
  app.get<{ Params: { parcelaId: string } }>(
    '/:parcelaId/cache',
    {
      schema: {
        tags: ['Clima'],
        summary: 'Obtener el último pronóstico cacheado de una parcela, sin refrescarlo',
        description:
          'Devuelve el registro de `PronosticoClima` tal cual está (cualquier antigüedad) o `null`. No consulta Open-Meteo ni encola alertas. El BFF ya validó el acceso a la parcela.',
        params: {
          type: 'object',
          required: ['parcelaId'],
          properties: { parcelaId: { type: 'string', minLength: 1 } },
        },
      },
    },
    async (request) => ({ pronostico: await obtenerPronosticoCacheado(request.params.parcelaId) }),
  );

  // GET /clima/:parcelaId - Pronóstico de 7 días (el BFF ya validó el acceso a la parcela)
  app.get<{ Params: { parcelaId: string } }>(
    '/:parcelaId',
    {
      schema: {
        tags: ['Clima'],
        summary: 'Obtener pronóstico hiperlocal de 7 días (US-05)',
        description:
          'Consulta Open-Meteo con TTL de 3 horas en caché para las coordenadas del centroide de la parcela. La geometría de la parcela se pide al servicio parcelas.',
        params: {
          type: 'object',
          required: ['parcelaId'],
          properties: { parcelaId: { type: 'string', minLength: 1 } },
        },
      },
    },
    async (request, reply) => {
      const parcelaId = request.params.parcelaId;

      try {
        const resultado = await obtenerPronostico(parcelaId);

        if (!resultado) {
          return reply.code(404).send({ error: 'Pronóstico no disponible' });
        }

        // US-06: Encolar en segundo plano la evaluación de alertas sobre el pronóstico obtenido
        encolarVerificacionParcela(parcelaId, resultado.pronostico);

        return resultado;
      } catch (error) {
        app.log.error(error);
        return reply.code(500).send({
          error: 'Error al obtener el pronóstico',
          message: error instanceof Error ? error.message : 'Error desconocido',
        });
      }
    },
  );
};
