import type { FastifyPluginAsync } from 'fastify';
import {
  enviarTestEmail,
  listarAlertas,
  marcarAlertaLeida,
  reenviarEmailAlerta,
  responderErrorAgro,
  verificarAlertas,
} from '../clients/agro.js';
import { obtenerParcelaPropia, obtenerUsuario, responderErrorParcelas } from '../clients/parcelas.js';

const errorSchema = {
  type: 'object',
  properties: { error: { type: 'string' } },
};

export const alertasRoutes: FastifyPluginAsync = async (app) => {
  // GET /api/alertas - Listar alertas registradas del productor (US-06 Criterio 4)
  app.get<{
    Querystring: { parcelaId?: string; soloNoLeidas?: string };
  }>(
    '/',
    {
      schema: {
        tags: ['Alertas'],
        summary: 'Listar alertas de helada y estrés hídrico del productor (US-06)',
        description:
          'Devuelve las alertas climáticas registradas para las parcelas del usuario autenticado, junto con el resumen de conteos y los umbrales activos.',
        security: [{ bearerAuth: [] }],
        querystring: {
          type: 'object',
          properties: {
            parcelaId: {
              type: 'string',
              description: 'Filtrar alertas de una parcela específica',
            },
            soloNoLeidas: {
              type: 'string',
              enum: ['true', 'false'],
              description: 'Si es "true", devuelve únicamente alertas no leídas',
            },
          },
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
      const userId = request.user.id;
      const parcelaId = request.query.parcelaId?.trim() || undefined;
      const soloNoLeidas = request.query.soloNoLeidas === 'true';

      try {
        return await listarAlertas(userId, { parcelaId, soloNoLeidas });
      } catch (error) {
        request.log.error({ err: error }, 'Error al listar alertas del usuario');
        const respondido = responderErrorParcelas(reply, error) ?? responderErrorAgro(reply, error);
        if (respondido) return respondido;
        return reply.code(500).send({ error: 'Error al obtener las alertas registradas' });
      }
    },
  );

  // POST /api/alertas/verificar - Ejecutar verificación inmediata con dedupe y envío de email
  app.post<{
    Body?: { parcelaId?: string };
  }>(
    '/verificar',
    {
      schema: {
        tags: ['Alertas'],
        summary: 'Ejecutar verificación de alertas de helada y sequía con deduplicación (US-06)',
        description:
          'Evalúa el pronóstico de 7 días de las parcelas del usuario (helada ≤ 0 °C en 72 h y precipitación acumulada bajo umbral), envía emails para eventos nuevos e ignora eventos ya alertados.',
        security: [{ bearerAuth: [] }],
        body: {
          type: 'object',
          nullable: true,
          properties: {
            parcelaId: {
              type: 'string',
              description: 'Opcional: evaluar únicamente esta parcela',
            },
          },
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
      const userId = request.user.id;
      const parcelaId = request.body?.parcelaId?.trim() || undefined;

      try {
        if (parcelaId) {
          // Solo el dueño puede verificar una parcela puntual (el servicio parcelas lo valida).
          const parcela = await obtenerParcelaPropia(parcelaId, userId);
          if (!parcela) {
            return reply.code(404).send({ error: 'Parcela no encontrada' });
          }
        }

        return await verificarAlertas({ userId, parcelaId });
      } catch (error) {
        request.log.error({ err: error }, 'Error al ejecutar verificación de alertas');
        const respondido = responderErrorParcelas(reply, error) ?? responderErrorAgro(reply, error);
        if (respondido) return respondido;
        return reply.code(500).send({ error: 'Error al verificar las alertas climáticas' });
      }
    },
  );

  // PATCH /api/alertas/:id/leida - Marcar alerta como leída / revisada en el panel
  app.patch<{
    Params: { id: string };
    Body?: { leida?: boolean };
  }>(
    '/:id/leida',
    {
      schema: {
        tags: ['Alertas'],
        summary: 'Marcar una alerta como leída o no leída en el panel (US-06)',
        security: [{ bearerAuth: [] }],
        params: {
          type: 'object',
          required: ['id'],
          properties: { id: { type: 'string', minLength: 1 } },
        },
        body: {
          type: 'object',
          nullable: true,
          properties: {
            leida: { type: 'boolean' },
          },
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
      const userId = request.user.id;
      const alertaId = request.params.id;
      const leida = request.body?.leida ?? true;

      try {
        // El servicio agro responde 404 si la alerta no existe o es de otro usuario.
        return await marcarAlertaLeida(alertaId, { userId, leida });
      } catch (error) {
        request.log.error({ err: error, alertaId }, 'Error al actualizar estado de alerta');
        const respondido = responderErrorParcelas(reply, error) ?? responderErrorAgro(reply, error);
        if (respondido) return respondido;
        return reply.code(500).send({ error: 'Error al actualizar la alerta' });
      }
    },
  );

  // POST /api/alertas/test-email - Enviar correo de prueba para validar configuración SMTP (Nodemailer)
  app.post(
    '/test-email',
    {
      schema: {
        tags: ['Alertas'],
        summary: 'Enviar correo de prueba mediante Nodemailer al usuario autenticado (US-06)',
        description:
          'Verifica la conexión con el servidor SMTP configurado y despacha un correo de comprobación.',
        security: [{ bearerAuth: [] }],
        response: {
          401: errorSchema,
          404: errorSchema,
          500: errorSchema,
        },
      },
      preHandler: [app.authenticate],
    },
    async (request, reply) => {
      const userId = request.user.id;

      try {
        const usuario = await obtenerUsuario(userId);

        if (!usuario) {
          return reply.code(404).send({ error: 'Usuario no encontrado' });
        }

        // El servicio parcelas es dueño de Usuario: el BFF pasa el destinatario al servicio agro, que envía el correo.
        return await enviarTestEmail({ email: usuario.email, nombre: usuario.nombre });
      } catch (error) {
        request.log.error({ err: error }, 'Error al enviar correo de prueba vía Nodemailer');
        const respondido = responderErrorParcelas(reply, error) ?? responderErrorAgro(reply, error);
        if (respondido) return respondido;
        return reply.code(500).send({
          error: 'No se pudo enviar el correo de prueba. Verifique la configuración del servidor de correo.',
        });
      }
    },
  );

  // POST /api/alertas/:id/reenviar-email - Reenviar correo de una alerta específica
  app.post<{
    Params: { id: string };
  }>(
    '/:id/reenviar-email',
    {
      schema: {
        tags: ['Alertas'],
        summary: 'Reenviar notificación por correo de una alerta registrada (US-06)',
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
      const userId = request.user.id;
      const alertaId = request.params.id;

      try {
        return await reenviarEmailAlerta(alertaId, { userId });
      } catch (error) {
        request.log.error({ err: error, alertaId }, 'Error al reenviar correo de alerta');
        const respondido = responderErrorParcelas(reply, error) ?? responderErrorAgro(reply, error);
        if (respondido) return respondido;
        return reply.code(500).send({
          error: 'No se pudo reenviar la notificación por correo. Verifique la configuración del servidor de correo.',
        });
      }
    },
  );
};

