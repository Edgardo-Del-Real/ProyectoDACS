import type { TipoCambioResultado } from './tipo-cambio.js';

export type HorizonteSimulacion = 1 | 3 | 5;

export type ClaveEscenarioClima = 'normal' | 'favorable' | 'seco' | 'sequia_severa' | 'heladas';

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

export interface EscenarioSimulacionInput {
  id?: string;
  nombre?: string;
  cultivo: string;
  /** Direct cost in USD/ha. Defaults to `ParametroEconomico.costoPorHa`. */
  inversionPorHaUsd?: number;
  /** Climate scenario. Defaults to `normal`. */
  escenarioClima?: ClaveEscenarioClima;
  /** Optional base yield in tn/ha (defaults to the parcela history or the INTA reference). */
  rindeBaseTnHa?: number;
  /** Optional FOB price in USD/tn to test market sensitivity. */
  precioFobUsdOverride?: number;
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

export interface ParcelaSimulacionDto {
  id: string;
  nombre: string | null;
  hectareas: number;
}

/** Tipo de cambio actually used: the BCRA one or a manual override. */
export type TipoCambioUtilizado = Omit<TipoCambioResultado, 'fuente'> & {
  fuente: TipoCambioResultado['fuente'] | 'manual';
};

// ---------------------------------------------------------------------------
// Public responses (/api/parcelas/:id/simulacion...)
// ---------------------------------------------------------------------------

/** `GET /api/parcelas/:id/simulacion/parametros`. */
export interface ParametrosSimulacionResponse {
  parcela: ParcelaSimulacionDto;
  cultivos: CultivoParametroSimulacion[];
  tipoCambio: TipoCambioResultado;
  escenariosClima: readonly DescriptorEscenarioClima[];
  horizontesValidos: readonly HorizonteSimulacion[];
  advertencias: string[];
}

/** Body of `POST /api/parcelas/:id/simulacion`. */
export interface SimulacionRequest {
  horizonteAnios: HorizonteSimulacion;
  tipoCambioOverride?: number;
  escenarios: EscenarioSimulacionInput[];
}

/** `POST /api/parcelas/:id/simulacion`. */
export interface SimulacionResponse {
  parcela: ParcelaSimulacionDto;
  fechaSimulacion: string;
  horizonteAnios: HorizonteSimulacion;
  tipoCambioUtilizado: TipoCambioUtilizado;
  escenarios: ResultadoEscenarioSimulacion[];
  comparacion: ResumenComparacionSimulacion;
  advertencias: string[];
}

// ---------------------------------------------------------------------------
// Internal requests (BFF -> mercado service). The BFF has already authenticated the user and
// checked parcela ownership; it sends the parcela-domain data the simulation needs.
// ---------------------------------------------------------------------------

export interface CultivoCatalogoDto {
  nombre: string;
  familiaBotanica: string;
}

export interface RindeHistoricoDto {
  cultivo: string;
  rindeReal: number;
}

export interface ContextoParcelaSimulacion {
  /** Parcela with its raw (unrounded) surface in hectares. */
  parcela: ParcelaSimulacionDto;
  /** Crop catalog (agro domain), ordered by name. */
  cultivos: CultivoCatalogoDto[];
  /** Real yields recorded for the parcela (rindeReal not null). */
  rindesHistoricos: RindeHistoricoDto[];
}

/** Body of `POST /simulacion/parametros` (internal). Responds `ParametrosSimulacionResponse`. */
export type ParametrosSimulacionInternalRequest = ContextoParcelaSimulacion;

/** Body of `POST /simulacion/ejecutar` (internal). Responds `SimulacionResponse`. */
export interface SimulacionInternalRequest extends ContextoParcelaSimulacion, SimulacionRequest {}
