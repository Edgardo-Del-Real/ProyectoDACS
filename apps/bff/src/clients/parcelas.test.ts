import assert from 'node:assert/strict';
import { createServer } from 'node:net';
import { after, afterEach, before, describe, it } from 'node:test';
import Fastify, { type FastifyRequest } from 'fastify';
import { authRoutes } from '../routes/auth.js';
import { parcelasRoutes } from '../routes/parcelas.js';
import { reportesRoutes } from '../routes/reportes.js';
import {
  ParcelasServiceError,
  ParcelasServiceUnavailableError,
  crearParcela,
  obtenerParcelaConAcceso,
  obtenerParcelaPropia,
  vincularTecnico,
  verificarCredenciales,
} from './parcelas.js';

const originalFetch = globalThis.fetch;
const previousUrl = process.env.PARCELAS_SERVICE_URL;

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

async function buildRoutesApp(rol = 'AGRICULTOR') {
  const app = Fastify({ logger: false });
  app.decorate('authenticate', async (request: FastifyRequest) => {
    request.user = { id: 'user-1', email: 'u@example.com', rol };
  });
  await app.register(authRoutes, { prefix: '/api/auth' });
  await app.register(parcelasRoutes, { prefix: '/api/parcelas' });
  await app.register(reportesRoutes, { prefix: '/api' });
  return app;
}

describe('parcelas service client', () => {
  before(() => {
    process.env.PARCELAS_SERVICE_URL = 'http://parcelas.test:8084/';
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  after(() => {
    if (previousUrl === undefined) delete process.env.PARCELAS_SERVICE_URL;
    else process.env.PARCELAS_SERVICE_URL = previousUrl;
  });

  it('crearParcela posts the userId taken from the token together with the parcela', async () => {
    let received: { url: string; init?: RequestInit } | undefined;
    fakeFetch((url, init) => {
      received = { url, init };
      return json({ id: 'p1' }, 201);
    });

    const res = await crearParcela({ userId: 'user-1', nombre: 'Lote', poligono: { type: 'Polygon' } });

    assert.equal(received?.url, 'http://parcelas.test:8084/parcelas');
    assert.equal(received?.init?.method, 'POST');
    assert.deepEqual(JSON.parse(String(received?.init?.body)), {
      userId: 'user-1',
      nombre: 'Lote',
      poligono: { type: 'Polygon' },
    });
    assert.equal(res.status, 201);
  });

  it('access checks send userId and rol and answer null on 404 (no access or not found)', async () => {
    const urls: string[] = [];
    fakeFetch((url) => {
      urls.push(url);
      return json({ error: 'Parcela no encontrada' }, 404);
    });

    assert.equal(await obtenerParcelaConAcceso('p 1', 'u1', 'TECNICO'), null);
    assert.equal(await obtenerParcelaPropia('p1', 'u1'), null);
    assert.deepEqual(urls, [
      'http://parcelas.test:8084/parcelas/p%201?userId=u1&rol=TECNICO',
      'http://parcelas.test:8084/parcelas/p1/propia?userId=u1',
    ]);
  });

  it('a non-2xx answer becomes ParcelasServiceError with status and body', async () => {
    fakeFetch(() => json({ error: 'Conflict', message: 'ya existe' }, 409));

    await assert.rejects(vincularTecnico({ productorId: 'p', email: 'a@b.c' }), (err: unknown) => {
      assert.ok(err instanceof ParcelasServiceError);
      assert.equal(err.status, 409);
      assert.deepEqual(err.body, { error: 'Conflict', message: 'ya existe' });
      return true;
    });
  });

  it('a network failure becomes ParcelasServiceUnavailableError', async () => {
    fakeFetch(() => {
      throw new TypeError('fetch failed');
    });

    await assert.rejects(verificarCredenciales({ email: 'a@b.c', password: 'x' }), ParcelasServiceUnavailableError);
  });
});

describe('/api routes relay the parcelas service answer', () => {
  before(() => {
    process.env.PARCELAS_SERVICE_URL = 'http://parcelas.test:8084';
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  after(() => {
    if (previousUrl === undefined) delete process.env.PARCELAS_SERVICE_URL;
    else process.env.PARCELAS_SERVICE_URL = previousUrl;
  });

  it('keep the status and body of the service errors', async () => {
    fakeFetch(() => json({ error: 'Parcela no encontrada' }, 404));
    const app = await buildRoutesApp();
    try {
      const res = await app.inject({ method: 'DELETE', url: '/api/parcelas/p1' });
      assert.equal(res.statusCode, 404);
      assert.deepEqual(res.json(), { error: 'Parcela no encontrada' });
    } finally {
      await app.close();
    }
  });

  it('relay a 204 without body', async () => {
    fakeFetch(() => new Response(null, { status: 204 }));
    const app = await buildRoutesApp();
    try {
      const res = await app.inject({ method: 'DELETE', url: '/api/parcelas/p1' });
      assert.equal(res.statusCode, 204);
      assert.equal(res.payload, '');
    } finally {
      await app.close();
    }
  });

  it('keep requiring the TECNICO role in the BFF before asking the service', async () => {
    let llamadas = 0;
    fakeFetch(() => {
      llamadas += 1;
      return json([]);
    });
    const app = await buildRoutesApp('AGRICULTOR');
    try {
      const lista = await app.inject({ method: 'GET', url: '/api/tecnico/productores' });
      assert.equal(lista.statusCode, 403);
      const baja = await app.inject({ method: 'DELETE', url: '/api/tecnico/productores/user-9' });
      assert.equal(baja.statusCode, 403);
      assert.equal(llamadas, 0);
    } finally {
      await app.close();
    }
  });

  it('answer 502 with a clear message when the service is down', async () => {
    process.env.PARCELAS_SERVICE_URL = `http://127.0.0.1:${await closedPort()}`;
    const app = await buildRoutesApp();
    try {
      for (const url of ['/api/parcelas', '/api/parcelas/p1', '/api/auth/me', '/api/productor/tecnicos']) {
        const res = await app.inject({ method: 'GET', url });
        assert.equal(res.statusCode, 502, url);
        assert.deepEqual(res.json(), { error: 'El servicio parcelas no está disponible' }, url);
      }
      const login = await app.inject({
        method: 'POST',
        url: '/api/auth/login',
        payload: { email: 'a@example.com', password: 'clave-segura-123' },
      });
      assert.equal(login.statusCode, 502);
    } finally {
      await app.close();
    }
  });
});
