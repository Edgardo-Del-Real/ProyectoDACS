import type { FastifyPluginAsync } from 'fastify';
import type {
  ListaParcelaIdsResponse,
  ParcelaConUsuarioInterna,
  ParcelasLoteInternalRequest,
  ParcelasLoteResponse,
} from '@proyectodacs/contratos';
import { prisma } from '../db.js';

const errorSchema = {
  type: 'object',
  properties: { error: { type: 'string' } },
};

/**
 * Service-to-service reads for the agro service (alertas worker, clima). Unlike the BFF-facing
 * endpoints they are not scoped to a user: the agro worker sweeps every parcela on a schedule and
 * the BFF has already checked the access of the requests that reach agro.
 */
export const internosRoutes: FastifyPluginAsync = async (app) => {
  // GET /internos/parcelas?userId=&parcelaId= - Ids de parcelas (sin filtros: todas)
  app.get<{ Querystring: { userId?: string; parcelaId?: string } }>(
    '/parcelas',
    {
      schema: {
        tags: ['Internos'],
        summary: 'Listar ids de parcelas, opcionalmente de un usuario o una parcela puntual',
        querystring: {
          type: 'object',
          properties: { userId: { type: 'string' }, parcelaId: { type: 'string' } },
        },
      },
    },
    async (request): Promise<ListaParcelaIdsResponse> => {
      const { userId, parcelaId } = request.query;
      const parcelas = await prisma.parcela.findMany({
        where: {
          ...(userId ? { userId } : {}),
          ...(parcelaId ? { id: parcelaId } : {}),
        },
        select: { id: true },
      });
      return { parcelas };
    },
  );

  // POST /internos/parcelas/lote - Nombre y hectáreas de varias parcelas
  app.post<{ Body: ParcelasLoteInternalRequest }>(
    '/parcelas/lote',
    {
      schema: {
        tags: ['Internos'],
        summary: 'Obtener id, nombre y hectáreas de un conjunto de parcelas',
        body: {
          type: 'object',
          required: ['ids'],
          properties: { ids: { type: 'array', items: { type: 'string' } } },
        },
      },
    },
    async (request): Promise<ParcelasLoteResponse> => {
      const ids = [...new Set(request.body.ids)];
      if (ids.length === 0) return { parcelas: [] };
      const parcelas = await prisma.parcela.findMany({
        where: { id: { in: ids } },
        select: { id: true, nombre: true, hectareas: true },
      });
      return { parcelas };
    },
  );

  // GET /internos/parcelas/:id - Parcela con su titular (email para las alertas)
  app.get<{ Params: { id: string } }>(
    '/parcelas/:id',
    {
      schema: {
        tags: ['Internos'],
        summary: 'Obtener una parcela con su polígono y los datos de contacto de su titular',
        params: {
          type: 'object',
          required: ['id'],
          properties: { id: { type: 'string', minLength: 1 } },
        },
        response: { 404: errorSchema },
      },
    },
    async (request, reply) => {
      const parcela = await prisma.parcela.findUnique({
        where: { id: request.params.id },
        include: {
          usuario: { select: { id: true, email: true, nombre: true } },
        },
      });
      if (!parcela) {
        return reply.code(404).send({ error: 'Parcela no encontrada' });
      }

      const { usuario, id, userId, nombre, hectareas, poligono } = parcela;
      const respuesta: ParcelaConUsuarioInterna = {
        parcela: { id, userId, nombre, hectareas, poligono },
        usuario,
      };
      return respuesta;
    },
  );
};
