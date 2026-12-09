import type { FastifyPluginAsync } from 'fastify';
import { buscarParcelaConAcceso } from '../services/acceso-parcela.js';
import { obtenerClima, responderErrorAgro } from '../clients/agro.js';
import { responderErrorParcelas } from '../clients/parcelas.js';

export const climaRoutes: FastifyPluginAsync = async (app) => {
  // GET /api/parcelas/:id/clima - Obtener pronóstico de 7 días
  app.get<{ Params: { id: string } }>(
    '/:id/clima',
    {
      schema: {
        tags: ['Clima'],
        summary: 'Obtener pronóstico hiperlocal de 7 días (US-05)',
        description:
          'Consulta Open-Meteo con TTL de 3 horas en caché para las coordenadas del centroide de la parcela.',
        security: [{ bearerAuth: [] }],
      },
      preHandler: [app.authenticate],
    },
    async (request, reply) => {
      const userId = request.user.id;
      const parcelaId = request.params.id;

      try {
        // Verificar que la parcela pertenece al usuario o a un productor asociado (US-11)
        const parcela = await buscarParcelaConAcceso(parcelaId, userId, request.user.rol);

        if (!parcela) {
          return reply.code(404).send({ error: 'Parcela no encontrada' });
        }

        // El servicio agro consulta Open-Meteo / caché y encola la evaluación de alertas (US-06).
        const resultado = await obtenerClima(parcelaId);

        return {
          ...resultado,
          parcelaId,
          parcelaNombre: parcela.nombre,
        };
      } catch (error) {
        app.log.error(error);
        const respondido = responderErrorParcelas(reply, error) ?? responderErrorAgro(reply, error);
        if (respondido) return respondido;
        return reply.code(500).send({
          error: 'Error al obtener el pronóstico',
          message: error instanceof Error ? error.message : 'Error desconocido',
        });
      }
    },
  );
};
