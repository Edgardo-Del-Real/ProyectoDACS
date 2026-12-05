import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  SimulacionValidationError,
  ejecutarSimulacionEscenarios,
  evaluarPrecioSpotFob,
  normalizarRindeHistoricoATnHa,
  validarPrecioSpotFob,
  type CultivoParametroSimulacion,
} from './simulacion.js';

const CATALOGO_BASE: CultivoParametroSimulacion[] = [
  {
    cultivo: 'Soja 1ra',
    familiaBotanica: 'Leguminosa',
    retencionPct: 33,
    costoBasePorHaUsd: 385,
    rindeBaseTnHa: 3.2,
    rindeHistoricoParcelaTnHa: null,
    precioFobUsdTn: 400,
    fuentePrecio: 'bd',
    fechaPrecio: '2026-11-29',
  },
  {
    cultivo: 'Maíz tardío',
    familiaBotanica: 'Gramínea',
    retencionPct: 12,
    costoBasePorHaUsd: 540,
    rindeBaseTnHa: 7.5,
    rindeHistoricoParcelaTnHa: null,
    precioFobUsdTn: 200,
    fuentePrecio: 'bd',
    fechaPrecio: '2026-11-29',
  },
  {
    cultivo: 'Trigo pan',
    familiaBotanica: 'Gramínea',
    retencionPct: 12,
    costoBasePorHaUsd: 320,
    rindeBaseTnHa: 3.6,
    rindeHistoricoParcelaTnHa: null,
    precioFobUsdTn: 235,
    fuentePrecio: 'referencia',
    fechaPrecio: null,
  },
];

describe('normalizarRindeHistoricoATnHa (conversión qq/ha -> tn/ha)', () => {
  it('convierte rendimientos cargados en quintales/ha (DetalleParcela) a toneladas/ha', () => {
    // 32.5 qq/ha de soja = 3.25 tn/ha
    assert.equal(normalizarRindeHistoricoATnHa(32.5, 3.2), 3.25);
    // 80 qq/ha de maíz = 8 tn/ha
    assert.equal(normalizarRindeHistoricoATnHa(80, 7.5), 8);
    // 23 qq/ha de girasol = 2.3 tn/ha
    assert.equal(normalizarRindeHistoricoATnHa(23, 2.3), 2.3);
  });

  it('conserva rendimientos ya expresados en toneladas/ha', () => {
    assert.equal(normalizarRindeHistoricoATnHa(3.5, 3.2), 3.5);
    assert.equal(normalizarRindeHistoricoATnHa(8.2, 7.5), 8.2);
  });

  it('descarta outliers físicamente inverosímiles o no positivos devolviendo null', () => {
    assert.equal(normalizarRindeHistoricoATnHa(0, 3.2), null);
    assert.equal(normalizarRindeHistoricoATnHa(-10, 3.2), null);
    assert.equal(normalizarRindeHistoricoATnHa(999, 3.2), null);
    assert.equal(normalizarRindeHistoricoATnHa(0.1, 3.2), null);
  });
});

describe('validarPrecioSpotFob', () => {
  const fechaReferencia = new Date('2026-11-30T12:00:00.000Z');

  it('acepta un precio spot USD reciente', () => {
    assert.equal(
      validarPrecioSpotFob(
        { valor: 400, moneda: 'USD', fecha: '2026-11-27' },
        fechaReferencia,
      ),
      null,
    );
  });

  it('rechaza precios sin cotización, no USD, inválidos, futuros o desactualizados', () => {
    assert.ok(validarPrecioSpotFob(null, fechaReferencia));
    assert.ok(
      validarPrecioSpotFob(
        { valor: 400, moneda: 'ARS', fecha: '2026-11-27' },
        fechaReferencia,
      ),
    );
    assert.ok(
      validarPrecioSpotFob(
        { valor: 0, moneda: 'USD', fecha: '2026-11-27' },
        fechaReferencia,
      ),
    );
    assert.ok(
      validarPrecioSpotFob(
        { valor: 400, moneda: 'USD', fecha: '2026-12-01' },
        fechaReferencia,
      ),
    );
    assert.ok(
      validarPrecioSpotFob(
        { valor: 400, moneda: 'USD', fecha: '2026-11-26' },
        fechaReferencia,
      ),
    );
  });

  it('evaluarPrecioSpotFob distingue vigente, stale (usable con aviso según RNF-09) e inválido', () => {
    const vigente = evaluarPrecioSpotFob(
      { valor: 400, moneda: 'USD', fecha: '2026-11-27' },
      fechaReferencia,
    );
    assert.equal(vigente.estado, 'vigente');
    assert.equal(vigente.motivo, null);

    const stale = evaluarPrecioSpotFob(
      { valor: 390, moneda: 'USD', fecha: '2026-11-25' },
      fechaReferencia,
    );
    assert.equal(stale.estado, 'stale');
    assert.equal(stale.fechaIso, '2026-11-25');
    assert.ok(stale.motivo?.includes('2026-11-25'));

    const invalido = evaluarPrecioSpotFob(
      { valor: 400, moneda: 'ARS', fecha: '2026-11-27' },
      fechaReferencia,
    );
    assert.equal(invalido.estado, 'invalido');
  });
});

describe('Motor de simulación financiera de escenarios (US-10)', () => {
  it('CA 1 y 2: calcula margen bruto a 1 año aplicando retenciones y tipo de cambio vigentes', () => {
    const res = ejecutarSimulacionEscenarios({
      hectareas: 10,
      horizonteAnios: 1,
      tipoCambioArsUsd: 1100,
      catalogoEconomico: CATALOGO_BASE,
      escenarios: [
        {
          id: 'soja-normal',
          nombre: 'Soja normal',
          cultivo: 'Soja 1ra',
          escenarioClima: 'normal',
        },
      ],
    });

    assert.equal(res.hectareas, 10);
    assert.equal(res.horizonteAnios, 1);
    assert.equal(res.tipoCambioArsUsd, 1100);
    assert.equal(res.escenarios.length, 1);

    const soja = res.escenarios[0];
    // Precio FOB 400 con 33% retención -> 268 USD/tn neto
    assert.equal(soja.precioNetoReferenciaUsdTn, 268);
    // 10 ha * 3.2 tn/ha = 32 tn
    assert.equal(soja.totales.produccionTn, 32);
    // Ingreso bruto = 32 * 268 = 8576 USD
    assert.equal(soja.totales.ingresoBrutoUsd, 8576);
    // Retención total = 32 * (400 - 268) = 4224 USD
    assert.equal(soja.totales.retencionTotalUsd, 4224);
    // Costo total = 10 * 385 = 3850 USD
    assert.equal(soja.totales.costoTotalUsd, 3850);
    // Margen bruto = 8576 - 3850 = 4726 USD
    assert.equal(soja.totales.margenBrutoUsd, 4726);
    // En ARS = 4726 * 1100 = 5,198,600 ARS
    assert.equal(soja.totales.margenBrutoArs, 5_198_600);
    assert.equal(soja.totales.margenBrutoPorHaUsd, 472.6);
    assert.equal(soja.proyeccionAnual.length, 1);
  });

  it('CA 1 y 3: compara dos cultivos en horizonte de 3 años e identifica el más rentable', () => {
    const res = ejecutarSimulacionEscenarios({
      hectareas: 5,
      horizonteAnios: 3,
      tipoCambioArsUsd: 1000,
      catalogoEconomico: CATALOGO_BASE,
      escenarios: [
        { id: 'esc-soja', nombre: 'Soja 3 años', cultivo: 'Soja 1ra', escenarioClima: 'normal' },
        { id: 'esc-maiz', nombre: 'Maíz 3 años', cultivo: 'Maíz tardío', escenarioClima: 'normal' },
      ],
    });

    const [soja, maiz] = res.escenarios;
    assert.equal(soja.proyeccionAnual.length, 3);
    assert.equal(maiz.proyeccionAnual.length, 3);

    // Maíz anual: 5 ha * 7.5 tn/ha = 37.5 tn; precio neto = 200 * 0.88 = 176 -> ingreso 6600; costo 2700 -> margen 3900/año -> 11700 en 3 años
    assert.equal(maiz.totales.margenBrutoUsd, 11700);
    assert.equal(maiz.proyeccionAnual[2].margenBrutoAcumuladoUsd, 11700);

    // Soja anual: 5 ha * 3.2 * 268 = 4288; costo 1925 -> margen 2363/año -> 7089 en 3 años
    assert.equal(soja.totales.margenBrutoUsd, 7089);

    assert.equal(res.comparacion.mejorEscenarioId, 'esc-maiz');
    assert.equal(res.comparacion.peorEscenarioId, 'esc-soja');
    assert.equal(res.comparacion.diferenciaMejorVsPeorUsd, 4611);
    assert.equal(maiz.comparacionVsBase.diferenciaMargenUsd, 4611);
    assert.equal(maiz.comparacionVsBase.diferenciaMargenArs, 4_611_000);
    assert.equal(soja.comparacionVsBase.diferenciaMargenUsd, 0);
  });

  it('garantiza consistencia exacta entre la suma anual de ARS y el acumulado total', () => {
    const res = ejecutarSimulacionEscenarios({
      hectareas: 3.33,
      horizonteAnios: 5,
      tipoCambioArsUsd: 1628.21,
      catalogoEconomico: CATALOGO_BASE,
      escenarios: [{ id: 'soja-5', cultivo: 'Soja', escenarioClima: 'normal' }],
    });

    const esc = res.escenarios[0];
    const sumaAnualArs =
      Math.round(esc.proyeccionAnual.reduce((acc, fila) => acc + fila.margenBrutoArs, 0) * 100) /
      100;
    assert.equal(esc.totales.margenBrutoArs, sumaAnualArs);
    assert.equal(esc.proyeccionAnual[4].margenBrutoAcumuladoArs, sumaAnualArs);
  });

  it('CA 3: al cambiar el supuesto climático a "seco" reduce el rendimiento y actualiza la comparativa', () => {
    const res = ejecutarSimulacionEscenarios({
      hectareas: 8,
      horizonteAnios: 5,
      tipoCambioArsUsd: 1050,
      catalogoEconomico: CATALOGO_BASE,
      escenarios: [
        { id: 'base', nombre: 'Soja normal', cultivo: 'Soja 1ra', escenarioClima: 'normal' },
        { id: 'seco', nombre: 'Soja clima seco', cultivo: 'Soja 1ra', escenarioClima: 'seco' },
      ],
    });

    const [normal, seco] = res.escenarios;
    assert.equal(normal.proyeccionAnual.length, 5);
    assert.equal(seco.proyeccionAnual.length, 5);
    assert.equal(seco.escenarioClima.factorRendimiento, 0.75);
    assert.equal(seco.proyeccionAnual[0].rindeEfectivoTnHa, 2.4); // 3.2 * 0.75
    assert.ok(seco.totales.margenBrutoUsd < normal.totales.margenBrutoUsd);
    assert.ok(seco.comparacionVsBase.diferenciaMargenUsd < 0);
    assert.equal(res.comparacion.mejorEscenarioId, 'base');
  });

  it('CA 3: al modificar la inversión por ha cambia el costo, no el rendimiento', () => {
    const res = ejecutarSimulacionEscenarios({
      hectareas: 10,
      horizonteAnios: 1,
      tipoCambioArsUsd: 1000,
      catalogoEconomico: CATALOGO_BASE,
      escenarios: [
        { id: 'std', cultivo: 'Soja 1ra', inversionPorHaUsd: 385 },
        { id: 'alta', cultivo: 'Soja 1ra', inversionPorHaUsd: 462 }, // +20% inversión
      ],
    });

    const [std, alta] = res.escenarios;
    assert.ok(alta.totales.costoTotalUsd > std.totales.costoTotalUsd);
    assert.equal(alta.totales.produccionTn, std.totales.produccionTn);
    assert.equal(alta.proyeccionAnual[0].rindeEfectivoTnHa, std.proyeccionAnual[0].rindeEfectivoTnHa);
    assert.equal(std.totales.margenBrutoUsd - alta.totales.margenBrutoUsd, 770);
  });

  it('emite advertencia cuando se utiliza precio FOB de referencia', () => {
    const res = ejecutarSimulacionEscenarios({
      hectareas: 4,
      horizonteAnios: 1,
      tipoCambioArsUsd: 1000,
      catalogoEconomico: CATALOGO_BASE,
      escenarios: [{ cultivo: 'Trigo pan' }],
    });

    assert.equal(res.escenarios[0].fuentePrecio, 'referencia');
    assert.ok(res.advertencias.some((a) => a.includes('Trigo pan')));
  });

  it('rechaza entradas inválidas, cultivos vacíos/cortos, IDs duplicados y valores fuera de rango', () => {
    assert.throws(
      () =>
        ejecutarSimulacionEscenarios({
          hectareas: 0,
          horizonteAnios: 1,
          tipoCambioArsUsd: 1000,
          catalogoEconomico: CATALOGO_BASE,
          escenarios: [{ cultivo: 'Soja 1ra' }],
        }),
      SimulacionValidationError,
    );

    assert.throws(
      () =>
        ejecutarSimulacionEscenarios({
          hectareas: 10,
          horizonteAnios: 2 as unknown as 1,
          tipoCambioArsUsd: 1000,
          catalogoEconomico: CATALOGO_BASE,
          escenarios: [{ cultivo: 'Soja 1ra' }],
        }),
      SimulacionValidationError,
    );

    // Cultivo vacío / espacios / subcadena arbitraria de 1 letra
    for (const invalido of ['   ', 'a', 'oj', 'Palta']) {
      assert.throws(
        () =>
          ejecutarSimulacionEscenarios({
            hectareas: 10,
            horizonteAnios: 1,
            tipoCambioArsUsd: 1000,
            catalogoEconomico: CATALOGO_BASE,
            escenarios: [{ cultivo: invalido }],
          }),
        SimulacionValidationError,
      );
    }

    // IDs duplicados
    assert.throws(
      () =>
        ejecutarSimulacionEscenarios({
          hectareas: 10,
          horizonteAnios: 1,
          tipoCambioArsUsd: 1000,
          catalogoEconomico: CATALOGO_BASE,
          escenarios: [
            { id: 'dup', cultivo: 'Soja 1ra' },
            { id: 'dup', cultivo: 'Maíz tardío' },
          ],
        }),
      SimulacionValidationError,
    );

    // Inversión extrema que excede cota superior
    assert.throws(
      () =>
        ejecutarSimulacionEscenarios({
          hectareas: 10,
          horizonteAnios: 1,
          tipoCambioArsUsd: 1000,
          catalogoEconomico: CATALOGO_BASE,
          escenarios: [{ cultivo: 'Soja 1ra', inversionPorHaUsd: 999_999 }],
        }),
      SimulacionValidationError,
    );
  });
});
