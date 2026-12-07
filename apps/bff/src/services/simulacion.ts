import { normalizarTexto } from './rotacion.js';
import { esCotizacionStale } from './mercadoMetricas.js';

export type HorizonteSimulacion = 1 | 3 | 5;

export type ClaveEscenarioClima =
  | 'normal'
  | 'favorable'
  | 'seco'
  | 'sequia_severa'
  | 'heladas';

export interface DescriptorEscenarioClima {
  clave: ClaveEscenarioClima;
  etiqueta: string;
  descripcion: string;
  factorRendimiento: number;
}

/**
 * Factores de impacto climático sobre el rendimiento esperado (tn/ha).
 * Permiten simular escenarios adversos o favorables de forma transparente y comparable (US-10 CA 3).
 */
export const ESCENARIOS_CLIMA: readonly DescriptorEscenarioClima[] = [
  {
    clave: 'normal',
    etiqueta: 'Clima normal',
    descripcion: 'Precipitaciones y temperaturas dentro del promedio histórico (sin ajuste).',
    factorRendimiento: 1.0,
  },
  {
    clave: 'favorable',
    etiqueta: 'Clima favorable',
    descripcion: 'Lluvias oportunas y buena humedad en floración (+15% sobre rinde base).',
    factorRendimiento: 1.15,
  },
  {
    clave: 'seco',
    etiqueta: 'Clima más seco',
    descripcion: 'Déficit hídrico moderado durante el ciclo (-25% sobre rinde base).',
    factorRendimiento: 0.75,
  },
  {
    clave: 'sequia_severa',
    etiqueta: 'Sequía severa',
    descripcion: 'Estrés hídrico marcado con pérdida fuerte de rendimiento (-45% sobre rinde base).',
    factorRendimiento: 0.55,
  },
  {
    clave: 'heladas',
    etiqueta: 'Riesgo de heladas',
    descripcion: 'Heladas tardías o tempranas con impacto en el lote (-20% sobre rinde base).',
    factorRendimiento: 0.8,
  },
] as const;

export const HORIZONTES_VALIDOS: readonly HorizonteSimulacion[] = [1, 3, 5] as const;

export const MAX_INVERSION_POR_HA_USD = 100_000;
export const MAX_TIPO_CAMBIO_ARS_USD = 1_000_000;
export const MAX_RINDE_TN_HA = 50;
export const MAX_PRECIO_FOB_USD_TN = 100_000;

/** Rendimientos promedio de referencia (tn/ha) basados en promedios INTA para productores pampeanos. */
const RINDES_REFERENCIA_TN_HA: Record<string, number> = {
  'soja 1ra': 3.2,
  soja: 3.2,
  'maiz tardio': 7.5,
  maiz: 7.5,
  'trigo pan': 3.6,
  trigo: 3.6,
  girasol: 2.3,
  'sorgo granifero': 5.5,
  sorgo: 5.5,
  'cebada cervecera': 4.0,
  cebada: 4.0,
};

/** Precios FOB de respaldo (USD/tn) usados únicamente cuando la tabla Precio no tiene registros. */
const PRECIOS_FOB_REFERENCIA_USD_TN: Record<string, number> = {
  'soja 1ra': 395,
  soja: 395,
  'maiz tardio': 205,
  maiz: 205,
  'trigo pan': 235,
  trigo: 235,
  girasol: 430,
  'sorgo granifero': 185,
  sorgo: 185,
  'cebada cervecera': 225,
  cebada: 225,
};


export class SimulacionValidationError extends Error {
  public readonly statusCode = 400;

  constructor(message: string) {
    super(message);
    this.name = 'SimulacionValidationError';
  }
}

export interface CultivoParametroSimulacion {
  cultivo: string;
  familiaBotanica: string;
  retencionPct: number;
  costoBasePorHaUsd: number;
  rindeBaseTnHa: number;
  rindeHistoricoParcelaTnHa: number | null;
  precioFobUsdTn: number;
  fuentePrecio: 'bd' | 'referencia';
  fechaPrecio: string | null;
}

export interface EscenarioSimulacionInput {
  id?: string;
  nombre?: string;
  cultivo: string;
  /** Inversión / costo directo en USD/ha. Si se omite, usa `ParametroEconomico.costoPorHa`. */
  inversionPorHaUsd?: number;
  /** Escenario climático a evaluar. Por defecto: `normal`. */
  escenarioClima?: ClaveEscenarioClima;
  /** Rendimiento base opcional en tn/ha (si se omite, usa historial de la parcela o referencia INTA). */
  rindeBaseTnHa?: number;
  /** Precio FOB opcional en USD/tn para probar sensibilidad de mercado. */
  precioFobUsdOverride?: number;
}

export interface EjecutarSimulacionInput {
  hectareas: number;
  horizonteAnios: HorizonteSimulacion;
  tipoCambioArsUsd: number;
  catalogoEconomico: CultivoParametroSimulacion[];
  escenarios: EscenarioSimulacionInput[];
}

export interface ProyeccionAnualSimulacion {
  anio: number;
  cultivo: string;
  precioFobUsdTn: number;
  retencionPct: number;
  precioNetoUsdTn: number;
  rindeBaseTnHa: number;
  rindeEfectivoTnHa: number;
  produccionTn: number;
  ingresoBrutoUsd: number;
  retencionTotalUsd: number;
  costoTotalUsd: number;
  margenBrutoUsd: number;
  margenBrutoPorHaUsd: number;
  margenBrutoArs: number;
  margenBrutoAcumuladoUsd: number;
  margenBrutoAcumuladoArs: number;
  roiPct: number;
}

export interface ResultadoEscenarioSimulacion {
  id: string;
  nombre: string;
  cultivoPrincipal: string;
  escenarioClima: DescriptorEscenarioClima;
  inversionPorHaUsd: number;
  costoBasePorHaUsd: number;
  rindeBaseTnHa: number;
  retencionPctPromedio: number;
  precioFobReferenciaUsdTn: number;
  precioNetoReferenciaUsdTn: number;
  fuentePrecio: 'bd' | 'referencia' | 'manual';
  totales: {
    produccionTn: number;
    ingresoBrutoUsd: number;
    retencionTotalUsd: number;
    costoTotalUsd: number;
    margenBrutoUsd: number;
    margenBrutoPorHaUsd: number;
    margenBrutoPromedioAnualUsd: number;
    margenBrutoArs: number;
    margenBrutoPromedioAnualArs: number;
    roiPct: number;
  };
  comparacionVsBase: {
    diferenciaMargenUsd: number;
    diferenciaMargenArs: number;
    variacionPct: number | null;
  };
  proyeccionAnual: ProyeccionAnualSimulacion[];
}

export interface ResumenComparacionSimulacion {
  escenarioBaseId: string;
  mejorEscenarioId: string;
  mejorEscenarioNombre: string;
  peorEscenarioId: string;
  peorEscenarioNombre: string;
  diferenciaMejorVsPeorUsd: number;
  diferenciaMejorVsPeorArs: number;
}

export interface ResultadoSimulacion {
  hectareas: number;
  horizonteAnios: HorizonteSimulacion;
  tipoCambioArsUsd: number;
  escenarios: ResultadoEscenarioSimulacion[];
  comparacion: ResumenComparacionSimulacion;
  advertencias: string[];
}

export const round2 = (valor: number): number => Math.round(valor * 100) / 100;
const round1 = (valor: number): number => Math.round(valor * 10) / 10;

export function obtenerRindeReferenciaTnHa(nombreCultivo: string): number {
  const norm = normalizarTexto(nombreCultivo);
  if (norm in RINDES_REFERENCIA_TN_HA) return RINDES_REFERENCIA_TN_HA[norm];
  if (norm.includes('soja')) return RINDES_REFERENCIA_TN_HA.soja;
  if (norm.includes('maiz')) return RINDES_REFERENCIA_TN_HA.maiz;
  if (norm.includes('trigo')) return RINDES_REFERENCIA_TN_HA.trigo;
  if (norm.includes('girasol')) return RINDES_REFERENCIA_TN_HA.girasol;
  if (norm.includes('sorgo')) return RINDES_REFERENCIA_TN_HA.sorgo;
  if (norm.includes('cebada')) return RINDES_REFERENCIA_TN_HA.cebada;
  return 3.0;
}

/**
 * Normaliza un registro histórico `CampaniaCultivo.rindeReal` a toneladas por hectárea (`tn/ha`).
 *
 * En `DetalleParcela.tsx` (US-04) el productor carga rendimientos habitualmente en quintales/ha
 * (`qq/ha`, ej. `32.5` para Soja = `3.25 tn/ha`), aunque el label menciona `qq/ha o tn/ha`.
 * Si el valor supera `2.5 × rindeReferenciaTnHa` se interpreta como `qq/ha` y se divide por 10.
 * Si aun normalizado resulta físicamente inverosímil (outlier), devuelve `null` para usar la referencia INTA.
 */
export function normalizarRindeHistoricoATnHa(
  rindeReal: number,
  rindeReferenciaTnHa: number,
): number | null {
  if (!Number.isFinite(rindeReal) || rindeReal <= 0) return null;
  if (!Number.isFinite(rindeReferenciaTnHa) || rindeReferenciaTnHa <= 0) return null;

  const rindeTn =
    rindeReal > rindeReferenciaTnHa * 2.5 ? round2(rindeReal / 10) : round2(rindeReal);

  if (rindeTn < rindeReferenciaTnHa * 0.15 || rindeTn > rindeReferenciaTnHa * 2.5) {
    return null;
  }

  return rindeTn;
}

export interface PrecioSpotFobCandidato {
  valor: number;
  fecha: Date | string;
  moneda: string;
}

export interface EvaluacionPrecioSpotFob {
  estado: 'vigente' | 'stale' | 'invalido';
  fechaIso: string | null;
  motivo: string | null;
}

/**
 * Evalúa una cotización spot FOB diferenciando:
 * - `vigente`: válida y actualizada.
 * - `stale`: válida (USD, positiva, fecha no futura) pero desactualizada; según RNF-09 se debe servir con aviso.
 * - `invalido`: ausente o corrupta; debe usarse precio de referencia.
 */
export function evaluarPrecioSpotFob(
  precio: PrecioSpotFobCandidato | null,
  fechaReferencia = new Date(),
): EvaluacionPrecioSpotFob {
  if (!precio) {
    return {
      estado: 'invalido',
      fechaIso: null,
      motivo: 'No hay una cotización spot FOB disponible.',
    };
  }
  if (!Number.isFinite(precio.valor) || precio.valor <= 0) {
    return {
      estado: 'invalido',
      fechaIso: null,
      motivo: 'La cotización spot FOB tiene un valor inválido.',
    };
  }
  if (precio.moneda.trim().toUpperCase() !== 'USD') {
    return {
      estado: 'invalido',
      fechaIso: null,
      motivo: `La cotización spot FOB está expresada en ${precio.moneda}, no en USD.`,
    };
  }

  const fechaIso =
    precio.fecha instanceof Date
      ? Number.isFinite(precio.fecha.getTime())
        ? precio.fecha.toISOString().slice(0, 10)
        : ''
      : precio.fecha.slice(0, 10);
  const fechaParseada = new Date(`${fechaIso}T00:00:00.000Z`);
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(fechaIso) ||
    !Number.isFinite(fechaParseada.getTime()) ||
    fechaParseada.toISOString().slice(0, 10) !== fechaIso
  ) {
    return {
      estado: 'invalido',
      fechaIso: null,
      motivo: 'La cotización spot FOB tiene una fecha inválida.',
    };
  }

  const hoyIso = fechaReferencia.toISOString().slice(0, 10);
  if (fechaIso > hoyIso) {
    return {
      estado: 'invalido',
      fechaIso: null,
      motivo: 'La cotización spot FOB tiene una fecha futura.',
    };
  }
  if (esCotizacionStale(fechaIso, fechaReferencia)) {
    return {
      estado: 'stale',
      fechaIso,
      motivo: `La cotización spot FOB del ${fechaIso} está desactualizada.`,
    };
  }

  return { estado: 'vigente', fechaIso, motivo: null };
}

/** Devuelve el motivo por el que una cotización no sirve como spot FOB vigente, o null si es válida. */
export function validarPrecioSpotFob(
  precio: PrecioSpotFobCandidato | null,
  fechaReferencia = new Date(),
): string | null {
  return evaluarPrecioSpotFob(precio, fechaReferencia).motivo;
}

export function obtenerPrecioFobReferenciaUsdTn(nombreCultivo: string): number {
  const norm = normalizarTexto(nombreCultivo);
  if (norm in PRECIOS_FOB_REFERENCIA_USD_TN) return PRECIOS_FOB_REFERENCIA_USD_TN[norm];
  if (norm.includes('soja')) return PRECIOS_FOB_REFERENCIA_USD_TN.soja;
  if (norm.includes('maiz')) return PRECIOS_FOB_REFERENCIA_USD_TN.maiz;
  if (norm.includes('trigo')) return PRECIOS_FOB_REFERENCIA_USD_TN.trigo;
  if (norm.includes('girasol')) return PRECIOS_FOB_REFERENCIA_USD_TN.girasol;
  if (norm.includes('sorgo')) return PRECIOS_FOB_REFERENCIA_USD_TN.sorgo;
  if (norm.includes('cebada')) return PRECIOS_FOB_REFERENCIA_USD_TN.cebada;
  return 250;
}

export function obtenerDescriptorClima(clave: string): DescriptorEscenarioClima {
  const encontrado = ESCENARIOS_CLIMA.find((e) => e.clave === clave);
  if (!encontrado) {
    throw new SimulacionValidationError(
      `Escenario climático "${clave}" no válido. Opciones: ${ESCENARIOS_CLIMA.map((e) => e.clave).join(', ')}.`,
    );
  }
  return encontrado;
}


function buscarParametroCultivo(
  catalogo: CultivoParametroSimulacion[],
  cultivoSolicitado: string,
): CultivoParametroSimulacion {
  const normSolicitado = normalizarTexto(cultivoSolicitado);
  if (normSolicitado.length < 2) {
    throw new SimulacionValidationError(
      `El nombre de cultivo "${cultivoSolicitado}" es inválido. Disponibles: ${catalogo.map((c) => c.cultivo).join(', ')}.`,
    );
  }

  const exacto = catalogo.find((c) => normalizarTexto(c.cultivo) === normSolicitado);
  if (exacto) return exacto;

  // Permite alias cortos legítimos como "Soja" -> "Soja 1ra" o "Maíz" -> "Maíz tardío"
  // sin aceptar subcadenas arbitrarias como "a" o espacios vacíos.
  const porPalabra = catalogo.find((c) => {
    const normCat = normalizarTexto(c.cultivo);
    const primeraPalabraCat = normCat.split(/\s+/)[0];
    const primeraPalabraSol = normSolicitado.split(/\s+/)[0];
    return primeraPalabraCat === normSolicitado || primeraPalabraSol === normCat;
  });
  if (porPalabra) return porPalabra;

  throw new SimulacionValidationError(
    `Cultivo "${cultivoSolicitado}" no encontrado en el catálogo económico. Disponibles: ${catalogo.map((c) => c.cultivo).join(', ')}.`,
  );
}

/**
 * Motor puro de simulación financiera de escenarios agrícolas (US-10).
 * Combina superficie de la parcela, precios FOB, retenciones vigentes, tipo de cambio,
 * horizonte plurianual (1, 3 o 5 años), inversión por hectárea y supuestos climáticos.
 */
export function ejecutarSimulacionEscenarios(
  input: EjecutarSimulacionInput,
): ResultadoSimulacion {
  const { hectareas, horizonteAnios, tipoCambioArsUsd, catalogoEconomico, escenarios } = input;

  if (!Number.isFinite(hectareas) || hectareas <= 0) {
    throw new SimulacionValidationError('La superficie de la parcela debe ser mayor a 0 hectáreas.');
  }

  if (!HORIZONTES_VALIDOS.includes(horizonteAnios)) {
    throw new SimulacionValidationError('El horizonte de simulación debe ser 1, 3 o 5 años.');
  }

  if (
    !Number.isFinite(tipoCambioArsUsd) ||
    tipoCambioArsUsd <= 0 ||
    tipoCambioArsUsd > MAX_TIPO_CAMBIO_ARS_USD
  ) {
    throw new SimulacionValidationError(
      `El tipo de cambio ARS/USD debe estar entre 0 y ${MAX_TIPO_CAMBIO_ARS_USD}.`,
    );
  }

  if (!Array.isArray(escenarios) || escenarios.length === 0 || escenarios.length > 4) {
    throw new SimulacionValidationError('Debés enviar entre 1 y 4 escenarios para simular.');
  }

  const advertenciasSet = new Set<string>();
  const idsVistos = new Set<string>();
  const resultadosParciales: Omit<ResultadoEscenarioSimulacion, 'comparacionVsBase'>[] = [];

  for (let i = 0; i < escenarios.length; i++) {
    const esc = escenarios[i];
    const id = esc.id?.trim() || `escenario-${i + 1}`;
    if (idsVistos.has(id)) {
      throw new SimulacionValidationError(
        `El identificador de escenario "${id}" está duplicado. Cada escenario debe tener un id único.`,
      );
    }
    idsVistos.add(id);

    const clima = obtenerDescriptorClima(esc.escenarioClima ?? 'normal');
    const paramCultivo = buscarParametroCultivo(catalogoEconomico, esc.cultivo);
    const nombre =
      esc.nombre?.trim() ||
      `Escenario ${String.fromCharCode(65 + i)} — ${paramCultivo.cultivo} (${clima.etiqueta})`;

    if (esc.inversionPorHaUsd !== undefined) {
      if (
        !Number.isFinite(esc.inversionPorHaUsd) ||
        esc.inversionPorHaUsd <= 0 ||
        esc.inversionPorHaUsd > MAX_INVERSION_POR_HA_USD
      ) {
        throw new SimulacionValidationError(
          `La inversión por hectárea en "${nombre}" debe estar entre 0 y ${MAX_INVERSION_POR_HA_USD} USD/ha.`,
        );
      }
    }

    if (esc.rindeBaseTnHa !== undefined) {
      if (
        !Number.isFinite(esc.rindeBaseTnHa) ||
        esc.rindeBaseTnHa <= 0 ||
        esc.rindeBaseTnHa > MAX_RINDE_TN_HA
      ) {
        throw new SimulacionValidationError(
          `El rendimiento base en "${nombre}" debe estar entre 0 y ${MAX_RINDE_TN_HA} tn/ha.`,
        );
      }
    }

    if (esc.precioFobUsdOverride !== undefined) {
      if (
        !Number.isFinite(esc.precioFobUsdOverride) ||
        esc.precioFobUsdOverride <= 0 ||
        esc.precioFobUsdOverride > MAX_PRECIO_FOB_USD_TN
      ) {
        throw new SimulacionValidationError(
          `El precio FOB personalizado en "${nombre}" debe estar entre 0 y ${MAX_PRECIO_FOB_USD_TN} USD/tn.`,
        );
      }
    }

    const inversionPorHaUsd = round2(esc.inversionPorHaUsd ?? paramCultivo.costoBasePorHaUsd);

    const usaPrecioManual = esc.precioFobUsdOverride !== undefined;
    const precioFobUsdTn = round2(
      usaPrecioManual ? (esc.precioFobUsdOverride as number) : paramCultivo.precioFobUsdTn,
    );

    if (!usaPrecioManual && paramCultivo.fuentePrecio === 'referencia') {
      advertenciasSet.add(
        `No hay cotizaciones de "${paramCultivo.cultivo}" cargadas en la base de datos. Se utilizó un precio FOB de referencia (${paramCultivo.precioFobUsdTn} USD/tn).`,
      );
    }

    const retencionPct = paramCultivo.retencionPct;
    const precioNetoUsdTn = round2(precioFobUsdTn * (1 - retencionPct / 100));
    const rindeBaseTnHa = round2(
      esc.rindeBaseTnHa ?? paramCultivo.rindeHistoricoParcelaTnHa ?? paramCultivo.rindeBaseTnHa,
    );
    const rindeEfectivoTnHa = round2(rindeBaseTnHa * clima.factorRendimiento);

    const proyeccionAnual: ProyeccionAnualSimulacion[] = [];
    let produccionAcum = 0;
    let ingresoAcumUsd = 0;
    let retencionAcumUsd = 0;
    let costoAcumUsd = 0;
    let margenAcumUsd = 0;
    let margenAcumArs = 0;

    for (let anioIdx = 0; anioIdx < horizonteAnios; anioIdx++) {
      const produccionTn = round2(hectareas * rindeEfectivoTnHa);
      const ingresoBrutoUsd = round2(produccionTn * precioNetoUsdTn);
      const retencionTotalUsd = round2(produccionTn * (precioFobUsdTn - precioNetoUsdTn));
      const costoTotalUsd = round2(hectareas * inversionPorHaUsd);
      const margenBrutoUsd = round2(ingresoBrutoUsd - costoTotalUsd);
      const margenBrutoPorHaUsd = round2(margenBrutoUsd / hectareas);
      const margenBrutoArs = round2(margenBrutoUsd * tipoCambioArsUsd);
      const roiPct = costoTotalUsd > 0 ? round1((margenBrutoUsd / costoTotalUsd) * 100) : 0;

      produccionAcum = round2(produccionAcum + produccionTn);
      ingresoAcumUsd = round2(ingresoAcumUsd + ingresoBrutoUsd);
      retencionAcumUsd = round2(retencionAcumUsd + retencionTotalUsd);
      costoAcumUsd = round2(costoAcumUsd + costoTotalUsd);
      margenAcumUsd = round2(margenAcumUsd + margenBrutoUsd);
      // Acumulado exacto sobre los valores anuales redondeados para consistencia con la tabla.
      margenAcumArs = round2(margenAcumArs + margenBrutoArs);

      proyeccionAnual.push({
        anio: anioIdx + 1,
        cultivo: paramCultivo.cultivo,
        precioFobUsdTn,
        retencionPct,
        precioNetoUsdTn,
        rindeBaseTnHa,
        rindeEfectivoTnHa,
        produccionTn,
        ingresoBrutoUsd,
        retencionTotalUsd,
        costoTotalUsd,
        margenBrutoUsd,
        margenBrutoPorHaUsd,
        margenBrutoArs,
        margenBrutoAcumuladoUsd: margenAcumUsd,
        margenBrutoAcumuladoArs: margenAcumArs,
        roiPct,
      });
    }

    const fuentePrecio: 'bd' | 'referencia' | 'manual' = usaPrecioManual
      ? 'manual'
      : paramCultivo.fuentePrecio;

    resultadosParciales.push({
      id,
      nombre,
      cultivoPrincipal: paramCultivo.cultivo,
      escenarioClima: clima,
      inversionPorHaUsd,
      costoBasePorHaUsd: paramCultivo.costoBasePorHaUsd,
      rindeBaseTnHa,
      retencionPctPromedio: round1(retencionPct),
      precioFobReferenciaUsdTn: precioFobUsdTn,
      precioNetoReferenciaUsdTn: precioNetoUsdTn,
      fuentePrecio,
      totales: {
        produccionTn: produccionAcum,
        ingresoBrutoUsd: ingresoAcumUsd,
        retencionTotalUsd: retencionAcumUsd,
        costoTotalUsd: costoAcumUsd,
        margenBrutoUsd: margenAcumUsd,
        margenBrutoPorHaUsd: round2(margenAcumUsd / hectareas),
        margenBrutoPromedioAnualUsd: round2(margenAcumUsd / horizonteAnios),
        margenBrutoArs: margenAcumArs,
        margenBrutoPromedioAnualArs: round2(margenAcumArs / horizonteAnios),
        roiPct: costoAcumUsd > 0 ? round1((margenAcumUsd / costoAcumUsd) * 100) : 0,
      },
      proyeccionAnual,
    });
  }

  const base = resultadosParciales[0];
  const resultados: ResultadoEscenarioSimulacion[] = resultadosParciales.map((res) => {
    const diffUsd = round2(res.totales.margenBrutoUsd - base.totales.margenBrutoUsd);
    const diffArs = round2(res.totales.margenBrutoArs - base.totales.margenBrutoArs);
    const variacionPct =
      Math.abs(base.totales.margenBrutoUsd) > 0.01
        ? round1((diffUsd / Math.abs(base.totales.margenBrutoUsd)) * 100)
        : null;

    return {
      ...res,
      comparacionVsBase: {
        diferenciaMargenUsd: diffUsd,
        diferenciaMargenArs: diffArs,
        variacionPct,
      },
    };
  });

  let mejor = resultados[0];
  let peor = resultados[0];
  for (const res of resultados) {
    if (res.totales.margenBrutoUsd > mejor.totales.margenBrutoUsd) mejor = res;
    if (res.totales.margenBrutoUsd < peor.totales.margenBrutoUsd) peor = res;
  }

  return {
    hectareas: round2(hectareas),
    horizonteAnios,
    tipoCambioArsUsd: round2(tipoCambioArsUsd),
    escenarios: resultados,
    comparacion: {
      escenarioBaseId: base.id,
      mejorEscenarioId: mejor.id,
      mejorEscenarioNombre: mejor.nombre,
      peorEscenarioId: peor.id,
      peorEscenarioNombre: peor.nombre,
      diferenciaMejorVsPeorUsd: round2(mejor.totales.margenBrutoUsd - peor.totales.margenBrutoUsd),
      diferenciaMejorVsPeorArs: round2(mejor.totales.margenBrutoArs - peor.totales.margenBrutoArs),
    },
    advertencias: Array.from(advertenciasSet),
  };
}
