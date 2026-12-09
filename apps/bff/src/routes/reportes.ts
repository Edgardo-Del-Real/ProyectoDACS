import type { FastifyPluginAsync } from 'fastify';
import {
  desvincularProductor,
  listarProductoresDelTecnico,
  listarTecnicosDelProductor,
  relayParcelas,
  responderErrorParcelas,
  revocarTecnico,
  vincularTecnico,
} from '../clients/parcelas.js';
import { buscarParcelaConAcceso } from '../services/acceso-parcela.js';
import {
  InformePdfService,
  recopilarDatosInforme,
} from '../services/reportes/informe-pdf.js';

const errorSchema = {
  type: 'object',
  properties: { error: { type: 'string' } },
};

export const reportesRoutes: FastifyPluginAsync = async (app) => {
  // GET /api/parcelas/:id/informe-pdf - Descargar informe técnico en PDF (US-11)
  app.get<{ Params: { id: string } }>(
    '/parcelas/:id/informe-pdf',
    {
      schema: {
        tags: ['Reportes'],
        summary: 'Descargar informe técnico agronómico en PDF con planificación y proyecciones (US-11)',
        description:
          'Genera y descarga un documento PDF con los datos agronómicos, rotación plurianual, clima y cotizaciones de la parcela. Anti-enumeración: responde 404 si la parcela no existe o el usuario no tiene acceso autorizado.',
        security: [{ bearerAuth: [] }],
        params: {
          type: 'object',
          required: ['id'],
          properties: { id: { type: 'string', minLength: 1 } },
        },
        response: {
          401: errorSchema,
          404: errorSchema,
          500: errorSchema,
        },
      },
      preHandler: [app.authenticate],
    },
    async (request, reply) => {
      const parcelaId = request.params.id;
      const usuario = {
        id: request.user.id,
        email: request.user.email,
        nombre: (request.user as { nombre?: string }).nombre,
        rol: request.user.rol,
      };

      try {
        // Criterio 3 (Anti-enumeración): Solo dueño o técnico con acceso otorgado por el productor
        const parcela = await buscarParcelaConAcceso(parcelaId, usuario.id, usuario.rol);

        if (!parcela) {
          return reply.code(404).send({ error: 'Parcela no encontrada' });
        }

        // Criterios 1 y 2: Generar PDF con planificación y proyecciones
        const pdfBuffer = await InformePdfService.generarPdf(usuario, parcelaId);

        const nombreLimpio = parcela.nombre
          ? parcela.nombre
            .toLowerCase()
            .replace(/[^a-z0-9_-]/g, '_')
            .replace(/_+/g, '_')
          : 'parcela';

        const filename = `informe-${nombreLimpio}-${parcelaId.substring(0, 6)}.pdf`;

        return reply
          .header('Content-Type', 'application/pdf')
          .header('Content-Disposition', `attachment; filename="${filename}"`)
          .header('Content-Length', pdfBuffer.length)
          .send(pdfBuffer);
      } catch (error) {
        request.log.error({ err: error, parcelaId }, 'Error al generar informe PDF de la parcela');
        const respondido = responderErrorParcelas(reply, error);
        if (respondido) return respondido;
        return reply.code(500).send({
          error: 'Error interno al generar el informe técnico en PDF',
        });
      }
    },
  );

  // GET /api/parcelas/:id/informe - Consultar datos estructurados del informe en JSON (US-11)
  app.get<{ Params: { id: string } }>(
    '/parcelas/:id/informe',
    {
      schema: {
        tags: ['Reportes'],
        summary: 'Obtener datos consolidados del informe agronómico en JSON (US-11)',
        description:
          'Devuelve la información estructurada que nutre el informe PDF. Anti-enumeración: responde 404 si la parcela no existe o no tiene acceso.',
        security: [{ bearerAuth: [] }],
        params: {
          type: 'object',
          required: ['id'],
          properties: { id: { type: 'string', minLength: 1 } },
        },
        response: {
          401: errorSchema,
          404: errorSchema,
          500: errorSchema,
        },
      },
      preHandler: [app.authenticate],
    },
    async (request, reply) => {
      const parcelaId = request.params.id;
      const usuario = {
        id: request.user.id,
        email: request.user.email,
        nombre: (request.user as { nombre?: string }).nombre,
        rol: request.user.rol,
      };

      try {
        const parcela = await buscarParcelaConAcceso(parcelaId, usuario.id, usuario.rol);

        if (!parcela) {
          return reply.code(404).send({ error: 'Parcela no encontrada' });
        }

        const datos = await recopilarDatosInforme(usuario, parcelaId);
        return datos;
      } catch (error) {
        request.log.error({ err: error, parcelaId }, 'Error al consultar datos del informe');
        const respondido = responderErrorParcelas(reply, error);
        if (respondido) return respondido;
        return reply.code(500).send({
          error: 'Error interno al consultar los datos del informe',
        });
      }
    },
  );

  // ==========================================================================
  // FLUJO DE VINCULACIÓN CON CONSENTIMIENTO (Opción A): El productor otorga acceso
  // ==========================================================================

  // POST /api/productor/tecnicos - El productor otorga acceso a un técnico extensionista
  app.post<{
    Body: { email: string };
  }>(
    '/productor/tecnicos',
    {
      schema: {
        tags: ['Reportes'],
        summary: 'Otorgar acceso de asesor técnico a un extensionista (US-11 / Opción A)',
        description:
          'Permite que el productor autorice a un técnico a consultar sus parcelas y generar informes agronómicos.',
        security: [{ bearerAuth: [] }],
        body: {
          type: 'object',
          required: ['email'],
          properties: {
            email: { type: 'string', format: 'email' },
          },
        },
        response: {
          400: errorSchema,
          401: errorSchema,
          403: errorSchema,
          404: errorSchema,
          500: errorSchema,
        },
      },
      preHandler: [app.authenticate],
    },
    async (request, reply) => {
      const productorId = request.user.id;
      const { email } = request.body || {};

      if (!email || typeof email !== 'string') {
        return reply.code(400).send({
          error: 'Debe ingresar el email del técnico extensionista a vincular',
        });
      }

      // El servicio parcelas (dueño de Usuario y AsociacionProductor) busca al técnico por email con
      // respuesta uniforme anti-enumeración, rechaza la autoasignación y crea el vínculo.
      return relayParcelas(reply, () => vincularTecnico({ productorId, email }));
    },
  );

  // GET /api/productor/tecnicos - Listar técnicos autorizados por el productor
  app.get(
    '/productor/tecnicos',
    {
      schema: {
        tags: ['Reportes'],
        summary: 'Listar técnicos extensionistas autorizados por el productor (US-11)',
        security: [{ bearerAuth: [] }],
        response: {
          401: errorSchema,
          500: errorSchema,
        },
      },
      preHandler: [app.authenticate],
    },
    async (request, reply) =>
      relayParcelas(reply, () => listarTecnicosDelProductor(request.user.id)),
  );

  // DELETE /api/productor/tecnicos/:tecnicoId - Revocar acceso a un técnico
  app.delete<{ Params: { tecnicoId: string } }>(
    '/productor/tecnicos/:tecnicoId',
    {
      schema: {
        tags: ['Reportes'],
        summary: 'Revocar acceso de asesor técnico otorgado previamente a un extensionista',
        security: [{ bearerAuth: [] }],
        params: {
          type: 'object',
          required: ['tecnicoId'],
          properties: { tecnicoId: { type: 'string' } },
        },
        response: {
          401: errorSchema,
          404: errorSchema,
          500: errorSchema,
        },
      },
      preHandler: [app.authenticate],
    },
    async (request, reply) => {
      return relayParcelas(reply, () => revocarTecnico(request.user.id, request.params.tecnicoId));
    },
  );

  // ==========================================================================
  // ENDPOINTS DE CONSULTA PARA TÉCNICOS EXTENSIONISTAS
  // ==========================================================================

  // GET /api/tecnico/productores - Listar productores que han autorizado al técnico
  app.get(
    '/tecnico/productores',
    {
      schema: {
        tags: ['Reportes'],
        summary: 'Listar productores que han otorgado acceso a la cuenta técnica (US-11)',
        security: [{ bearerAuth: [] }],
        response: {
          401: errorSchema,
          403: errorSchema,
          500: errorSchema,
        },
      },
      preHandler: [app.authenticate],
    },
    async (request, reply) => {
      if (request.user.rol !== 'TECNICO') {
        return reply.code(403).send({
          error: 'Acceso denegado: solo los técnicos extensionistas pueden consultar productores asesorados',
        });
      }

      return relayParcelas(reply, () => listarProductoresDelTecnico(request.user.id));
    },
  );

  // DELETE /api/tecnico/productores/:productorId - Técnico se desvincula de asesorar a un productor
  app.delete<{ Params: { productorId: string } }>(
    '/tecnico/productores/:productorId',
    {
      schema: {
        tags: ['Reportes'],
        summary: 'Desvincularse de asesorar a un productor',
        security: [{ bearerAuth: [] }],
        params: {
          type: 'object',
          required: ['productorId'],
          properties: { productorId: { type: 'string' } },
        },
        response: {
          401: errorSchema,
          403: errorSchema,
          404: errorSchema,
          500: errorSchema,
        },
      },
      preHandler: [app.authenticate],
    },
    async (request, reply) => {
      if (request.user.rol !== 'TECNICO') {
        return reply.code(403).send({
          error: 'Acceso denegado: solo los técnicos extensionistas pueden gestionar asociaciones de productores',
        });
      }

      return relayParcelas(reply, () => desvincularProductor(request.user.id, request.params.productorId));
    },
  );
};
