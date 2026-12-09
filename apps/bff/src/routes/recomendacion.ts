import type { FastifyPluginAsync } from 'fastify';
import { prisma } from '../db.js';
import { obtenerRecomendacion, responderErrorAgro } from '../clients/agro.js';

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

        // Solo el propietario de la parcela puede pedir la recomendación.
        const parcela = await prisma.parcela.findFirst({
          where: { id: parcelaId, userId },
          select: { id: true, nombre: true },
        });

        if (!parcela) {
          return reply.code(404).send({ error: 'Parcela no encontrada' });
        }

        // El BFF es dueño de CampaniaCultivo: lee el historial y se lo pasa al servicio agro,
        // que resuelve catálogo, clima y precios (consulta al servicio mercado).
        const historial = await prisma.campaniaCultivo.findMany({
          where: { parcelaId },
          select: { cultivo: true, campania: true },
        });

        return await obtenerRecomendacion({ parcela, historial });
      } catch (error) {
        app.log.error(error);
        const respondido = responderErrorAgro(reply, error);
        if (respondido) return respondido;
        return reply.code(500).send({ error: 'No se pudo calcular la recomendación' });
      }
    },
  );
};
