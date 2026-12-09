import type { FastifyPluginAsync } from 'fastify';
import type { PreciosRecientesResponse, UltimoPrecioCultivoResponse } from '@proyectodacs/contratos';
import {
  obtenerPreciosRecientesPorCultivo,
  obtenerUltimoPrecioCultivo,
} from '../services/mercado.js';

/**
 * Internal price lookups for other BFF features (recommendation, PDF report).
 * They replace the direct reads of the `Precio` table that lived in the BFF.
 */
export const preciosRoutes: FastifyPluginAsync = async (app) => {
  // GET /precios/ultimo?cultivo= — latest price for a crop, spot first (US-08)
  app.get<{ Querystring: { cultivo: string } }>(
    '/ultimo',
    {
      schema: {
        tags: ['Precios'],
        summary: 'Último precio de un cultivo, priorizando la posición DISPONIBLE',
        querystring: {
          type: 'object',
          required: ['cultivo'],
          properties: { cultivo: { type: 'string', minLength: 1, maxLength: 80 } },
        },
      },
    },
    async (request): Promise<UltimoPrecioCultivoResponse> => {
      const precio = await obtenerUltimoPrecioCultivo(request.query.cultivo);
      return {
        precio: precio
          ? { valor: precio.valor, fecha: precio.fecha.toISOString(), moneda: precio.moneda }
          : null,
      };
    },
  );

  // GET /precios/recientes?cultivo=a&cultivo=b — latest row per exact crop name (US-11)
  app.get<{ Querystring: { cultivo: string[] } }>(
    '/recientes',
    {
      schema: {
        tags: ['Precios'],
        summary: 'Última cotización guardada por cultivo (nombre exacto), para el informe PDF',
        querystring: {
          type: 'object',
          required: ['cultivo'],
          properties: {
            cultivo: {
              type: 'array',
              minItems: 1,
              maxItems: 50,
              items: { type: 'string', minLength: 1, maxLength: 80 },
            },
          },
        },
      },
    },
    async (request): Promise<PreciosRecientesResponse> => {
      const filas = await obtenerPreciosRecientesPorCultivo(request.query.cultivo);
      return {
        precios: filas.map((f) => ({
          cultivo: f.cultivo,
          posicion: f.posicion,
          valor: f.valor,
          fuente: f.fuente,
          fecha: f.fecha.toISOString(),
        })),
      };
    },
  );
};
