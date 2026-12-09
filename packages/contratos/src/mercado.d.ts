/** Crops with a modeled grain market. Same list as `CULTIVOS_MERCADO_VALIDOS` in the mercado service. */
export type CultivoMercado = 'Soja' | 'Maíz' | 'Trigo' | 'Girasol' | 'Sorgo' | 'Cebada';

export interface CotizacionFuturo {
  id?: string;
  cultivo: string;
  posicion: string;
  descripcionPosicion: string;
  fecha: string;
  fuente: string;
  valor: number;
  moneda: string;
  /** Percentage change against the previous available date, not against a formula. */
  variacionDiaPct: number;
}

/** `GET /api/mercado/cotizaciones` (public) and `GET /mercado/cotizaciones` (internal). */
export interface MercadoResumenResponse {
  cultivo: string;
  cultivosDisponibles: string[];
  cotizaciones: CotizacionFuturo[];
  spotActual: number | null;
  futuroCercano: CotizacionFuturo | null;
  ultimaActualizacion: string | null;
  stale: boolean;
  fuente: string;
  /** Parser or refresh warnings: the UI shows them so degradations are not hidden. */
  advertencias: string[];
}

export interface SerieHistoricaPunto {
  fecha: string;
  valor: number;
  posicion: string;
}

/** `GET /api/mercado/historico` (public) and `GET /mercado/historico` (internal). */
export interface TendenciaMercadoResponse {
  cultivo: string;
  posicion: string;
  puntos: SerieHistoricaPunto[];
  minimo: number;
  maximo: number;
  promedio: number;
  variacionTotalPct: number;
  stale: boolean;
}

/** `GET /api/mercado/cultivos` (public) and `GET /mercado/cultivos` (internal). */
export interface CultivosMercadoResponse {
  cultivos: string[];
}

/** Error body shared by every route: `{ "error": "..." }`. */
export interface ErrorResponse {
  error: string;
}

/**
 * `GET /precios/ultimo?cultivo=` (internal): latest price for a crop, spot first.
 * `fecha` travels as an ISO date-time string; `precio` is null when there is none.
 */
export interface UltimoPrecioCultivoResponse {
  precio: {
    valor: number;
    fecha: string;
    moneda: string;
  } | null;
}

/**
 * `GET /precios/recientes?cultivo=a&cultivo=b` (internal): latest `Precio` row per crop name,
 * matched exactly as stored (no normalization), for the PDF report.
 */
export interface PrecioRecienteDto {
  cultivo: string;
  posicion: string | null;
  valor: number;
  fuente: string;
  /** ISO date-time string. */
  fecha: string;
}

export interface PreciosRecientesResponse {
  precios: PrecioRecienteDto[];
}

/**
 * `GET /parametros-economicos/ultimo?cultivo=` (internal): latest economic parameters for an
 * exact crop name (by `fechaVigenteDesde` desc), or null. Used by the PDF report.
 */
export interface ParametroEconomicoResponse {
  parametro: {
    retencionPct: number;
    costoPorHa: number;
  } | null;
}
