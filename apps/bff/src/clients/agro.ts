/**
 * HTTP client for the internal agro service (services/agro).
 *
 * The service lives inside the Docker network and has no authentication: the BFF has already
 * validated the user token and the parcela ownership before calling it (RNF-04).
 */
import type { FastifyReply } from 'fastify';
import type {
  AgroRelayedResponse,
  CatalogoRotacionResponse,
  ClimaResponse,
  CultivosAgroResponse,
  MarcarAlertaLeidaInternalRequest,
  PlanRotacionInternalRequest,
  PlanRotacionResponse,
  RecomendacionInternalRequest,
  ReenviarEmailAlertaInternalRequest,
  TestEmailInternalRequest,
  VerificarAlertasInternalRequest,
} from '@proyectodacs/contratos';

const DEFAULT_AGRO_SERVICE_URL = 'http://localhost:8083';

/**
 * Generous on purpose: the service retries Open-Meteo, asks mercado for one price per crop
 * (recomendación) and may send emails (alertas) before answering.
 */
const TIMEOUT_MS = 60_000;

export function agroServiceUrl(): string {
  return (process.env.AGRO_SERVICE_URL ?? DEFAULT_AGRO_SERVICE_URL).replace(/\/+$/, '');
}

/** The service answered with a non-2xx status. `body` is what it sent (usually `{ error }`). */
export class AgroServiceError extends Error {
  constructor(
    readonly status: number,
    readonly body: unknown,
  ) {
    super(`El servicio agro respondió ${status}`);
    this.name = 'AgroServiceError';
  }
}

/** The service could not be reached (down, DNS, timeout). */
export class AgroServiceUnavailableError extends Error {
  constructor(cause: unknown) {
    super('El servicio agro no está disponible', { cause });
    this.name = 'AgroServiceUnavailableError';
  }
}

/** Public error body when the service cannot be reached. */
export const ERROR_SERVICIO_AGRO_NO_DISPONIBLE = { error: 'El servicio agro no está disponible' };

/**
 * Answers the request when `error` comes from the agro client: relays the service status and body,
 * or 502 when it cannot be reached. Returns null for any other error so the caller keeps its own
 * handling (usually a 500 with a route-specific message).
 */
export function responderErrorAgro(reply: FastifyReply, error: unknown): FastifyReply | null {
  if (error instanceof AgroServiceError) {
    return reply.code(error.status).send(error.body ?? { error: 'Error al consultar el servicio agro' });
  }
  if (error instanceof AgroServiceUnavailableError) {
    return reply.code(502).send(ERROR_SERVICIO_AGRO_NO_DISPONIBLE);
  }
  return null;
}

async function llamar<T>(path: string, init: RequestInit = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${agroServiceUrl()}${path}`, {
      ...init,
      headers: { accept: 'application/json', ...(init.headers ?? {}) },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (err) {
    throw new AgroServiceUnavailableError(err);
  }

  const body: unknown = await res.json().catch(() => null);
  if (!res.ok) throw new AgroServiceError(res.status, body);
  return body as T;
}

function enviarJson<T>(method: 'POST' | 'PATCH', path: string, payload: unknown): Promise<T> {
  return llamar<T>(path, {
    method,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
  });
}

/** Pronóstico de 7 días (the service also enqueues the alertas check for the parcela). */
export function obtenerClima(parcelaId: string): Promise<ClimaResponse> {
  return llamar(`/clima/${encodeURIComponent(parcelaId)}`);
}

/** Cached forecast row (`PronosticoClima`), as the agro service returns it. */
export interface PronosticoCacheado {
  datos: unknown;
  /** ISO timestamp. */
  fetchedAt: string;
}

/**
 * Last forecast cached by the agro service for the parcela, whatever its age (no Open-Meteo call,
 * no alertas check), or null when there is none. Used by the informe técnico.
 */
export async function obtenerPronosticoCacheado(parcelaId: string): Promise<PronosticoCacheado | null> {
  const { pronostico } = await llamar<{ pronostico: PronosticoCacheado | null }>(
    `/clima/${encodeURIComponent(parcelaId)}/cache`,
  );
  return pronostico;
}

export function obtenerCatalogoRotacion(): Promise<CatalogoRotacionResponse> {
  return llamar('/rotacion/catalogo');
}

/** Name and botanical family of every crop, ordered by name (used by the simulación). */
export function obtenerCultivosAgro(): Promise<CultivosAgroResponse> {
  return llamar('/rotacion/cultivos');
}

export function obtenerPlanRotacion(payload: PlanRotacionInternalRequest): Promise<PlanRotacionResponse> {
  return enviarJson('POST', '/rotacion/plan', payload);
}

export function obtenerRecomendacion(payload: RecomendacionInternalRequest): Promise<AgroRelayedResponse> {
  return enviarJson('POST', '/recomendacion', payload);
}

export function listarAlertas(
  userId: string,
  filtros: { parcelaId?: string; soloNoLeidas?: boolean } = {},
): Promise<AgroRelayedResponse> {
  const qs = new URLSearchParams({ userId });
  if (filtros.parcelaId) qs.set('parcelaId', filtros.parcelaId);
  if (filtros.soloNoLeidas) qs.set('soloNoLeidas', 'true');
  return llamar(`/alertas?${qs}`);
}

export function verificarAlertas(payload: VerificarAlertasInternalRequest): Promise<AgroRelayedResponse> {
  return enviarJson('POST', '/alertas/verificar', payload);
}

export function marcarAlertaLeida(
  alertaId: string,
  payload: MarcarAlertaLeidaInternalRequest,
): Promise<AgroRelayedResponse> {
  return enviarJson('PATCH', `/alertas/${encodeURIComponent(alertaId)}/leida`, payload);
}

export function enviarTestEmail(payload: TestEmailInternalRequest): Promise<AgroRelayedResponse> {
  return enviarJson('POST', '/alertas/test-email', payload);
}

export function reenviarEmailAlerta(
  alertaId: string,
  payload: ReenviarEmailAlertaInternalRequest,
): Promise<AgroRelayedResponse> {
  return enviarJson('POST', `/alertas/${encodeURIComponent(alertaId)}/reenviar-email`, payload);
}
