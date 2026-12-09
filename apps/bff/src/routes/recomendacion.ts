import type { FastifyPluginAsync } from 'fastify';
import { obtenerRecomendacion, responderErrorAgro } from '../clients/agro.js';
import { obtenerContextoRecomendacion, responderErrorParcelas } from '../clients/parcelas.js';

export const recomendacionRoutes: FastifyPluginAsync = async (app) => {
  app.post<{ Params: { id: string } }>(
    '/:id/recomendacion',
    {
      preHandler: [app.authenticate],
      schema: {
        tags: ['Recomendacion'],
        summary:
          'Recomendar cultivo para la próxima campaña con puntaje explicable (US-08 / KAN-54)',
        security: [{ bearerAuth: [] }],
        params: {
          type: 'object',
          required: ['id'],
          properties: { id: { type: 'string', minLength: 1 } },
        },
      },
    },
    async (request, reply) => {
      try {
        const userId = request.user.id;
        const parcelaId = request.params.id;

        // Solo el propietario de la parcela puede pedir la recomendación. El servicio parcelas (dueño
        // de Parcela y CampaniaCultivo) lo valida y devuelve el historial que se le pasa al servicio
        // agro, que resuelve catálogo, clima y precios (consulta al servicio mercado).
        const contexto = await obtenerContextoRecomendacion(parcelaId, userId);

        if (!contexto) {
          return reply.code(404).send({ error: 'Parcela no encontrada' });
        }

        return await obtenerRecomendacion(contexto);
      } catch (error) {
        app.log.error(error);
        const respondido = responderErrorParcelas(reply, error) ?? responderErrorAgro(reply, error);
        if (respondido) return respondido;
        return reply.code(500).send({ error: 'No se pudo calcular la recomendación' });
      }
    },
  );
};
