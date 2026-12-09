/**
 * HTTP client for the internal mercado service (services/mercado).
 *
 * The service lives inside the Docker network and has no authentication: the BFF has already
 * validated the user token and the parcela ownership before calling it (RNF-04).
 */
import type {
  CultivosMercadoResponse,
  MercadoResumenResponse,
  ParametrosSimulacionInternalRequest,
  ParametrosSimulacionResponse,
  ParametroEconomicoResponse,
  PreciosRecientesResponse,
  SimulacionInternalRequest,
  SimulacionResponse,
  TendenciaMercadoResponse,
  UltimoPrecioCultivoResponse,
} from '@proyectodacs/contratos';

const DEFAULT_MERCADO_SERVICE_URL = 'http://localhost:8082';

/**
 * Generous on purpose: a request can trigger the lazy Bolsa de Cereales sync, which has its own
 * timeouts, retries and circuit breaker inside the service.
 */
const TIMEOUT_MS = 30_000;

export function mercadoServiceUrl(): string {
  return (process.env.MERCADO_SERVICE_URL ?? DEFAULT_MERCADO_SERVICE_URL).replace(/\/+$/, '');
}

/** The service answered with a non-2xx status. `body` is what it sent (usually `{ error }`). */
export class MercadoServiceError extends Error {
  constructor(
    readonly status: number,
    readonly body: unknown,
  ) {
    super(`El servicio de mercado respondió ${status}`);
    this.name = 'MercadoServiceError';
  }
}

/** The service could not be reached (down, DNS, timeout). */
export class MercadoServiceUnavailableError extends Error {
  constructor(cause: unknown) {
    super('El servicio de mercado no está disponible', { cause });
    this.name = 'MercadoServiceUnavailableError';
  }
}

/** Public error body when the service cannot be reached. */
export const ERROR_SERVICIO_NO_DISPONIBLE = { error: 'El servicio de mercado no está disponible' };

async function llamar<T>(path: string, init: RequestInit = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${mercadoServiceUrl()}${path}`, {
      ...init,
      headers: { accept: 'application/json', ...(init.headers ?? {}) },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (err) {
    throw new MercadoServiceUnavailableError(err);
  }

  const body: unknown = await res.json().catch(() => null);
  if (!res.ok) throw new MercadoServiceError(res.status, body);
  return body as T;
}

function postJson<T>(path: string, payload: unknown): Promise<T> {
  return llamar<T>(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
  });
}

export function obtenerCotizaciones(cultivo: string): Promise<MercadoResumenResponse> {
  const qs = new URLSearchParams({ cultivo });
  return llamar(`/mercado/cotizaciones?${qs}`);
}

export function obtenerHistorico(
  cultivo: string,
  posicion: string,
  dias: number,
): Promise<TendenciaMercadoResponse> {
  const qs = new URLSearchParams({ cultivo, posicion, dias: String(dias) });
  return llamar(`/mercado/historico?${qs}`);
}

export function obtenerCultivosMercado(): Promise<CultivosMercadoResponse> {
  return llamar('/mercado/cultivos');
}

export interface UltimoPrecioCultivo {
  valor: number;
  fecha: Date;
  moneda: string;
}

/** Latest price for a crop (spot first), or null when there is none. */
export async function obtenerUltimoPrecioCultivo(
  cultivo: string,
): Promise<UltimoPrecioCultivo | null> {
  const qs = new URLSearchParams({ cultivo });
  const { precio } = await llamar<UltimoPrecioCultivoResponse>(`/precios/ultimo?${qs}`);
  return precio ? { ...precio, fecha: new Date(precio.fecha) } : null;
}

export interface PrecioReciente {
  cultivo: string;
  posicion: string | null;
  valor: number;
  fuente: string;
  fecha: Date;
}

/** Latest stored row per exact crop name (no normalization). Used by the PDF report. */
export async function obtenerPreciosRecientes(cultivos: string[]): Promise<PrecioReciente[]> {
  const qs = new URLSearchParams();
  for (const c of cultivos) qs.append('cultivo', c);
  const { precios } = await llamar<PreciosRecientesResponse>(`/precios/recientes?${qs}`);
  return precios.map((p) => ({ ...p, fecha: new Date(p.fecha) }));
}

export function obtenerParametrosSimulacion(
  payload: ParametrosSimulacionInternalRequest,
): Promise<ParametrosSimulacionResponse> {
  return postJson('/simulacion/parametros', payload);
}

export function ejecutarSimulacion(payload: SimulacionInternalRequest): Promise<SimulacionResponse> {
  return postJson('/simulacion/ejecutar', payload);
}

/** Latest economic parameters for an exact crop name, or null. Used by the PDF report. */
export async function obtenerParametroEconomico(
  cultivo: string,
): Promise<ParametroEconomicoResponse['parametro']> {
  const qs = new URLSearchParams({ cultivo });
  const { parametro } = await llamar<ParametroEconomicoResponse>(`/parametros-economicos/ultimo?${qs}`);
  return parametro;
}
