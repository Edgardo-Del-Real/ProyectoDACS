/**
 * Internal endpoints that replaced the BFF's direct reads of the Precio and ParametroEconomico
 * tables. They must keep the exact query semantics those reads had.
 */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../app.js';
import { prisma } from '../db.js';

type Delegate = Record<string, (...args: unknown[]) => Promise<unknown>>;
const precio = prisma.precio as unknown as Delegate;
const parametro = prisma.parametroEconomico as unknown as Delegate;

describe('Internal price and parameter endpoints', () => {
  let app: FastifyInstance;
  const originals = {
    precioFindMany: precio.findMany,
    precioFindFirst: precio.findFirst,
    parametroFindFirst: parametro.findFirst,
  };

  before(async () => {
    app = await buildApp({ logger: false });
    await app.ready();
  });

  after(async () => {
    precio.findMany = originals.precioFindMany;
    precio.findFirst = originals.precioFindFirst;
    parametro.findFirst = originals.parametroFindFirst;
    await app.close();
  });

  it('GET /precios/recientes queries the exact names, latest row per crop, and returns ISO dates', async () => {
    let received: unknown;
    precio.findMany = async (args: unknown) => {
      received = args;
      return [
        { cultivo: 'Soja 1ra', posicion: 'DISPONIBLE', valor: 310, fuente: 'Bolsa', fecha: new Date('2026-12-01T00:00:00Z') },
      ];
    };

    const res = await app.inject({ method: 'GET', url: '/precios/recientes?cultivo=Soja%201ra&cultivo=Girasol' });

    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.json(), {
      precios: [
        { cultivo: 'Soja 1ra', posicion: 'DISPONIBLE', valor: 310, fuente: 'Bolsa', fecha: '2026-12-01T00:00:00.000Z' },
      ],
    });
    assert.deepEqual(received, {
      where: { cultivo: { in: ['Soja 1ra', 'Girasol'] } },
      orderBy: { fecha: 'desc' },
      distinct: ['cultivo'],
      select: { cultivo: true, posicion: true, valor: true, fuente: true, fecha: true },
    });
  });

  it('GET /precios/recientes accepts a single crop and rejects a missing one', async () => {
    let received: { where: { cultivo: { in: string[] } } } | undefined;
    precio.findMany = async (args: unknown) => {
      received = args as typeof received;
      return [];
    };

    const ok = await app.inject({ method: 'GET', url: '/precios/recientes?cultivo=Girasol' });
    assert.equal(ok.statusCode, 200);
    assert.deepEqual(ok.json(), { precios: [] });
    assert.deepEqual(received?.where.cultivo.in, ['Girasol']);

    const missing = await app.inject({ method: 'GET', url: '/precios/recientes' });
    assert.equal(missing.statusCode, 400);
  });

  it('GET /precios/ultimo prefers the spot row and serializes the date', async () => {
    const calls: unknown[] = [];
    precio.findFirst = async (args: unknown) => {
      calls.push(args);
      return { valor: 305.5, fecha: new Date('2026-12-02T00:00:00Z'), moneda: 'USD' };
    };

    const res = await app.inject({ method: 'GET', url: '/precios/ultimo?cultivo=Soja%201ra' });

    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.json(), {
      precio: { valor: 305.5, fecha: '2026-12-02T00:00:00.000Z', moneda: 'USD' },
    });
    assert.equal(calls.length, 1);
    assert.deepEqual((calls[0] as { where: unknown }).where, { cultivo: 'Soja', posicion: 'DISPONIBLE' });
  });

  it('GET /precios/ultimo returns null for a crop without market', async () => {
    precio.findFirst = async () => {
      throw new Error('must not query an unsupported crop');
    };

    const res = await app.inject({ method: 'GET', url: '/precios/ultimo?cultivo=Arroz' });

    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.json(), { precio: null });
  });

  it('GET /parametros-economicos/ultimo matches the exact name, newest first', async () => {
    let received: unknown;
    parametro.findFirst = async (args: unknown) => {
      received = args;
      return { retencionPct: 26, costoPorHa: 400 };
    };

    const res = await app.inject({ method: 'GET', url: '/parametros-economicos/ultimo?cultivo=Soja%201ra' });

    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.json(), { parametro: { retencionPct: 26, costoPorHa: 400 } });
    assert.deepEqual(received, {
      where: { cultivo: 'Soja 1ra' },
      orderBy: { fechaVigenteDesde: 'desc' },
      select: { retencionPct: true, costoPorHa: true },
    });
  });

  it('GET /parametros-economicos/ultimo returns null when there is no row', async () => {
    parametro.findFirst = async () => null;

    const res = await app.inject({ method: 'GET', url: '/parametros-economicos/ultimo?cultivo=Girasol' });

    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.json(), { parametro: null });
  });

  it('GET /health answers without touching the database', async () => {
    const res = await app.inject({ method: 'GET', url: '/health' });

    assert.equal(res.statusCode, 200);
    assert.equal(res.json().status, 'ok');
    assert.equal(res.json().service, 'mercado');
  });

  it('exposes its OpenAPI document', async () => {
    const res = await app.inject({ method: 'GET', url: '/docs/json' });

    assert.equal(res.statusCode, 200);
    const paths = Object.keys(res.json().paths);
    for (const p of ['/mercado/cotizaciones', '/precios/recientes', '/simulacion/ejecutar', '/health']) {
      assert.ok(paths.includes(p), `missing ${p} in OpenAPI`);
    }
  });
});
