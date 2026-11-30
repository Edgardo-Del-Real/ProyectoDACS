import { CircuitBreaker } from '../utils/circuit-breaker.js';
import { MAX_TIPO_CAMBIO_ARS_USD } from './simulacion.js';

/** Endpoint oficial del BCRA (Estadísticas Monetarias v4.0, variable 4: Tipo de Cambio Minorista/Mayorista Com. "A" 3500). */
export const BCRA_TIPO_CAMBIO_URL =
  'https://api.bcra.gob.ar/estadisticas/v4.0/monetarias/4?limit=5';

/** TTL de caché en memoria para el tipo de cambio vigente (6 horas). */
export const TIPO_CAMBIO_CACHE_TTL_MS = 6 * 60 * 60 * 1000;

/** Valor de respaldo por defecto en ARS/USD si el BCRA no responde y no hay variable de entorno configurada. */
export const TIPO_CAMBIO_FALLBACK_DEFAULT = 1628;

const TIMEOUT_POR_INTENTO_MS = 4_000;
const MAX_INTENTOS = 2;
const BACKOFF_INICIAL_MS = 300;

export type FuenteTipoCambio = 'bcra' | 'cache' | 'fallback';

export interface TipoCambioResultado {
  valor: number;
  monedaBase: 'USD';
  monedaCotizada: 'ARS';
  fecha: string;
  fuente: FuenteTipoCambio;
  descripcionFuente: string;
  stale: boolean;
  advertencia: string | null;
}

interface BcraRegistro {
  fecha?: unknown;
  valor?: unknown;
  detalle?: unknown;
}

interface BcraRespuesta {
  results?: unknown;
}

interface CacheTipoCambio {
  valor: number;
  fecha: string;
  fetchedAt: number;
}

/**
 * Error HTTP 4xx del BCRA (ej. 404/410): no se reintenta dentro del mismo request,
 * pero SÍ cuenta como fallo del proveedor en el CircuitBreaker porque la URL es fija.
 */
export class BcraHttpClientError extends Error {
  public readonly status: number;

  constructor(status: number) {
    super(`API del BCRA rechazó la consulta (HTTP ${status}).`);
    this.name = 'BcraHttpClientError';
    this.status = status;
  }
}

export const bcraTipoCambioBreaker = new CircuitBreaker({
  name: 'BCRA-TipoCambio',
  failureThreshold: 3,
  resetTimeoutMs: 30_000,
  onStateChange: ({ from, to, failures }) => {
    console.warn(
      `[circuit-breaker] BCRA-TipoCambio: ${from} -> ${to} (fallos consecutivos: ${failures})`,
    );
  },
});

let cacheActual: CacheTipoCambio | null = null;
let consultaEnCurso: Promise<{ valor: number; fecha: string }> | null = null;

/** Limpia la caché, promesas en curso y el circuit breaker (pensado para tests unitarios). */
export function resetearCacheTipoCambio(): void {
  cacheActual = null;
  consultaEnCurso = null;
  bcraTipoCambioBreaker.reset();
}

/** Lee de forma lazy el valor de respaldo configurado por entorno (`TIPO_CAMBIO_FALLBACK_ARS`). */
export function obtenerTipoCambioFallback(): number {
  const envVal = process.env.TIPO_CAMBIO_FALLBACK_ARS;
  if (envVal !== undefined && envVal.trim() !== '') {
    const parsed = Number(envVal);
    if (Number.isFinite(parsed) && parsed > 0 && parsed <= MAX_TIPO_CAMBIO_ARS_USD) {
      return Math.round(parsed * 100) / 100;
    }
  }
  return TIPO_CAMBIO_FALLBACK_DEFAULT;
}

function parsearRespuestaBcra(payload: unknown): { valor: number; fecha: string } | null {
  if (!payload || typeof payload !== 'object') return null;
  const results = (payload as BcraRespuesta).results;
  if (!Array.isArray(results) || results.length === 0) return null;

  // BCRA v4.0 anida los valores en `results[i].detalle = [{ fecha, valor }, ...]`;
  // también aceptamos objetos planos `{ fecha, valor }` por compatibilidad.
  const candidatos: BcraRegistro[] = [];
  for (const item of results) {
    if (!item || typeof item !== 'object') continue;
    const reg = item as BcraRegistro;
    if (Array.isArray(reg.detalle)) {
      for (const det of reg.detalle) {
        if (det && typeof det === 'object') {
          candidatos.push(det as BcraRegistro);
        }
      }
    } else {
      candidatos.push(reg);
    }
  }

  let mejor: { valor: number; fecha: string } | null = null;

  for (const reg of candidatos) {
    const valor = typeof reg.valor === 'number' ? reg.valor : Number(reg.valor);
    const fecha = typeof reg.fecha === 'string' ? reg.fecha.trim() : '';

    if (!Number.isFinite(valor) || valor <= 0 || !/^\d{4}-\d{2}-\d{2}/.test(fecha)) {
      continue;
    }

    const fechaIso = fecha.slice(0, 10);
    if (!mejor || fechaIso > mejor.fecha) {
      mejor = {
        valor: Math.round(valor * 100) / 100,
        fecha: fechaIso,
      };
    }
  }

  return mejor;
}

export type FetchLike = typeof fetch;

async function fetchBcraConReintentos(
  url: string,
  fetchFn: FetchLike,
  intento = 1,
  esperaMs = BACKOFF_INICIAL_MS,
): Promise<{ valor: number; fecha: string }> {
  try {
    const response = await fetchFn(url, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(TIMEOUT_POR_INTENTO_MS),
    });

    if (!response.ok) {
      if (response.status >= 400 && response.status < 500) {
        throw new BcraHttpClientError(response.status);
      }
      throw new Error(`API del BCRA respondió HTTP ${response.status}.`);
    }

    const json = (await response.json()) as unknown;
    const parsed = parsearRespuestaBcra(json);
    if (!parsed) {
      throw new Error('Respuesta de la API del BCRA sin registros válidos de tipo de cambio.');
    }
    return parsed;
  } catch (err) {
    if (err instanceof BcraHttpClientError || intento >= MAX_INTENTOS) {
      throw err;
    }
    await new Promise((resolve) => setTimeout(resolve, esperaMs));
    return fetchBcraConReintentos(url, fetchFn, intento + 1, esperaMs * 2);
  }
}

/**
 * Reutiliza la promesa de consulta en curso para evitar estampidas de requests
 * simultáneas contra el BCRA cuando la caché está vacía o vencida.
 */
function consultarBcraCompartido(
  url: string,
  fetchFn: FetchLike,
): Promise<{ valor: number; fecha: string }> {
  if (!consultaEnCurso) {
    consultaEnCurso = bcraTipoCambioBreaker
      .execute(() => fetchBcraConReintentos(url, fetchFn))
      .finally(() => {
        consultaEnCurso = null;
      });
  }
  return consultaEnCurso;
}

export interface ObtenerTipoCambioOpciones {
  fetchFn?: FetchLike;
  ahoraMs?: number;
  url?: string;
  ttlMs?: number;
  forzarRefresco?: boolean;
}

/**
 * Obtiene el tipo de cambio oficial USD/ARS vigente (BCRA Com. "A" 3500) con:
 * 1. Caché en memoria con TTL de 6 h.
 * 2. Deduplicación de consultas concurrentes + Circuit breaker y reintentos con timeout (RNF-10).
 * 3. Fallback a última caché conocida (stale) o al valor configurable en entorno (RNF-09).
 */
export async function obtenerTipoCambioVigente(
  opciones: ObtenerTipoCambioOpciones = {},
): Promise<TipoCambioResultado> {
  const ahoraMs = opciones.ahoraMs ?? Date.now();
  const ttlMs = opciones.ttlMs ?? TIPO_CAMBIO_CACHE_TTL_MS;
  const url = opciones.url ?? process.env.TIPO_CAMBIO_BCRA_URL ?? BCRA_TIPO_CAMBIO_URL;
  const fetchFn = opciones.fetchFn ?? fetch;

  // 1. Caché fresca
  if (!opciones.forzarRefresco && cacheActual && ahoraMs - cacheActual.fetchedAt < ttlMs) {
    return {
      valor: cacheActual.valor,
      monedaBase: 'USD',
      monedaCotizada: 'ARS',
      fecha: cacheActual.fecha,
      fuente: 'cache',
      descripcionFuente: 'BCRA — Tipo de Cambio Oficial Com. "A" 3500 (caché)',
      stale: false,
      advertencia: null,
    };
  }

  // 2. Consulta en vivo al BCRA (deduplicada y protegida por Circuit Breaker)
  try {
    const dato = await consultarBcraCompartido(url, fetchFn);
    cacheActual = {
      valor: dato.valor,
      fecha: dato.fecha,
      fetchedAt: ahoraMs,
    };

    return {
      valor: dato.valor,
      monedaBase: 'USD',
      monedaCotizada: 'ARS',
      fecha: dato.fecha,
      fuente: 'bcra',
      descripcionFuente: 'BCRA — Tipo de Cambio Oficial Com. "A" 3500',
      stale: false,
      advertencia: null,
    };
  } catch (err) {
    console.warn(
      '[tipo-cambio] Error al consultar API del BCRA; se aplicará respaldo:',
      err instanceof Error ? err.message : err,
    );

    // 3. Fallback a última caché conocida (stale)
    if (cacheActual) {
      return {
        valor: cacheActual.valor,
        monedaBase: 'USD',
        monedaCotizada: 'ARS',
        fecha: cacheActual.fecha,
        fuente: 'cache',
        descripcionFuente: 'BCRA — Último tipo de cambio en caché',
        stale: true,
        advertencia: `No se pudo actualizar el tipo de cambio desde el BCRA. Se usa el último valor guardado (${cacheActual.fecha}).`,
      };
    }

    // 4. Fallback configurable en entorno
    const fallbackValor = obtenerTipoCambioFallback();
    const hoyIso = new Date(ahoraMs).toISOString().slice(0, 10);
    return {
      valor: fallbackValor,
      monedaBase: 'USD',
      monedaCotizada: 'ARS',
      fecha: hoyIso,
      fuente: 'fallback',
      descripcionFuente: 'Valor de respaldo configurable (BCRA no disponible)',
      stale: true,
      advertencia: `La API del BCRA no respondió. Se aplica el tipo de cambio de respaldo (${fallbackValor} ARS/USD). Podés ajustarlo manualmente en la simulación.`,
    };
  }
}
