import type { FastifyPluginAsync } from 'fastify';
import type {
  ContextoRecomendacionResponse,
  ContextoRotacionResponse,
  ContextoSimulacionResponse,
  DatosParcelaInformeResponse,
  ParcelaPropiaResponse,
  RegistroCampaniaInternal,
} from '@proyectodacs/contratos';
import { prisma } from '../db.js';
import { buscarParcelaConAcceso } from '../services/acceso-parcela.js';

const errorSchema = {
  type: 'object',
  properties: { error: { type: 'string' } },
};

const params = {
  type: 'object',
  required: ['id'],
  properties: { id: { type: 'string', minLength: 1 } },
} as const;

const ownerQuery = {
  type: 'object',
  required: ['userId'],
  properties: { userId: { type: 'string', minLength: 1 } },
} as const;

const accessQuery = {
  type: 'object',
  required: ['userId', 'rol'],
  properties: { userId: { type: 'string', minLength: 1 }, rol: { type: 'string' } },
} as const;

const NO_ENCONTRADA = { error: 'Parcela no encontrada' };

function aRegistros(
  filas: Array<{ campania: string; cultivo: string; createdAt: Date }>,
): RegistroCampaniaInternal[] {
  return filas.map((f) => ({
    campania: f.campania,
    cultivo: f.cultivo,
    createdAt: f.createdAt.toISOString(),
  }));
}

/**
 * Per-use-case reads for the BFF. Each endpoint applies the ownership rule of the BFF route that
 * calls it (owner only, or owner / associated técnico) and returns exactly the data that route
 * composes with the agro and mercado services. The rule is enforced here with the `userId` / `rol`
 * the BFF took from the validated token, so a missing check on the BFF side cannot leak a parcela.
 */
export const contextosRoutes: FastifyPluginAsync = async (app) => {
  // GET /parcelas/:id/propia?userId= - Parcela del usuario (solo dueño)
  app.get<{ Params: { id: string }; Querystring: { userId: string } }>(
    '/:id/propia',
    {
      schema: {
        tags: ['Contextos'],
        summary: 'Comprobar que la parcela es del usuario (solo dueño) y devolver id, nombre y hectáreas',
        params,
        querystring: ownerQuery,
        response: { 404: errorSchema },
      },
    },
    async (request, reply) => {
      const parcela = await prisma.parcela.findFirst({
        where: { id: request.params.id, userId: request.query.userId },
        select: { id: true, nombre: true, hectareas: true },
      });
      if (!parcela) {
        return reply.code(404).send(NO_ENCONTRADA);
      }
      return parcela satisfies ParcelaPropiaResponse;
    },
  );

  // GET /parcelas/:id/contexto-rotacion?userId=&rol= - Dueño o técnico asociado
  app.get<{ Params: { id: string }; Querystring: { userId: string; rol: string } }>(
    '/:id/contexto-rotacion',
    {
      schema: {
        tags: ['Contextos'],
        summary: 'Parcela (dueño o técnico asociado) y registros de campañas para el plan de rotación',
        params,
        querystring: accessQuery,
        response: { 404: errorSchema },
      },
    },
    async (request, reply) => {
      const parcelaId = request.params.id;
      const parcela = await buscarParcelaConAcceso(parcelaId, request.query.userId, request.query.rol);
      if (!parcela) {
        return reply.code(404).send(NO_ENCONTRADA);
      }

      const registros = await prisma.campaniaCultivo.findMany({
        where: { parcelaId },
        select: { campania: true, cultivo: true, createdAt: true },
      });

      const contexto: ContextoRotacionResponse = {
        parcela: { id: parcela.id, nombre: parcela.nombre },
        registros: aRegistros(registros),
      };
      return contexto;
    },
  );

  // GET /parcelas/:id/contexto-recomendacion?userId= - Solo dueño
  app.get<{ Params: { id: string }; Querystring: { userId: string } }>(
    '/:id/contexto-recomendacion',
    {
      schema: {
        tags: ['Contextos'],
        summary: 'Parcela del usuario (solo dueño) y su historial de cultivos para la recomendación',
        params,
        querystring: ownerQuery,
        response: { 404: errorSchema },
      },
    },
    async (request, reply) => {
      const parcelaId = request.params.id;
      const parcela = await prisma.parcela.findFirst({
        where: { id: parcelaId, userId: request.query.userId },
        select: { id: true, nombre: true },
      });
      if (!parcela) {
        return reply.code(404).send(NO_ENCONTRADA);
      }

      const historial = await prisma.campaniaCultivo.findMany({
        where: { parcelaId },
        select: { cultivo: true, campania: true },
      });

      const contexto: ContextoRecomendacionResponse = { parcela, historial };
      return contexto;
    },
  );

  // GET /parcelas/:id/contexto-simulacion?userId= - Solo dueño
  app.get<{ Params: { id: string }; Querystring: { userId: string } }>(
    '/:id/contexto-simulacion',
    {
      schema: {
        tags: ['Contextos'],
        summary: 'Parcela del usuario (solo dueño) y rindes reales históricos para la simulación',
        params,
        querystring: ownerQuery,
        response: { 404: errorSchema },
      },
    },
    async (request, reply) => {
      const parcela = await prisma.parcela.findFirst({
        where: { id: request.params.id, userId: request.query.userId },
        select: { id: true, nombre: true, hectareas: true },
      });
      if (!parcela) {
        return reply.code(404).send(NO_ENCONTRADA);
      }

      const campaniasConRinde = await prisma.campaniaCultivo.findMany({
        where: { parcelaId: parcela.id, rindeReal: { not: null } },
        select: { cultivo: true, rindeReal: true },
      });

      const contexto: ContextoSimulacionResponse = {
        parcela,
        rindesHistoricos: campaniasConRinde.flatMap((c) =>
          c.rindeReal === null ? [] : [{ cultivo: c.cultivo, rindeReal: c.rindeReal }],
        ),
      };
      return contexto;
    },
  );

  // GET /parcelas/:id/datos-informe?userId=&rol= - Dueño o técnico asociado
  app.get<{ Params: { id: string }; Querystring: { userId: string; rol: string } }>(
    '/:id/datos-informe',
    {
      schema: {
        tags: ['Contextos'],
        summary: 'Parcela, productor titular y campañas para el informe técnico (US-11)',
        params,
        querystring: accessQuery,
        response: { 404: errorSchema },
      },
    },
    async (request, reply) => {
      const acceso = await buscarParcelaConAcceso(request.params.id, request.query.userId, request.query.rol);
      if (!acceso) {
        return reply.code(404).send(NO_ENCONTRADA);
      }

      const parcela = await prisma.parcela.findUnique({
        where: { id: acceso.id },
        include: {
          usuario: { select: { id: true, nombre: true, email: true, rol: true } },
          campanias: { orderBy: { campania: 'desc' } },
        },
      });
      if (!parcela) {
        return reply.code(404).send(NO_ENCONTRADA);
      }

      const { usuario, campanias, ...fila } = parcela;
      const datos: DatosParcelaInformeResponse = {
        parcela: {
          ...fila,
          createdAt: fila.createdAt.toISOString(),
          updatedAt: fila.updatedAt.toISOString(),
        },
        usuario,
        campanias: aRegistros(campanias),
      };
      return datos;
    },
  );
};
