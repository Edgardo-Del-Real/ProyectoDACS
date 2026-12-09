/**
 * Internal agro endpoints that the BFF calls. The BFF contract tests cover the full public
 * behaviour; these pin the service-side contract: request validation and the query semantics of
 * the endpoints that replaced direct BFF reads (cultivos catalog, plan from BFF-provided records).
 */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../app.js';
import { prisma } from '../db.js';

type Delegate = Record<string, (...args: unknown[]) => Promise<unknown>>;
const cultivo = prisma.cultivo as unknown as Delegate;
const pronostico = prisma.pronosticoClima as unknown as Delegate;
const db = prisma as unknown as { $queryRaw: unknown };

describe('Internal agro endpoints', () => {
  let app: FastifyInstance;
  const originals = {
    cultivoFindMany: cultivo.findMany,
    pronosticoFindUnique: pronostico.findUnique,
    queryRaw: db.$queryRaw,
  };

  before(async () => {
    app = await buildApp({ logger: false });
    await app.ready();
  });

  after(async () => {
    cultivo.findMany = originals.cultivoFindMany;
    pronostico.findUnique = originals.pronosticoFindUnique;
    db.$queryRaw = originals.queryRaw;
    await app.close();
  });

  it('GET /health answers without touching the database', async () => {
    const res = await app.inject({ method: 'GET', url: '/health' });
    assert.equal(res.statusCode, 200);
    assert.equal(res.json().service, 'agro');
  });

  it('GET /ready answers 503 when the database is down', async () => {
    db.$queryRaw = async () => {
      throw new Error('connection refused');
    };
    const res = await app.inject({ method: 'GET', url: '/ready' });
    assert.equal(res.statusCode, 503);
    assert.equal(res.json().db, 'down');
  });

  it('GET /clima/:parcelaId/cache returns the cached forecast of any age without asking for a fresh one', async () => {
    let received: unknown;
    pronostico.findUnique = async (args: unknown) => {
      received = args;
      return {
        datos: [{ fecha: '2026-12-09', tempMax: 30, tempMin: 12, precipitacion: 0 }],
        fetchedAt: new Date('2020-01-01T00:00:00.000Z'),
      };
    };

    const res = await app.inject({ method: 'GET', url: '/clima/parcela-1/cache' });

    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.json(), {
      pronostico: {
        datos: [{ fecha: '2026-12-09', tempMax: 30, tempMin: 12, precipitacion: 0 }],
        fetchedAt: '2020-01-01T00:00:00.000Z',
      },
    });
    assert.deepEqual(received, { where: { parcelaId: 'parcela-1' } });

    pronostico.findUnique = async () => null;
    const vacio = await app.inject({ method: 'GET', url: '/clima/parcela-2/cache' });
    assert.deepEqual(vacio.json(), { pronostico: null });
  });

  it('GET /rotacion/cultivos returns name and family ordered by name', async () => {
    let received: unknown;
    cultivo.findMany = async (args: unknown) => {
      received = args;
      return [{ nombre: 'Girasol', familiaBotanica: 'Asterácea' }];
    };

    const res = await app.inject({ method: 'GET', url: '/rotacion/cultivos' });

    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.json(), { cultivos: [{ nombre: 'Girasol', familiaBotanica: 'Asterácea' }] });
    assert.deepEqual(received, {
      orderBy: { nombre: 'asc' },
      select: { nombre: true, familiaBotanica: true },
    });
  });

  it('POST /rotacion/plan rejects a missing registros array and an out-of-range horizon', async () => {
    const sinRegistros = await app.inject({ method: 'POST', url: '/rotacion/plan', payload: {} });
    assert.equal(sinRegistros.statusCode, 400);

    const horizonte = await app.inject({
      method: 'POST',
      url: '/rotacion/plan',
      payload: { registros: [], anios: 7 },
    });
    assert.equal(horizonte.statusCode, 400);
  });

  it('POST /rotacion/plan builds the plan from the records sent by the BFF', async () => {
    cultivo.findMany = async () => [];

    const res = await app.inject({
      method: 'POST',
      url: '/rotacion/plan',
      payload: {
        registros: [{ campania: '2024/25', cultivo: 'Soja 1ra', createdAt: '2024-10-01T00:00:00.000Z' }],
        anios: 2,
      },
    });

    assert.equal(res.statusCode, 200);
    const body = res.json();
    assert.equal(body.tieneHistorial, true);
    assert.deepEqual(body.catalogo, []);
  });

  it('alertas endpoints require the userId the BFF validated', async () => {
    const lista = await app.inject({ method: 'GET', url: '/alertas' });
    assert.equal(lista.statusCode, 400);

    const verificar = await app.inject({ method: 'POST', url: '/alertas/verificar', payload: {} });
    assert.equal(verificar.statusCode, 400);

    const leida = await app.inject({ method: 'PATCH', url: '/alertas/a1/leida', payload: {} });
    assert.equal(leida.statusCode, 400);
  });

  it('POST /recomendacion rejects a body without parcela and historial', async () => {
    const res = await app.inject({ method: 'POST', url: '/recomendacion', payload: {} });
    assert.equal(res.statusCode, 400);
  });
});
