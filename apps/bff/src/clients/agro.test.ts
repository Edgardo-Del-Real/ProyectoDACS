import assert from 'node:assert/strict';
import { createServer } from 'node:net';
import { after, afterEach, before, describe, it } from 'node:test';
import Fastify, { type FastifyRequest } from 'fastify';
import { alertasRoutes } from '../routes/alertas.js';
import { climaRoutes } from '../routes/clima.js';
import { rotacionRoutes } from '../routes/rotacion.js';
import {
  AgroServiceError,
  AgroServiceUnavailableError,
  obtenerPronosticoCacheado,
  listarAlertas,
  obtenerClima,
  obtenerPlanRotacion,
  verificarAlertas,
} from './agro.js';

const originalFetch = globalThis.fetch;
const previousUrl = process.env.AGRO_SERVICE_URL;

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

describe('agro service client', () => {
  before(() => {
    process.env.AGRO_SERVICE_URL = 'http://agro.test:8083/';
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  after(() => {
    if (previousUrl === undefined) delete process.env.AGRO_SERVICE_URL;
    else process.env.AGRO_SERVICE_URL = previousUrl;
  });

  it('obtenerClima calls the service with the encoded parcela id', async () => {
    let url = '';
    fakeFetch((u) => {
      url = u;
      return json({ pronostico: [], stale: false, fetchedAt: '2026-12-09T00:00:00.000Z' });
    });

    const clima = await obtenerClima('parcela 1');

    assert.equal(url, 'http://agro.test:8083/clima/parcela%201');
    assert.equal(clima.stale, false);
  });

  it('obtenerPlanRotacion posts the campaña records as JSON', async () => {
    let received: { url: string; init?: RequestInit } | undefined;
    fakeFetch((url, init) => {
      received = { url, init };
      return json({ secuencia: [] });
    });

    await obtenerPlanRotacion({
      registros: [{ campania: '2024/25', cultivo: 'Soja 1ra', createdAt: '2024-10-01T00:00:00.000Z' }],
      anios: 4,
    });

    assert.equal(received?.url, 'http://agro.test:8083/rotacion/plan');
    assert.equal(received?.init?.method, 'POST');
    assert.deepEqual(JSON.parse(String(received?.init?.body)), {
      registros: [{ campania: '2024/25', cultivo: 'Soja 1ra', createdAt: '2024-10-01T00:00:00.000Z' }],
      anios: 4,
    });
  });

  it('obtenerPronosticoCacheado reads the cached forecast without asking for a fresh one', async () => {
    let url = '';
    fakeFetch((u) => {
      url = u;
      return json({ pronostico: { datos: [{ fecha: '2026-12-09' }], fetchedAt: '2026-12-09T00:00:00.000Z' } });
    });

    const cache = await obtenerPronosticoCacheado('parcela 1');

    assert.equal(url, 'http://agro.test:8083/clima/parcela%201/cache');
    assert.deepEqual(cache?.datos, [{ fecha: '2026-12-09' }]);

    fakeFetch(() => json({ pronostico: null }));
    assert.equal(await obtenerPronosticoCacheado('p2'), null);
  });

  it('listarAlertas only sends the filters that are set', async () => {
    const urls: string[] = [];
    fakeFetch((u) => {
      urls.push(u);
      return json({ alertas: [] });
    });

    await listarAlertas('user-1');
    await listarAlertas('user-1', { parcelaId: 'p1', soloNoLeidas: true });

    assert.deepEqual(urls, [
      'http://agro.test:8083/alertas?userId=user-1',
      'http://agro.test:8083/alertas?userId=user-1&parcelaId=p1&soloNoLeidas=true',
    ]);
  });

  it('a non-2xx answer becomes AgroServiceError with status and body', async () => {
    fakeFetch(() => json({ error: 'Pronóstico no disponible' }, 404));

    await assert.rejects(obtenerClima('p1'), (err: unknown) => {
      assert.ok(err instanceof AgroServiceError);
      assert.equal(err.status, 404);
      assert.deepEqual(err.body, { error: 'Pronóstico no disponible' });
      return true;
    });
  });

  it('a network failure becomes AgroServiceUnavailableError', async () => {
    fakeFetch(() => {
      throw new TypeError('fetch failed');
    });

    await assert.rejects(verificarAlertas({ userId: 'u' }), AgroServiceUnavailableError);
  });
});

describe('/api routes when the agro service is down', () => {
  it('answer 502 with a clear message instead of hanging or crashing', async () => {
    process.env.AGRO_SERVICE_URL = `http://127.0.0.1:${await closedPort()}`;
    const app = Fastify({ logger: false });
    app.decorate('authenticate', async (request: FastifyRequest) => {
      request.user = { id: 'u', email: 'u@example.com', rol: 'AGRICULTOR' };
    });
    await app.register(rotacionRoutes, { prefix: '/api/parcelas' });
    await app.register(climaRoutes, { prefix: '/api/parcelas' });
    await app.register(alertasRoutes, { prefix: '/api/alertas' });

    try {
      const catalogo = await app.inject({ method: 'GET', url: '/api/parcelas/catalogo-rotacion' });
      assert.equal(catalogo.statusCode, 502);
      assert.deepEqual(catalogo.json(), { error: 'El servicio agro no está disponible' });

      const alertas = await app.inject({ method: 'GET', url: '/api/alertas' });
      assert.equal(alertas.statusCode, 502);
      assert.deepEqual(alertas.json(), { error: 'El servicio agro no está disponible' });
    } finally {
      await app.close();
      if (previousUrl === undefined) delete process.env.AGRO_SERVICE_URL;
      else process.env.AGRO_SERVICE_URL = previousUrl;
    }
  });
});
