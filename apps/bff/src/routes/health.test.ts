import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import Fastify from 'fastify';
import { healthRoutes } from './health.js';

describe('routes/health — BFF liveness y readiness por composición', () => {
  it('GET /health y /api/health responden 200 con status ok', async () => {
    const app = Fastify();
    await app.register(healthRoutes);

    const res1 = await app.inject({ method: 'GET', url: '/health' });
    assert.equal(res1.statusCode, 200);
    assert.equal(res1.json().status, 'ok');
    assert.equal(res1.json().service, 'bff');

    const res2 = await app.inject({ method: 'GET', url: '/api/health' });
    assert.equal(res2.statusCode, 200);
    assert.equal(res2.json().status, 'ok');

    await app.close();
  });

  it('GET /ready responde 200 cuando parcelas, mercado y agro están ready', async () => {
    const calledUrls: string[] = [];
    const mockFetch: typeof fetch = async (input) => {
      calledUrls.push(String(input));
      return new Response(JSON.stringify({ status: 'ready' }), { status: 200 });
    };

    const app = Fastify();
    await app.register(healthRoutes, { fetchFn: mockFetch });

    const res = await app.inject({ method: 'GET', url: '/ready' });
    assert.equal(res.statusCode, 200);
    const body = res.json();
    assert.equal(body.status, 'ready');
    assert.deepEqual(body.services, {
      parcelas: 'up',
      mercado: 'up',
      agro: 'up',
    });
    assert.equal(calledUrls.length, 3);
    assert.ok(calledUrls.every((u) => u.endsWith('/ready')));

    await app.close();
  });

  it('GET /api/ready responde 503 degraded si un microservicio responde 503', async () => {
    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes('8082') || url.includes('mercado')) {
        return new Response(JSON.stringify({ status: 'degraded' }), { status: 503 });
      }
      return new Response(JSON.stringify({ status: 'ready' }), { status: 200 });
    };

    const app = Fastify();
    await app.register(healthRoutes, { fetchFn: mockFetch });

    const res = await app.inject({ method: 'GET', url: '/api/ready' });
    assert.equal(res.statusCode, 503);
    const body = res.json();
    assert.equal(body.status, 'degraded');
    assert.equal(body.error, 'upstream_unavailable');
    assert.deepEqual(body.services, {
      parcelas: 'up',
      mercado: 'down',
      agro: 'up',
    });

    await app.close();
  });

  it('GET /ready responde 503 degraded si un microservicio falla por error de red', async () => {
    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes('8083') || url.includes('agro')) {
        throw new Error('ECONNREFUSED');
      }
      return new Response(JSON.stringify({ status: 'ready' }), { status: 200 });
    };

    const app = Fastify();
    await app.register(healthRoutes, { fetchFn: mockFetch });

    const res = await app.inject({ method: 'GET', url: '/ready' });
    assert.equal(res.statusCode, 503);
    const body = res.json();
    assert.equal(body.status, 'degraded');
    assert.equal(body.error, 'upstream_unavailable');
    assert.deepEqual(body.services, {
      parcelas: 'up',
      mercado: 'up',
      agro: 'down',
    });

    await app.close();
  });
});
