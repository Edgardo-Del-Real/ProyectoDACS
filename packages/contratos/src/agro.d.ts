/**
 * Contracts of the internal agro service (clima, rotación, recomendación, alertas).
 *
 * The BFF validates the user token and the parcela ownership, then asks the service for the
 * agronomic result over internal HTTP. Responses that the BFF only relays to the frontend
 * (recomendación, alertas) are typed as opaque JSON objects on purpose: the public `/api` shape
 * is frozen by the BFF contract tests and not duplicated here.
 */

export interface PronosticoDia {
  fecha: string;
  tempMax: number;
  tempMin: number;
  precipitacion: number;
}

/** GET /clima/:parcelaId */
export interface ClimaResponse {
  pronostico: PronosticoDia[];
  stale: boolean;
  fetchedAt: string;
}

export interface CultivoCatalogoItem {
  nombre: string;
  familiaBotanica: string;
  cicloDias?: number;
  tempMinCritica?: number;
  efectoSuelo: string;
  aniosEsperaMismaFamilia: number;
  recomendacionSucesion: string;
  fuente: string;
  prioridadBase?: number;
}

/** Los pasos sin recomendación devuelven los campos del cultivo en null. */
export interface PasoRotacion {
  orden: number;
  campania: string;
  estado: 'sugerido' | 'sin_alternativa' | 'datos_insuficientes';
  cultivo: string | null;
  familiaBotanica: string | null;
  aniosEsperaMismaFamilia: number | null;
  efectoSuelo: string | null;
  recomendacionSucesion: string | null;
  motivoSeleccion: string;
  fuente: string | null;
}

export interface PlanRotacionResponse {
  tieneHistorial: boolean;
  ultimoCultivo: {
    campania: string;
    cultivo: string;
    familiaBotanica: string;
  } | null;
  secuencia: PasoRotacion[];
  catalogo: CultivoCatalogoItem[];
  supuestos: string[];
  /** Registros guardados que el motor no pudo usar (campaña inválida o futura). */
  registrosIgnorados: number;
}

/** GET /rotacion/catalogo */
export interface CatalogoRotacionResponse {
  catalogo: CultivoCatalogoItem[];
}

export interface CultivoBasico {
  nombre: string;
  familiaBotanica: string;
}

/** GET /rotacion/cultivos — name and family of every crop, ordered by name. */
export interface CultivosAgroResponse {
  cultivos: CultivoBasico[];
}

/** A campaña record of the parcela, read by the BFF (it owns `CampaniaCultivo`). */
export interface RegistroCampaniaInternal {
  campania: string;
  cultivo: string;
  /** ISO timestamp (the Date is serialized as JSON). */
  createdAt: string;
}

/** POST /rotacion/plan */
export interface PlanRotacionInternalRequest {
  registros: RegistroCampaniaInternal[];
  anios?: number;
  excluir?: string[];
}

/** POST /recomendacion */
export interface RecomendacionInternalRequest {
  parcela: { id: string; nombre: string | null };
  historial: Array<{ cultivo: string; campania: string }>;
}

/** Opaque JSON body that the BFF relays untouched (public shape frozen by contract tests). */
export type AgroRelayedResponse = Record<string, unknown>;

/** POST /alertas/verificar */
export interface VerificarAlertasInternalRequest {
  userId: string;
  parcelaId?: string;
}

/** PATCH /alertas/:id/leida */
export interface MarcarAlertaLeidaInternalRequest {
  userId: string;
  leida?: boolean;
}

/** POST /alertas/test-email */
export interface TestEmailInternalRequest {
  email: string;
  nombre: string | null;
}

/** POST /alertas/:id/reenviar-email */
export interface ReenviarEmailAlertaInternalRequest {
  userId: string;
}
