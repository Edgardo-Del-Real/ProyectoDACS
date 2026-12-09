import type { FastifyPluginAsync } from 'fastify';
import type { Prisma } from '../generated/prisma/client.js';
import { prisma } from '../db.js';
import { buscarParcelaConAcceso } from '../services/acceso-parcela.js';
import { MAX_HECTAREAS_PARCELA, calcularHectareas, validarPoligono } from '../services/geometria.js';

const errorSchema = {
  type: 'object',
  properties: { error: { type: 'string' } },
};

const idSchema = { type: 'string', minLength: 1 } as const;

const parcelaParams = {
  type: 'object',
  required: ['id'],
  properties: { id: { type: 'string' } },
} as const;

const campaniaParams = {
  type: 'object',
  required: ['id', 'campaniaId'],
  properties: { id: { type: 'string' }, campaniaId: { type: 'string' } },
} as const;

const ownerQuery = {
  type: 'object',
  required: ['userId'],
  properties: { userId: idSchema },
} as const;

const accessQuery = {
  type: 'object',
  required: ['userId', 'rol'],
  properties: { userId: idSchema, rol: { type: 'string' } },
} as const;

interface CrearParcelaBody {
  userId: string;
  nombre: string;
  poligono: unknown;
}

interface CampaniaBody {
  userId: string;
  cultivo: string;
  campania: string;
  rindeReal?: number;
  observaciones?: string;
}

interface EditarCampaniaBody {
  userId: string;
  cultivo?: string;
  campania?: string;
  rindeReal?: number;
  observaciones?: string;
}

/**
 * Parcelas CRUD and campañas CRUD. The BFF already validated the user token and sends `userId`
 * (and `rol` where an associated técnico may read); each handler applies the ownership rules.
 * "Not found" and "not yours" are indistinguishable on purpose (anti-enumeration: always 404).
 */
export const parcelasRoutes: FastifyPluginAsync = async (app) => {
  // POST /parcelas - Crear nueva parcela (US-01)
  app.post<{ Body: CrearParcelaBody }>(
    '/',
    {
      schema: {
        tags: ['Parcelas'],
        summary: 'Crear parcela del usuario: valida la geometría y recalcula las hectáreas (US-01)',
        body: {
          type: 'object',
          required: ['userId', 'nombre', 'poligono'],
          properties: {
            userId: idSchema,
            nombre: { type: 'string' },
            poligono: { type: 'object' },
          },
        },
      },
    },
    async (request, reply) => {
      const { userId, nombre, poligono } = request.body;

      const validacion = validarPoligono(poligono);
      if (!validacion.valido) {
        return reply.code(400).send({
          error: 'Geometría inválida',
          message: validacion.error,
        });
      }

      // El área se recalcula server-side (geodésico con turf.js): el valor que envíe el cliente
      // no es confiable y el BFF ni siquiera lo reenvía.
      const hectareas = calcularHectareas(validacion.data);
      if (!Number.isFinite(hectareas) || hectareas <= 0) {
        return reply.code(400).send({
          error: 'Geometría inválida',
          message: 'El polígono no tiene un área válida',
        });
      }
      if (hectareas > MAX_HECTAREAS_PARCELA) {
        return reply.code(400).send({
          error: 'Área excedida',
          message: `El polígono supera el máximo de ${MAX_HECTAREAS_PARCELA.toLocaleString('es-AR')} ha por parcela (ingresó ${Math.round(hectareas).toLocaleString('es-AR')} ha). Delimitá una parcela más chica o dividí el campo.`,
        });
      }

      try {
        const parcela = await prisma.parcela.create({
          data: {
            nombre,
            poligono: validacion.data as unknown as Prisma.InputJsonValue,
            hectareas,
            userId,
          },
        });

        return reply.code(201).send(parcela);
      } catch (err) {
        app.log.error(err);
        return reply.code(500).send({
          error: 'Error al crear la parcela',
          message: 'No se pudo guardar la parcela',
        });
      }
    },
  );

  // GET /parcelas?userId= - Listar parcelas del usuario
  app.get<{ Querystring: { userId: string } }>(
    '/',
    {
      schema: {
        tags: ['Parcelas'],
        summary: 'Listar las parcelas de un usuario, más recientes primero',
        querystring: ownerQuery,
      },
    },
    async (request) => {
      return prisma.parcela.findMany({
        where: { userId: request.query.userId },
        orderBy: { createdAt: 'desc' },
      });
    },
  );

  // GET /parcelas/:id?userId=&rol= - Parcela si el usuario es dueño o técnico asociado (US-11)
  app.get<{ Params: { id: string }; Querystring: { userId: string; rol: string } }>(
    '/:id',
    {
      schema: {
        tags: ['Parcelas'],
        summary: 'Obtener una parcela con control de acceso (dueño o técnico asociado)',
        params: parcelaParams,
        querystring: accessQuery,
        response: { 404: errorSchema },
      },
    },
    async (request, reply) => {
      const { userId, rol } = request.query;
      const parcela = await buscarParcelaConAcceso(request.params.id, userId, rol);

      if (!parcela) {
        return reply.code(404).send({ error: 'Parcela no encontrada' });
      }
      return parcela;
    },
  );

  // PUT /parcelas/:id - Renombrar (solo el dueño)
  app.put<{ Params: { id: string }; Body: { userId: string; nombre: string } }>(
    '/:id',
    {
      schema: {
        tags: ['Parcelas'],
        summary: 'Actualizar el nombre de una parcela (solo el dueño)',
        params: parcelaParams,
        body: {
          type: 'object',
          required: ['userId', 'nombre'],
          properties: {
            userId: idSchema,
            nombre: { type: 'string', minLength: 1, maxLength: 120 },
          },
        },
        response: { 400: errorSchema, 404: errorSchema },
      },
    },
    async (request, reply) => {
      const { userId } = request.body;
      const { id } = request.params;
      const nombreNormalizado = request.body.nombre.trim();

      if (nombreNormalizado.length === 0) {
        return reply.code(400).send({ error: 'El nombre de la parcela no puede estar vacío' });
      }

      const parcelaExistente = await prisma.parcela.findFirst({
        where: { id, userId },
      });

      if (!parcelaExistente) {
        return reply.code(404).send({ error: 'Parcela no encontrada' });
      }

      // Se actualiza con el mismo filtro de ownership para no depender del chequeo previo
      // (evita una carrera entre el findFirst y el update).
      const { count } = await prisma.parcela.updateMany({
        where: { id, userId },
        data: { nombre: nombreNormalizado },
      });

      if (count === 0) {
        return reply.code(404).send({ error: 'Parcela no encontrada' });
      }

      const parcelaActualizada = await prisma.parcela.findUnique({
        where: { id },
        select: {
          id: true,
          nombre: true,
          poligono: true,
          hectareas: true,
          createdAt: true,
        },
      });

      return reply.code(200).send(parcelaActualizada);
    },
  );

  // DELETE /parcelas/:id?userId= - Eliminar (solo el dueño; campañas en cascada)
  app.delete<{ Params: { id: string }; Querystring: { userId: string } }>(
    '/:id',
    {
      schema: {
        tags: ['Parcelas'],
        summary: 'Eliminar una parcela del usuario (y sus campañas en cascada)',
        params: parcelaParams,
        querystring: ownerQuery,
        response: { 404: errorSchema },
      },
    },
    async (request, reply) => {
      // `deleteMany` aplica ownership en la misma operación: si el filtro no matchea no borra
      // nada y se responde 404 sin revelar si existe.
      const { count } = await prisma.parcela.deleteMany({
        where: { id: request.params.id, userId: request.query.userId },
      });

      if (count === 0) {
        return reply.code(404).send({ error: 'Parcela no encontrada' });
      }

      return reply.code(204).send();
    },
  );

  // --- US-04: Historial de campañas de la parcela ---

  // GET /parcelas/:id/campanias?userId=&rol= - Dueño o técnico asociado (US-11)
  app.get<{ Params: { id: string }; Querystring: { userId: string; rol: string } }>(
    '/:id/campanias',
    {
      schema: {
        tags: ['Campanias'],
        summary: 'Listar el historial de campañas de una parcela (US-04)',
        params: parcelaParams,
        querystring: accessQuery,
        response: { 404: errorSchema },
      },
    },
    async (request, reply) => {
      const parcelaId = request.params.id;
      const { userId, rol } = request.query;

      const parcela = await buscarParcelaConAcceso(parcelaId, userId, rol);
      if (!parcela) {
        return reply.code(404).send({ error: 'Parcela no encontrada' });
      }

      return prisma.campaniaCultivo.findMany({
        where: { parcelaId },
        orderBy: { campania: 'desc' },
      });
    },
  );

  // POST /parcelas/:id/campanias - Registrar un cultivo (solo el dueño)
  app.post<{ Params: { id: string }; Body: CampaniaBody }>(
    '/:id/campanias',
    {
      schema: {
        tags: ['Campanias'],
        summary: 'Registrar un cultivo en una campaña agrícola (solo el dueño, US-04)',
        params: parcelaParams,
        body: {
          type: 'object',
          required: ['userId', 'cultivo', 'campania'],
          properties: {
            userId: idSchema,
            cultivo: { type: 'string', minLength: 1 },
            campania: { type: 'string', minLength: 4 }, // ej: "2024/2025" o "2024"
            rindeReal: { type: 'number' },
            observaciones: { type: 'string' },
          },
        },
        response: { 404: errorSchema },
      },
    },
    async (request, reply) => {
      const parcelaId = request.params.id;
      const { userId, cultivo, campania, rindeReal, observaciones } = request.body;

      // Solo el dueño puede modificar campañas
      const parcela = await prisma.parcela.findFirst({
        where: { id: parcelaId, userId },
      });

      if (!parcela) {
        return reply.code(404).send({ error: 'Parcela no encontrada' });
      }

      const nuevaCampania = await prisma.campaniaCultivo.create({
        data: {
          parcelaId,
          cultivo: cultivo.trim(),
          campania: campania.trim(),
          rindeReal: rindeReal ?? null,
          observaciones: observaciones?.trim() || null,
        },
      });

      return reply.code(201).send(nuevaCampania);
    },
  );

  // PUT /parcelas/:id/campanias/:campaniaId - Editar (solo el dueño). Sin schema de body a
  // propósito: los campos se pasan tal cual los envía el BFF (p. ej. `rindeReal: null`).
  app.put<{ Params: { id: string; campaniaId: string }; Body: EditarCampaniaBody }>(
    '/:id/campanias/:campaniaId',
    {
      schema: {
        tags: ['Campanias'],
        summary: 'Editar un registro histórico de campaña (solo el dueño, US-04)',
        params: campaniaParams,
        response: { 404: errorSchema },
      },
    },
    async (request, reply) => {
      const { id: parcelaId, campaniaId } = request.params;
      const { userId, cultivo, campania, rindeReal, observaciones } = request.body;

      const parcela = await prisma.parcela.findFirst({
        where: { id: parcelaId, userId },
      });

      if (!parcela) {
        return reply.code(404).send({ error: 'Parcela no encontrada' });
      }

      // La campaña debe pertenecer a la parcela
      const campaniaExistente = await prisma.campaniaCultivo.findFirst({
        where: { id: campaniaId, parcelaId },
      });

      if (!campaniaExistente) {
        return reply.code(404).send({ error: 'Campaña no encontrada' });
      }

      const campaniaActualizada = await prisma.campaniaCultivo.update({
        where: { id: campaniaId },
        data: {
          ...(cultivo && { cultivo: cultivo.trim() }),
          ...(campania && { campania: campania.trim() }),
          ...(rindeReal !== undefined && { rindeReal }),
          ...(observaciones !== undefined && { observaciones: observaciones.trim() || null }),
        },
      });

      return reply.code(200).send(campaniaActualizada);
    },
  );

  // DELETE /parcelas/:id/campanias/:campaniaId?userId= - Eliminar (solo el dueño)
  app.delete<{ Params: { id: string; campaniaId: string }; Querystring: { userId: string } }>(
    '/:id/campanias/:campaniaId',
    {
      schema: {
        tags: ['Campanias'],
        summary: 'Eliminar un registro histórico de campaña (solo el dueño, US-04)',
        params: campaniaParams,
        querystring: ownerQuery,
        response: { 404: errorSchema },
      },
    },
    async (request, reply) => {
      const { id: parcelaId, campaniaId } = request.params;
      const { userId } = request.query;

      const parcela = await prisma.parcela.findFirst({
        where: { id: parcelaId, userId },
      });

      if (!parcela) {
        return reply.code(404).send({ error: 'Parcela no encontrada' });
      }

      const campaniaExistente = await prisma.campaniaCultivo.findFirst({
        where: { id: campaniaId, parcelaId },
      });

      if (!campaniaExistente) {
        return reply.code(404).send({ error: 'Campaña no encontrada' });
      }

      await prisma.campaniaCultivo.delete({
        where: { id: campaniaId },
      });

      return reply.code(200).send({ message: 'Campaña eliminada correctamente' });
    },
  );
};
