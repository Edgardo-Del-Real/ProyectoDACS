import type { FastifyPluginAsync, FastifyRequest, FastifyReply } from 'fastify';

const DEFAULT_PARCELAS_SERVICE_URL = 'http://localhost:8084';
const DEFAULT_MERCADO_SERVICE_URL = 'http://localhost:8082';
const DEFAULT_AGRO_SERVICE_URL = 'http://localhost:8083';
const READY_TIMEOUT_MS = 3_000;

export type ServiceStatus = 'up' | 'down';

export interface UpstreamHealthMap {
  parcelas: ServiceStatus;
  mercado: ServiceStatus;
  agro: ServiceStatus;
}

export interface HealthRoutesOptions {
  fetchFn?: typeof fetch;
  timeoutMs?: number;
}

function getUpstreamUrls(): Record<keyof UpstreamHealthMap, string> {
  return {
    parcelas: (process.env.PARCELAS_SERVICE_URL ?? DEFAULT_PARCELAS_SERVICE_URL).replace(/\/+$/, ''),
    mercado: (process.env.MERCADO_SERVICE_URL ?? DEFAULT_MERCADO_SERVICE_URL).replace(/\/+$/, ''),
    agro: (process.env.AGRO_SERVICE_URL ?? DEFAULT_AGRO_SERVICE_URL).replace(/\/+$/, ''),
  };
}

async function probeServiceReady(
  baseUrl: string,
  fetchFn: typeof fetch,
  timeoutMs: number,
): Promise<ServiceStatus> {
  try {
    const res = await fetchFn(`${baseUrl}/ready`, {
      method: 'GET',
      signal: AbortSignal.timeout(timeoutMs),
    });
    return res.ok ? 'up' : 'down';
  } catch {
    return 'down';
  }
}

export async function checkUpstreamsReady(
  fetchFn: typeof fetch = fetch,
  timeoutMs: number = READY_TIMEOUT_MS,
): Promise<{ allUp: boolean; services: UpstreamHealthMap }> {
  const urls = getUpstreamUrls();
  const [parcelas, mercado, agro] = await Promise.all([
    probeServiceReady(urls.parcelas, fetchFn, timeoutMs),
    probeServiceReady(urls.mercado, fetchFn, timeoutMs),
    probeServiceReady(urls.agro, fetchFn, timeoutMs),
  ]);

  const services: UpstreamHealthMap = { parcelas, mercado, agro };
  const allUp = parcelas === 'up' && mercado === 'up' && agro === 'up';
  return { allUp, services };
}

export const healthRoutes: FastifyPluginAsync<HealthRoutesOptions> = async (app, opts) => {
  const fetchFn = opts.fetchFn ?? fetch;
  const timeoutMs = opts.timeoutMs ?? READY_TIMEOUT_MS;

  // Liveness check (RNF-16)
  const healthSchema = {
    schema: {
      tags: ['Sistema'],
      summary: 'Liveness probe — Verificación de salud del proceso',
      description: 'Devuelve 200 si el servidor HTTP de Fastify está en ejecución.',
      response: {
        200: {
          type: 'object',
          properties: {
            status: { type: 'string', example: 'ok' },
            service: { type: 'string', example: 'bff' },
            uptime: { type: 'number', example: 124.5 },
            timestamp: { type: 'string', example: '2026-10-23T19:00:00.000Z' },
          },
        },
      },
    },
  };

  app.get('/health', healthSchema, async () => {
    return {
      status: 'ok',
      service: 'bff',
      uptime: process.uptime(),
      timestamp: new Date().toISOString(),
    };
  });

  app.get('/api/health', healthSchema, async () => {
    return {
      status: 'ok',
      service: 'bff',
      uptime: process.uptime(),
      timestamp: new Date().toISOString(),
    };
  });

  // Readiness check (RNF-16) — verifica disponibilidad de los microservicios internos vía HTTP
  const readySchema = {
    schema: {
      tags: ['Sistema'],
      summary: 'Readiness probe — Verificación de microservicios internos',
      description:
        'Valida la disponibilidad de los microservicios internos (parcelas, mercado y agro) vía /ready sin acoplar el BFF a PostgreSQL.',
      response: {
        200: {
          type: 'object',
          properties: {
            status: { type: 'string', example: 'ready' },
            services: {
              type: 'object',
              properties: {
                parcelas: { type: 'string', example: 'up' },
                mercado: { type: 'string', example: 'up' },
                agro: { type: 'string', example: 'up' },
              },
            },
            timestamp: { type: 'string', example: '2026-10-23T19:00:00.000Z' },
          },
        },
        503: {
          type: 'object',
          properties: {
            status: { type: 'string', example: 'degraded' },
            services: {
              type: 'object',
              properties: {
                parcelas: { type: 'string', example: 'up' },
                mercado: { type: 'string', example: 'down' },
                agro: { type: 'string', example: 'up' },
              },
            },
            error: { type: 'string', example: 'upstream_unavailable' },
            timestamp: { type: 'string', example: '2026-10-23T19:00:00.000Z' },
          },
        },
      },
    },
  };

  const checkReady = async (req: FastifyRequest, reply: FastifyReply) => {
    const { allUp, services } = await checkUpstreamsReady(fetchFn, timeoutMs);
    const timestamp = new Date().toISOString();

    if (allUp) {
      return {
        status: 'ready',
        services,
        timestamp,
      };
    }

    req.log.warn({ services }, 'upstream service not ready');
    return reply.code(503).send({
      status: 'degraded',
      services,
      error: 'upstream_unavailable',
      timestamp,
    });
  };

  app.get('/ready', readySchema, async (req, reply) => {
    return checkReady(req, reply);
  });

  app.get('/api/ready', readySchema, async (req, reply) => {
    return checkReady(req, reply);
  });
};
