import { apiFetch } from './http';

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

export interface TipoCambioInfo {
  valor: number;
  monedaBase: 'USD';
  monedaCotizada: 'ARS';
  fecha: string;
  fuente: 'bcra' | 'cache' | 'fallback' | 'manual';
  descripcionFuente: string;
  stale: boolean;
  advertencia: string | null;
}

export interface ParametrosSimulacionResponse {
  parcela: {
    id: string;
    nombre: string | null;
    hectareas: number;
  };
  cultivos: CultivoParametroSimulacion[];
  tipoCambio: TipoCambioInfo;
  escenariosClima: DescriptorEscenarioClima[];
  horizontesValidos: HorizonteSimulacion[];
  advertencias: string[];
}

export interface EscenarioSimulacionPayload {
  id?: string;
  nombre?: string;
  cultivo: string;
  inversionPorHaUsd?: number;
  escenarioClima?: ClaveEscenarioClima;
  rindeBaseTnHa?: number;
  precioFobUsdOverride?: number;
}

export interface EjecutarSimulacionPayload {
  horizonteAnios: HorizonteSimulacion;
  tipoCambioOverride?: number;
  escenarios: EscenarioSimulacionPayload[];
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

export interface SimulacionResponse {
  parcela: {
    id: string;
    nombre: string | null;
    hectareas: number;
  };
  fechaSimulacion: string;
  horizonteAnios: HorizonteSimulacion;
  tipoCambioUtilizado: TipoCambioInfo;
  escenarios: ResultadoEscenarioSimulacion[];
  comparacion: ResumenComparacionSimulacion;
  advertencias: string[];
}

export const COLORES_ESCENARIOS = [
  { hex: '#059669', badge: 'bg-emerald-100 text-emerald-800 border-emerald-200', dot: 'bg-emerald-600' },
  { hex: '#2563eb', badge: 'bg-blue-100 text-blue-800 border-blue-200', dot: 'bg-blue-600' },
  { hex: '#d97706', badge: 'bg-amber-100 text-amber-800 border-amber-200', dot: 'bg-amber-600' },
  { hex: '#7c3aed', badge: 'bg-purple-100 text-purple-800 border-purple-200', dot: 'bg-purple-600' },
] as const;

/** GET /api/parcelas/:id/simulacion/parametros */
export function obtenerParametrosSimulacion(
  parcelaId: string,
  signal?: AbortSignal,
): Promise<ParametrosSimulacionResponse> {
  return apiFetch<ParametrosSimulacionResponse>(
    `/api/parcelas/${encodeURIComponent(parcelaId)}/simulacion/parametros`,
    { method: 'GET', signal },
  );
}

/** POST /api/parcelas/:id/simulacion */
export function ejecutarSimulacion(
  parcelaId: string,
  payload: EjecutarSimulacionPayload,
  signal?: AbortSignal,
): Promise<SimulacionResponse> {
  return apiFetch<SimulacionResponse>(
    `/api/parcelas/${encodeURIComponent(parcelaId)}/simulacion`,
    { method: 'POST', body: payload, signal },
  );
}
