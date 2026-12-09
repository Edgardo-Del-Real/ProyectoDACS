import assert from 'node:assert/strict';
import { createServer } from 'node:net';
import { after, afterEach, before, describe, it } from 'node:test';
import Fastify, { type FastifyRequest } from 'fastify';
import { mercadoRoutes } from '../routes/mercado.js';
import {
  MercadoServiceError,
  MercadoServiceUnavailableError,
  obtenerParametroEconomico,
  obtenerPreciosRecientes,
  obtenerUltimoPrecioCultivo,
} from './mercado.js';

const originalFetch = globalThis.fetch;
const previousUrl = process.env.MERCADO_SERVICE_URL;

function fakeFetch(handler: (url: string, init?: RequestInit) => Response | Promise<Response>) {
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) =>
    handler(String(input), init)) as typeof fetch;
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

/** A local port with nothing listening, to simulate the service being down. */
async function closedPort(): Promise<number> {
  const srv = createServer();
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  const { port } = srv.address() as { port: number };
  await new Promise<void>((r) => srv.close(() => r()));
  return port;
}

describe('mercado service client', () => {
  before(() => {
    process.env.MERCADO_SERVICE_URL = 'http://mercado.test:8082/';
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  after(() => {
    if (previousUrl === undefined) delete process.env.MERCADO_SERVICE_URL;
    else process.env.MERCADO_SERVICE_URL = previousUrl;
  });

  it('obtenerUltimoPrecioCultivo calls the service and returns the date as a Date', async () => {
    let url = '';
    fakeFetch((u) => {
      url = u;
      return json({ precio: { valor: 310, fecha: '2026-12-01T00:00:00.000Z', moneda: 'USD' } });
    });

    const precio = await obtenerUltimoPrecioCultivo('Maíz tardío');

    assert.equal(url, 'http://mercado.test:8082/precios/ultimo?cultivo=Ma%C3%ADz+tard%C3%ADo');
    assert.deepEqual(precio, { valor: 310, fecha: new Date('2026-12-01T00:00:00.000Z'), moneda: 'USD' });
  });

  it('obtenerUltimoPrecioCultivo returns null when the service has no price', async () => {
    fakeFetch(() => json({ precio: null }));

    assert.equal(await obtenerUltimoPrecioCultivo('Arroz'), null);
  });

  it('obtenerPreciosRecientes sends one cultivo param per crop and parses dates', async () => {
    let url = '';
    fakeFetch((u) => {
      url = u;
      return json({
        precios: [{ cultivo: 'Girasol', posicion: null, valor: 430, fuente: 'Bolsa', fecha: '2026-12-01T00:00:00.000Z' }],
      });
    });

    const precios = await obtenerPreciosRecientes(['Soja 1ra', 'Girasol']);

    assert.equal(url, 'http://mercado.test:8082/precios/recientes?cultivo=Soja+1ra&cultivo=Girasol');
    assert.deepEqual(precios, [
      { cultivo: 'Girasol', posicion: null, valor: 430, fuente: 'Bolsa', fecha: new Date('2026-12-01T00:00:00.000Z') },
    ]);
  });

  it('obtenerParametroEconomico returns the parameter or null', async () => {
    fakeFetch(() => json({ parametro: { retencionPct: 26, costoPorHa: 400 } }));
    assert.deepEqual(await obtenerParametroEconomico('Soja 1ra'), { retencionPct: 26, costoPorHa: 400 });

    fakeFetch(() => json({ parametro: null }));
    assert.equal(await obtenerParametroEconomico('Girasol'), null);
  });

  it('a non-2xx answer becomes MercadoServiceError with status and body', async () => {
    fakeFetch(() => json({ error: 'Cultivo no soportado' }, 400));

    await assert.rejects(obtenerUltimoPrecioCultivo('Soja'), (err: unknown) => {
      assert.ok(err instanceof MercadoServiceError);
      assert.equal(err.status, 400);
      assert.deepEqual(err.body, { error: 'Cultivo no soportado' });
      return true;
    });
  });

  it('a network failure becomes MercadoServiceUnavailableError', async () => {
    fakeFetch(() => {
      throw new TypeError('fetch failed');
    });

    await assert.rejects(obtenerUltimoPrecioCultivo('Soja'), MercadoServiceUnavailableError);
  });
});

describe('/api/mercado when the mercado service is down', () => {
  it('answers 502 with a clear message instead of hanging or crashing', async () => {
    process.env.MERCADO_SERVICE_URL = `http://127.0.0.1:${await closedPort()}`;
    const app = Fastify({ logger: false });
    app.decorate('authenticate', async (request: FastifyRequest) => {
      request.user = { id: 'u', email: 'u@example.com', rol: 'AGRICULTOR' };
    });
    await app.register(mercadoRoutes, { prefix: '/api/mercado' });

    try {
      const res = await app.inject({ method: 'GET', url: '/api/mercado/cotizaciones' });
      assert.equal(res.statusCode, 502);
      assert.deepEqual(res.json(), { error: 'El servicio de mercado no está disponible' });
    } finally {
      await app.close();
      if (previousUrl === undefined) delete process.env.MERCADO_SERVICE_URL;
      else process.env.MERCADO_SERVICE_URL = previousUrl;
    }
  });
});
