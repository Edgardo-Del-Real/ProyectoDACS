import type { FastifyPluginAsync } from 'fastify';
import type {
  MarcarAlertaLeidaInternalRequest,
  ReenviarEmailAlertaInternalRequest,
  TestEmailInternalRequest,
  VerificarAlertasInternalRequest,
} from '@proyectodacs/contratos';
import {
  AlertaNotFoundError,
  alertaEmailService,
  listarAlertasDeUsuario,
  marcarAlertaLeida,
  reenviarEmailAlerta,
  verificarAlertasDeUsuario,
} from '../services/alertas/alertas.js';

const errorSchema = {
  type: 'object',
  properties: { error: { type: 'string' } },
};

const userIdSchema = { type: 'string', minLength: 1 } as const;

/**
 * Internal alertas endpoints. The BFF validates the token and passes `userId` (and checks the
 * parcela ownership when a `parcelaId` filter is sent); the service trusts the internal network.
 */
export const alertasRoutes: FastifyPluginAsync = async (app) => {
  // GET /alertas?userId=... - Listar alertas registradas del productor (US-06 Criterio 4)
  app.get<{
    Querystring: { userId: string; parcelaId?: string; soloNoLeidas?: string };
  }>(
    '/',
    {
      schema: {
        tags: ['Alertas'],
        summary: 'Listar alertas de helada y estrés hídrico del productor (US-06)',
        description:
          'Devuelve las alertas climáticas registradas para las parcelas del usuario, junto con el resumen de conteos y los umbrales activos.',
        querystring: {
          type: 'object',
          required: ['userId'],
          properties: {
            userId: userIdSchema,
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
        response: { 500: errorSchema },
      },
    },
    async (request, reply) => {
      const { userId } = request.query;
      const parcelaId = request.query.parcelaId?.trim() || undefined;
      const soloNoLeidas = request.query.soloNoLeidas === 'true';

      try {
        return await listarAlertasDeUsuario(userId, { parcelaId, soloNoLeidas });
      } catch (error) {
        request.log.error({ err: error }, 'Error al listar alertas del usuario');
        return reply.code(500).send({ error: 'Error al obtener las alertas registradas' });
      }
    },
  );

  // POST /alertas/verificar - Verificación inmediata con dedupe y envío de email
  app.post<{ Body: VerificarAlertasInternalRequest }>(
    '/verificar',
    {
      schema: {
        tags: ['Alertas'],
        summary: 'Ejecutar verificación de alertas de helada y sequía con deduplicación (US-06)',
        description:
          'Evalúa el pronóstico de 7 días de las parcelas del usuario (helada ≤ 0 °C en 72 h y precipitación acumulada bajo umbral), envía emails para eventos nuevos e ignora eventos ya alertados. Si llega `parcelaId`, el BFF ya validó que sea del usuario.',
        body: {
          type: 'object',
          required: ['userId'],
          properties: {
            userId: userIdSchema,
            parcelaId: { type: 'string' },
          },
        },
        response: { 500: errorSchema },
      },
    },
    async (request, reply) => {
      const { userId } = request.body;
      const parcelaId = request.body.parcelaId?.trim() || undefined;

      try {
        const verificacion = await verificarAlertasDeUsuario(userId, parcelaId);
        const listadoActualizado = await listarAlertasDeUsuario(userId, { parcelaId });

        return {
          ...verificacion,
          ...listadoActualizado,
        };
      } catch (error) {
        request.log.error({ err: error }, 'Error al ejecutar verificación de alertas');
        return reply.code(500).send({ error: 'Error al verificar las alertas climáticas' });
      }
    },
  );

  // PATCH /alertas/:id/leida - Marcar alerta como leída / revisada en el panel
  app.patch<{
    Params: { id: string };
    Body: MarcarAlertaLeidaInternalRequest;
  }>(
    '/:id/leida',
    {
      schema: {
        tags: ['Alertas'],
        summary: 'Marcar una alerta como leída o no leída en el panel (US-06)',
        params: {
          type: 'object',
          required: ['id'],
          properties: { id: { type: 'string', minLength: 1 } },
        },
        body: {
          type: 'object',
          required: ['userId'],
          properties: {
            userId: userIdSchema,
            leida: { type: 'boolean' },
          },
        },
        response: { 404: errorSchema, 500: errorSchema },
      },
    },
    async (request, reply) => {
      const alertaId = request.params.id;
      const { userId } = request.body;
      const leida = request.body.leida ?? true;

      try {
        const actualizada = await marcarAlertaLeida(userId, alertaId, leida);
        if (!actualizada) {
          return reply.code(404).send({ error: 'Alerta no encontrada' });
        }
        return actualizada;
      } catch (error) {
        request.log.error({ err: error, alertaId }, 'Error al actualizar estado de alerta');
        return reply.code(500).send({ error: 'Error al actualizar la alerta' });
      }
    },
  );

  // POST /alertas/test-email - Correo de prueba para validar la configuración SMTP (Nodemailer)
  app.post<{ Body: TestEmailInternalRequest }>(
    '/test-email',
    {
      schema: {
        tags: ['Alertas'],
        summary: 'Enviar correo de prueba mediante Nodemailer (US-06)',
        description:
          'Verifica la conexión con el servidor SMTP configurado y despacha un correo de comprobación al destinatario que envía el BFF (que lo obtiene del servicio parcelas, dueño de `Usuario`).',
        body: {
          type: 'object',
          required: ['email'],
          properties: {
            email: { type: 'string', minLength: 1 },
            nombre: { type: 'string', nullable: true },
          },
        },
        response: { 500: errorSchema },
      },
    },
    async (request, reply) => {
      const { email, nombre } = request.body;

      try {
        const payload = await alertaEmailService.enviarTestEmail(email, nombre);
        return {
          ok: true,
          mensaje: `Correo de prueba enviado con éxito a ${email}`,
          destinatario: payload.to,
        };
      } catch (error) {
        request.log.error({ err: error }, 'Error al enviar correo de prueba vía Nodemailer');
        return reply.code(500).send({
          error: 'No se pudo enviar el correo de prueba. Verifique la configuración del servidor de correo.',
        });
      }
    },
  );

  // POST /alertas/:id/reenviar-email - Reenviar correo de una alerta específica
  app.post<{
    Params: { id: string };
    Body: ReenviarEmailAlertaInternalRequest;
  }>(
    '/:id/reenviar-email',
    {
      schema: {
        tags: ['Alertas'],
        summary: 'Reenviar notificación por correo de una alerta registrada (US-06)',
        params: {
          type: 'object',
          required: ['id'],
          properties: { id: { type: 'string', minLength: 1 } },
        },
        body: {
          type: 'object',
          required: ['userId'],
          properties: { userId: userIdSchema },
        },
        response: { 404: errorSchema, 500: errorSchema },
      },
    },
    async (request, reply) => {
      const alertaId = request.params.id;
      const { userId } = request.body;

      try {
        return await reenviarEmailAlerta(userId, alertaId);
      } catch (error) {
        if (error instanceof AlertaNotFoundError) {
          return reply.code(404).send({ error: error.message });
        }
        request.log.error({ err: error, alertaId }, 'Error al reenviar correo de alerta');
        return reply.code(500).send({
          error: 'No se pudo reenviar la notificación por correo. Verifique la configuración del servidor de correo.',
        });
      }
    },
  );
};
