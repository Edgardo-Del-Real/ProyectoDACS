import type { FastifyPluginAsync } from 'fastify';
import {
  actualizarNombreParcela,
  crearCampania,
  crearParcela,
  editarCampania,
  eliminarCampania,
  eliminarParcela,
  listarCampanias,
  listarParcelas,
  relayParcelas,
  responderErrorParcelas,
} from '../clients/parcelas.js';
import { buscarParcelaConAcceso } from '../services/acceso-parcela.js';

/**
 * Parcelas and campañas are owned by the parcelas service (geometry validation, hectáreas and the
 * ownership rules live there). The BFF validates the token, keeps the public request schemas and
 * relays the service answer; every call carries the `userId` / `rol` taken from the token.
 */
export const parcelasRoutes: FastifyPluginAsync = async (app) => {
  // POST /api/parcelas - Crear nueva parcela
  app.post<{ Body: { nombre: string; poligono: unknown; hectareas: number } }>(
    '/',
    {
      preHandler: [app.authenticate],
      schema: {
        tags: ['Parcelas'],
        summary: 'Crear nueva parcela delimitada (US-01)',
        security: [{ bearerAuth: [] }],
        body: {
          type: 'object',
          required: ['nombre', 'poligono', 'hectareas'],
          properties: {
            nombre: { type: 'string', minLength: 1 },
            poligono: { type: 'object' },
            hectareas: { type: 'number', minimum: 0 },
          },
        },
      },
    },
    async (request, reply) => {
      // `hectareas` sigue siendo obligatorio en el body (compatibilidad con el frontend), pero se
      // ignora: el servicio recalcula el área server-side con turf.
      const { nombre, poligono } = request.body;
      return relayParcelas(reply, () => crearParcela({ userId: request.user.id, nombre, poligono }));
    },
  );

  // GET /api/parcelas - Listar parcelas del usuario autenticado
  app.get(
    '/',
    {
      preHandler: [app.authenticate],
      schema: {
        tags: ['Parcelas'],
        summary: 'Listar parcelas del usuario autenticado',
        security: [{ bearerAuth: [] }],
      },
    },
    async (request, reply) => relayParcelas(reply, () => listarParcelas(request.user.id)),
  );

  // GET /api/parcelas/:id - Obtener detalle completo de una parcela por ID (P4)
  app.get<{ Params: { id: string } }>(
    '/:id',
    {
      preHandler: [app.authenticate],
      schema: {
        tags: ['Parcelas'],
        summary: 'Obtener detalle de una parcela por ID con su polígono GeoJSON (P4)',
        security: [{ bearerAuth: [] }],
        params: {
          type: 'object',
          required: ['id'],
          properties: {
            id: { type: 'string' },
          },
        },
      },
    },
    async (request, reply) => {
      try {
        // Acceso permitido al dueño o a técnicos extensionistas con asociación activa (US-11)
        const parcela = await buscarParcelaConAcceso(request.params.id, request.user.id, request.user.rol);

        if (!parcela) {
          return reply.code(404).send({ error: 'Parcela no encontrada' });
        }

        return {
          id: parcela.id,
          nombre: parcela.nombre,
          poligono: parcela.poligono,
          hectareas: parcela.hectareas,
          createdAt: parcela.createdAt,
        };
      } catch (error) {
        const respondido = responderErrorParcelas(reply, error);
        if (respondido) return respondido;
        throw error;
      }
    },
  );

  // PUT /api/parcelas/:id - Actualizar nombre de una parcela (US-01 / E2)
  app.put<{ Params: { id: string }; Body: { nombre: string } }>(
    '/:id',
    {
      preHandler: [app.authenticate],
      schema: {
        tags: ['Parcelas'],
        summary: 'Actualizar nombre de una parcela (US-01 / E2)',
        security: [{ bearerAuth: [] }],
        params: {
          type: 'object',
          required: ['id'],
          properties: {
            id: { type: 'string' },
          },
        },
        body: {
          type: 'object',
          required: ['nombre'],
          properties: {
            // `minLength` se valida sobre el texto crudo: un nombre de solo espacios lo pasa, por
            // eso el servicio revalida sobre el valor trimeado (400).
            nombre: { type: 'string', minLength: 1, maxLength: 120 },
          },
        },
      },
    },
    async (request, reply) =>
      relayParcelas(reply, () =>
        actualizarNombreParcela(request.params.id, { userId: request.user.id, nombre: request.body.nombre }),
      ),
  );

  // DELETE /api/parcelas/:id - Eliminar una parcela y sus datos asociados (US-01 / E2)
  app.delete<{ Params: { id: string } }>(
    '/:id',
    {
      preHandler: [app.authenticate],
      schema: {
        tags: ['Parcelas'],
        summary: 'Eliminar una parcela por ID (y sus campañas/clima en cascada)',
        security: [{ bearerAuth: [] }],
        params: {
          type: 'object',
          required: ['id'],
          properties: {
            id: { type: 'string' },
          },
        },
      },
    },
    async (request, reply) => relayParcelas(reply, () => eliminarParcela(request.params.id, request.user.id)),
  );

  // --- US-04: Historial de Campañas de la Parcela ---

  // GET /api/parcelas/:id/campanias - Listar historial ordenado por campaña
  app.get<{ Params: { id: string } }>(
    '/:id/campanias',
    {
      preHandler: [app.authenticate],
      schema: {
        tags: ['Campanias'],
        summary: 'Listar historial de campañas de una parcela (US-04)',
        security: [{ bearerAuth: [] }],
      },
    },
    // Dueño o técnico extensionista asociado (US-11)
    async (request, reply) =>
      relayParcelas(reply, () => listarCampanias(request.params.id, request.user.id, request.user.rol)),
  );

  // POST /api/parcelas/:id/campanias - Registrar un cultivo en una campaña
  app.post<{
    Params: { id: string };
    Body: { cultivo: string; campania: string; rindeReal?: number; observaciones?: string };
  }>(
    '/:id/campanias',
    {
      preHandler: [app.authenticate],
      schema: {
        tags: ['Campanias'],
        summary: 'Registrar cultivo en una campaña agrícola (US-04)',
        security: [{ bearerAuth: [] }],
        body: {
          type: 'object',
          required: ['cultivo', 'campania'],
          properties: {
            cultivo: { type: 'string', minLength: 1 },
            campania: { type: 'string', minLength: 4 }, // ej: "2024/2025" o "2024"
            rindeReal: { type: 'number' },
            observaciones: { type: 'string' },
          },
        },
      },
    },
    // Solo el dueño puede modificar campañas (el servicio lo valida con el userId del token)
    async (request, reply) => {
      const { cultivo, campania, rindeReal, observaciones } = request.body;
      return relayParcelas(reply, () =>
        crearCampania(request.params.id, { userId: request.user.id, cultivo, campania, rindeReal, observaciones }),
      );
    },
  );

  // PUT /api/parcelas/:id/campanias/:campaniaId - Editar registro de campaña
  app.put<{
    Params: { id: string; campaniaId: string };
    Body: { cultivo?: string; campania?: string; rindeReal?: number; observaciones?: string };
  }>(
    '/:id/campanias/:campaniaId',
    {
      preHandler: [app.authenticate],
      schema: {
        tags: ['Campanias'],
        summary: 'Editar registro histórico de campaña (US-04)',
        security: [{ bearerAuth: [] }],
      },
    },
    async (request, reply) => {
      const { id: parcelaId, campaniaId } = request.params;
      const { cultivo, campania, rindeReal, observaciones } = request.body;
      return relayParcelas(reply, () =>
        editarCampania(parcelaId, campaniaId, {
          userId: request.user.id,
          cultivo,
          campania,
          rindeReal,
          observaciones,
        }),
      );
    },
  );

  // DELETE /api/parcelas/:id/campanias/:campaniaId - Eliminar registro de campaña
  app.delete<{
    Params: { id: string; campaniaId: string };
  }>(
    '/:id/campanias/:campaniaId',
    {
      preHandler: [app.authenticate],
      schema: {
        tags: ['Campanias'],
        summary: 'Eliminar registro histórico de campaña (US-04)',
        security: [{ bearerAuth: [] }],
      },
    },
    async (request, reply) =>
      relayParcelas(reply, () =>
        eliminarCampania(request.params.id, request.params.campaniaId, request.user.id),
      ),
  );
};
