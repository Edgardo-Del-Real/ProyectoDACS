import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  TIPO_CAMBIO_FALLBACK_DEFAULT,
  bcraTipoCambioBreaker,
  obtenerTipoCambioFallback,
  obtenerTipoCambioVigente,
  resetearCacheTipoCambio,
  type FetchLike,
} from './tipoCambio.js';

describe('Servicio de tipo de cambio vigente (BCRA + caché + fallback)', () => {
  const prevFallbackEnv = process.env.TIPO_CAMBIO_FALLBACK_ARS;

  beforeEach(() => {
    resetearCacheTipoCambio();
    delete process.env.TIPO_CAMBIO_FALLBACK_ARS;
  });

  afterEach(() => {
    if (prevFallbackEnv === undefined) {
      delete process.env.TIPO_CAMBIO_FALLBACK_ARS;
    } else {
      process.env.TIPO_CAMBIO_FALLBACK_ARS = prevFallbackEnv;
    }
    resetearCacheTipoCambio();
  });

  it('obtiene el valor más reciente del BCRA (v4.0) y luego reutiliza caché dentro del TTL', async () => {
    let llamadas = 0;
    const mockFetch: FetchLike = (async () => {
      llamadas++;
      return new Response(
        JSON.stringify({
          status: 200,
          results: [
            {
              idVariable: 4,
              detalle: [
                { fecha: '2026-11-26', valor: 1628.75 },
                { fecha: '2026-11-27', valor: 1628.21 },
              ],
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }) as FetchLike;

    const primero = await obtenerTipoCambioVigente({
      fetchFn: mockFetch,
      ahoraMs: 1_000_000,
    });
    assert.equal(primero.valor, 1628.21);
    assert.equal(primero.fecha, '2026-11-27');
    assert.equal(primero.fuente, 'bcra');
    assert.equal(primero.stale, false);
    assert.equal(llamadas, 1);

    const segundo = await obtenerTipoCambioVigente({
      fetchFn: mockFetch,
      ahoraMs: 1_000_000 + 60_000, // 1 minuto después -> hit de caché
    });
    assert.equal(segundo.valor, 1628.21);
    assert.equal(segundo.fuente, 'cache');
    assert.equal(segundo.stale, false);
    assert.equal(llamadas, 1);
  });

  it('deduplica consultas concurrentes simultáneas al BCRA en una única petición HTTP', async () => {
    let llamadas = 0;
    const mockFetch: FetchLike = (async () => {
      llamadas++;
      await new Promise((resolve) => setTimeout(resolve, 40));
      return new Response(
        JSON.stringify({
          status: 200,
          results: [{ idVariable: 4, detalle: [{ fecha: '2026-11-27', valor: 1628.21 }] }],
        }),
        { status: 200 },
      );
    }) as FetchLike;

    const [a, b, c] = await Promise.all([
      obtenerTipoCambioVigente({ fetchFn: mockFetch, ahoraMs: 2_000_000 }),
      obtenerTipoCambioVigente({ fetchFn: mockFetch, ahoraMs: 2_000_000 }),
      obtenerTipoCambioVigente({ fetchFn: mockFetch, ahoraMs: 2_000_000 }),
    ]);

    assert.equal(llamadas, 1);
    assert.equal(a.valor, 1628.21);
    assert.equal(b.valor, 1628.21);
    assert.equal(c.valor, 1628.21);
  });

  it('degrada a caché stale cuando vence el TTL y el BCRA falla', async () => {
    const fetchOk: FetchLike = (async () =>
      new Response(
        JSON.stringify({
          status: 200,
          results: [{ idVariable: 4, detalle: [{ fecha: '2026-11-28', valor: 1630.4 }] }],
        }),
        { status: 200 },
      )) as FetchLike;

    await obtenerTipoCambioVigente({ fetchFn: fetchOk, ahoraMs: 1_000_000, ttlMs: 1_000 });

    const fetchError: FetchLike = (async () => {
      throw new Error('Timeout de red');
    }) as FetchLike;

    const degradado = await obtenerTipoCambioVigente({
      fetchFn: fetchError,
      ahoraMs: 1_005_000, // TTL vencido
      ttlMs: 1_000,
    });

    assert.equal(degradado.valor, 1630.4);
    assert.equal(degradado.fuente, 'cache');
    assert.equal(degradado.stale, true);
    assert.ok(degradado.advertencia?.includes('2026-11-28'));
  });

  it('usa el fallback configurable TIPO_CAMBIO_FALLBACK_ARS y abre el breaker ante 410 repetidos', async () => {
    process.env.TIPO_CAMBIO_FALLBACK_ARS = '1215.75';

    let llamadas = 0;
    const fetch410: FetchLike = (async () => {
      llamadas++;
      return new Response('Deprecated', { status: 410 });
    }) as FetchLike;

    // 3 fallos 410 -> cada uno sin reintento interno (1 llamada c/u) y al 3ro abre el breaker
    const r1 = await obtenerTipoCambioVigente({ fetchFn: fetch410 });
    await obtenerTipoCambioVigente({ fetchFn: fetch410 });
    await obtenerTipoCambioVigente({ fetchFn: fetch410 });

    assert.equal(r1.valor, 1215.75);
    assert.equal(r1.fuente, 'fallback');
    assert.equal(r1.stale, true);
    assert.equal(llamadas, 3);
    assert.equal(bcraTipoCambioBreaker.getState(), 'OPEN');

    // 4ta llamada: fail-fast sin volver a golpear al BCRA
    await obtenerTipoCambioVigente({ fetchFn: fetch410 });
    assert.equal(llamadas, 3);
  });

  it('ignora TIPO_CAMBIO_FALLBACK_ARS si excede el máximo permitido y usa el default', () => {
    process.env.TIPO_CAMBIO_FALLBACK_ARS = '999999999';
    assert.equal(obtenerTipoCambioFallback(), TIPO_CAMBIO_FALLBACK_DEFAULT);
  });
});
