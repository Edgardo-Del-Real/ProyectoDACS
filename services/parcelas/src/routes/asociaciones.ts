import type { FastifyPluginAsync } from 'fastify';
import type {
  ProductorAsociadoInterno,
  TecnicoAsociadoInterno,
  VincularTecnicoInternalRequest,
} from '@proyectodacs/contratos';
import { prisma } from '../db.js';

const errorSchema = {
  type: 'object',
  properties: { error: { type: 'string' } },
};

const idSchema = { type: 'string', minLength: 1 } as const;

/**
 * Productor <-> técnico links (US-11, "Opción A": the productor grants the access). The BFF checks
 * the caller's role where the public route requires it and sends the ids it took from the token.
 */
export const asociacionesRoutes: FastifyPluginAsync = async (app) => {
  // POST /asociaciones - El productor otorga acceso a un técnico (por correo)
  app.post<{ Body: VincularTecnicoInternalRequest }>(
    '/',
    {
      schema: {
        tags: ['Asociaciones'],
        summary: 'Vincular a un técnico extensionista con el productor (US-11)',
        body: {
          type: 'object',
          required: ['productorId', 'email'],
          properties: { productorId: idSchema, email: { type: 'string', minLength: 1 } },
        },
        response: { 400: errorSchema, 404: errorSchema },
      },
    },
    async (request, reply) => {
      const { productorId, email } = request.body;

      // Respuesta uniforme anti-enumeración: tanto si el email no existe como si no es TECNICO
      const tecnico = await prisma.usuario.findFirst({
        where: {
          email: email.toLowerCase().trim(),
          rol: 'TECNICO',
        },
        select: { id: true, nombre: true, email: true, rol: true },
      });

      if (!tecnico) {
        return reply.code(404).send({
          error: 'No se encontró un técnico extensionista registrado con ese correo electrónico',
        });
      }

      if (tecnico.id === productorId) {
        return reply.code(400).send({
          error: 'No podés asignarte a vos mismo como asesor técnico',
        });
      }

      const existente = await prisma.asociacionProductor.findUnique({
        where: {
          tecnicoId_productorId: {
            tecnicoId: tecnico.id,
            productorId,
          },
        },
      });

      if (existente) {
        return reply.code(200).send({
          mensaje: 'El técnico ya tiene acceso autorizado a tus parcelas',
          asociacionId: existente.id,
          tecnico: {
            id: tecnico.id,
            nombre: tecnico.nombre,
            email: tecnico.email,
          },
        });
      }

      const nueva = await prisma.asociacionProductor.create({
        data: {
          tecnicoId: tecnico.id,
          productorId,
        },
      });

      return reply.code(201).send({
        mensaje: 'Técnico extensionista vinculado con éxito',
        asociacionId: nueva.id,
        tecnico: {
          id: tecnico.id,
          nombre: tecnico.nombre,
          email: tecnico.email,
        },
      });
    },
  );

  // GET /asociaciones/productor/:productorId/tecnicos - Técnicos autorizados por el productor
  app.get<{ Params: { productorId: string } }>(
    '/productor/:productorId/tecnicos',
    {
      schema: {
        tags: ['Asociaciones'],
        summary: 'Listar los técnicos autorizados por un productor',
        params: { type: 'object', required: ['productorId'], properties: { productorId: idSchema } },
      },
    },
    async (request) => {
      const asociaciones = await prisma.asociacionProductor.findMany({
        where: { productorId: request.params.productorId },
        include: {
          tecnico: {
            select: {
              id: true,
              nombre: true,
              email: true,
              rol: true,
            },
          },
        },
        orderBy: { createdAt: 'desc' },
      });

      return asociaciones.map(
        (a): TecnicoAsociadoInterno => ({
          asociacionId: a.id,
          fechaAsociacion: a.createdAt.toISOString(),
          tecnico: a.tecnico,
        }),
      );
    },
  );

  // DELETE /asociaciones/productor/:productorId/tecnicos/:tecnicoId - El productor revoca el acceso
  app.delete<{ Params: { productorId: string; tecnicoId: string } }>(
    '/productor/:productorId/tecnicos/:tecnicoId',
    {
      schema: {
        tags: ['Asociaciones'],
        summary: 'Revocar el acceso de un técnico (lo hace el productor)',
        params: {
          type: 'object',
          required: ['productorId', 'tecnicoId'],
          properties: { productorId: idSchema, tecnicoId: { type: 'string' } },
        },
        response: { 404: errorSchema },
      },
    },
    async (request, reply) => {
      const { productorId, tecnicoId } = request.params;
      return eliminarAsociacion(reply, tecnicoId, productorId, 'Acceso técnico revocado con éxito');
    },
  );

  // GET /asociaciones/tecnico/:tecnicoId/productores - Productores que autorizaron al técnico
  app.get<{ Params: { tecnicoId: string } }>(
    '/tecnico/:tecnicoId/productores',
    {
      schema: {
        tags: ['Asociaciones'],
        summary: 'Listar los productores que otorgaron acceso a un técnico, con sus parcelas',
        params: { type: 'object', required: ['tecnicoId'], properties: { tecnicoId: idSchema } },
      },
    },
    async (request) => {
      const asociaciones = await prisma.asociacionProductor.findMany({
        where: { tecnicoId: request.params.tecnicoId },
        include: {
          productor: {
            select: {
              id: true,
              nombre: true,
              email: true,
              rol: true,
              parcelas: {
                select: {
                  id: true,
                  nombre: true,
                  hectareas: true,
                  createdAt: true,
                },
                orderBy: { createdAt: 'desc' },
              },
            },
          },
        },
        orderBy: { createdAt: 'desc' },
      });

      return asociaciones.map(
        (a): ProductorAsociadoInterno => ({
          asociacionId: a.id,
          fechaAsociacion: a.createdAt.toISOString(),
          productor: {
            ...a.productor,
            parcelas: a.productor.parcelas.map((p) => ({ ...p, createdAt: p.createdAt.toISOString() })),
          },
        }),
      );
    },
  );

  // DELETE /asociaciones/tecnico/:tecnicoId/productores/:productorId - El técnico se desvincula
  app.delete<{ Params: { tecnicoId: string; productorId: string } }>(
    '/tecnico/:tecnicoId/productores/:productorId',
    {
      schema: {
        tags: ['Asociaciones'],
        summary: 'Desvincular a un técnico de un productor (lo hace el técnico)',
        params: {
          type: 'object',
          required: ['tecnicoId', 'productorId'],
          properties: { tecnicoId: idSchema, productorId: { type: 'string' } },
        },
        response: { 404: errorSchema },
      },
    },
    async (request, reply) => {
      const { tecnicoId, productorId } = request.params;
      return eliminarAsociacion(reply, tecnicoId, productorId, 'Productor desvinculado con éxito');
    },
  );
};

async function eliminarAsociacion(
  reply: { code: (n: number) => { send: (b: unknown) => unknown } },
  tecnicoId: string,
  productorId: string,
  mensaje: string,
) {
  const asociacion = await prisma.asociacionProductor.findUnique({
    where: {
      tecnicoId_productorId: {
        tecnicoId,
        productorId,
      },
    },
  });

  if (!asociacion) {
    return reply.code(404).send({ error: 'Asociación no encontrada' });
  }

  await prisma.asociacionProductor.delete({
    where: { id: asociacion.id },
  });

  return { ok: true, mensaje };
}
