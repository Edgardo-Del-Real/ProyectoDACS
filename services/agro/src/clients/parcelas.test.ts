import assert from 'node:assert/strict';
import { after, afterEach, before, describe, it } from 'node:test';
import { parcelasClient } from './parcelas.js';

const originalFetch = globalThis.fetch;
const previousUrl = process.env.PARCELAS_SERVICE_URL;

function fakeFetch(handler: (url: string, init?: RequestInit) => Response) {
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) =>
    handler(String(input), init)) as typeof fetch;
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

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

  it('obtenerParcela asks the internal endpoint with the encoded id and answers null on 404', async () => {
    const urls: string[] = [];
    fakeFetch((url) => {
      urls.push(url);
      return json({ error: 'Parcela no encontrada' }, 404);
    });

    assert.equal(await parcelasClient.obtenerParcela('p 1'), null);
    assert.deepEqual(urls, ['http://parcelas.test:8084/internos/parcelas/p%201']);
  });

  it('listarParcelaIds only sends the filters that are set', async () => {
    const urls: string[] = [];
    fakeFetch((url) => {
      urls.push(url);
      return json({ parcelas: [{ id: 'p1' }] });
    });

    assert.deepEqual(await parcelasClient.listarParcelaIds(), [{ id: 'p1' }]);
    await parcelasClient.listarParcelaIds({ userId: 'u1', parcelaId: 'p1' });

    assert.deepEqual(urls, [
      'http://parcelas.test:8084/internos/parcelas',
      'http://parcelas.test:8084/internos/parcelas?userId=u1&parcelaId=p1',
    ]);
  });

  it('obtenerParcelasPorIds posts the ids and skips the call when there are none', async () => {
    let calls = 0;
    let received: { url: string; init?: RequestInit } | undefined;
    fakeFetch((url, init) => {
      calls += 1;
      received = { url, init };
      return json({ parcelas: [{ id: 'p1', nombre: 'Lote', hectareas: 10 }] });
    });

    assert.deepEqual(await parcelasClient.obtenerParcelasPorIds([]), []);
    assert.equal(calls, 0);
    assert.equal((await parcelasClient.obtenerParcelasPorIds(['p1']))[0].nombre, 'Lote');
    assert.equal(received?.url, 'http://parcelas.test:8084/internos/parcelas/lote');
    assert.deepEqual(JSON.parse(String(received?.init?.body)), { ids: ['p1'] });
  });

  it('obtenerUsuario keeps only the contact fields and answers null on 404', async () => {
    fakeFetch(() =>
      json({ user: { id: 'u1', email: 'a@b.c', nombre: 'Ana', rol: 'AGRICULTOR', createdAt: '2026-01-01T00:00:00.000Z' } }),
    );
    assert.deepEqual(await parcelasClient.obtenerUsuario('u1'), { id: 'u1', email: 'a@b.c', nombre: 'Ana' });

    fakeFetch(() => json({ error: 'Usuario no encontrado' }, 404));
    assert.equal(await parcelasClient.obtenerUsuario('nadie'), null);
  });

  it('a server error or an unreachable service rejects instead of looking like "not found"', async () => {
    fakeFetch(() => json({ error: 'boom' }, 500));
    await assert.rejects(parcelasClient.obtenerParcela('p1'), /500/);

    globalThis.fetch = (async () => {
      throw new TypeError('fetch failed');
    }) as typeof fetch;
    await assert.rejects(parcelasClient.listarParcelaIds(), TypeError);
  });
});
