/**
 * HTTP client for the internal parcelas service (services/parcelas): owner of usuarios, parcelas,
 * campañas and the productor-técnico associations.
 *
 * The service lives inside the Docker network and has no authentication: the BFF has already
 * validated the user token (local JWT or Keycloak) and sends the `userId` / `rol` it took from it.
 * Tokens never travel to the service, and the local JWT is still signed here (JWT_SECRET stays in
 * the BFF). The service applies the ownership rules with the ids it receives.
 */
import type { FastifyReply } from 'fastify';
import type {
  ContextoRecomendacionResponse,
  ContextoRotacionResponse,
  ContextoSimulacionResponse,
  CrearUsuarioInternalRequest,
  CrearUsuarioResponse,
  DatosParcelaInformeResponse,
  ParcelaInterna,
  ParcelaPropiaResponse,
  ProductorAsociadoInterno,
  SincronizarUsuarioKeycloakInternalRequest,
  TecnicoAsociadoInterno,
  UsuarioInterno,
  UsuarioResponse,
  UsuarioSesionResponse,
  VerificarCredencialesInternalRequest,
  VincularTecnicoInternalRequest,
} from '@proyectodacs/contratos';

const DEFAULT_PARCELAS_SERVICE_URL = 'http://localhost:8084';

const TIMEOUT_MS = 15_000;

export function parcelasServiceUrl(): string {
  return (process.env.PARCELAS_SERVICE_URL ?? DEFAULT_PARCELAS_SERVICE_URL).replace(/\/+$/, '');
}

/** The service answered with a non-2xx status. `body` is what it sent (usually `{ error }`). */
export class ParcelasServiceError extends Error {
  constructor(
    readonly status: number,
    readonly body: unknown,
  ) {
    super(`El servicio parcelas respondió ${status}`);
    this.name = 'ParcelasServiceError';
  }
}

/** The service could not be reached (down, DNS, timeout). */
export class ParcelasServiceUnavailableError extends Error {
  constructor(cause: unknown) {
    super('El servicio parcelas no está disponible', { cause });
    this.name = 'ParcelasServiceUnavailableError';
  }
}

/** Public error body when the service cannot be reached. */
export const ERROR_SERVICIO_PARCELAS_NO_DISPONIBLE = { error: 'El servicio parcelas no está disponible' };

/** A 2xx answer: the status matters when the public route relays it (201 vs 200, 204). */
export interface RespuestaParcelas<T> {
  status: number;
  body: T;
}

/**
 * Answers the request when `error` comes from the parcelas client: relays the service status and
 * body, or 502 when it cannot be reached. Returns null for any other error so the caller keeps its
 * own handling.
 */
export function responderErrorParcelas(reply: FastifyReply, error: unknown): FastifyReply | null {
  if (error instanceof ParcelasServiceError) {
    return reply.code(error.status).send(error.body ?? { error: 'Error al consultar el servicio parcelas' });
  }
  if (error instanceof ParcelasServiceUnavailableError) {
    return reply.code(502).send(ERROR_SERVICIO_PARCELAS_NO_DISPONIBLE);
  }
  return null;
}

/**
 * Relays the answer of a service call that the public route exposes unchanged (same status and
 * body). Service errors keep their status and body; any other error propagates.
 */
export async function relayParcelas(
  reply: FastifyReply,
  llamada: () => Promise<RespuestaParcelas<unknown>>,
): Promise<FastifyReply> {
  try {
    const { status, body } = await llamada();
    if (status === 204) return reply.code(204).send();
    return reply.code(status).send(body);
  } catch (error) {
    const respondido = responderErrorParcelas(reply, error);
    if (respondido) return respondido;
    throw error;
  }
}

async function llamar<T>(
  method: 'GET' | 'POST' | 'PUT' | 'DELETE',
  path: string,
  payload?: unknown,
  query?: Record<string, string | undefined>,
): Promise<RespuestaParcelas<T>> {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(query ?? {})) if (v !== undefined) qs.set(k, v);
  const suffix = qs.size > 0 ? `?${qs}` : '';

  let res: Response;
  try {
    res = await fetch(`${parcelasServiceUrl()}${path}${suffix}`, {
      method,
      headers: {
        accept: 'application/json',
        ...(payload !== undefined ? { 'content-type': 'application/json' } : {}),
      },
      ...(payload !== undefined ? { body: JSON.stringify(payload) } : {}),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (err) {
    throw new ParcelasServiceUnavailableError(err);
  }

  const body: unknown = await res.json().catch(() => null);
  if (!res.ok) throw new ParcelasServiceError(res.status, body);
  return { status: res.status, body: body as T };
}

/** Runs a lookup whose 404 means "no such row / no access" instead of an error. */
async function onNotFound<T>(llamada: Promise<RespuestaParcelas<T>>): Promise<T | null> {
  try {
    return (await llamada).body;
  } catch (error) {
    if (error instanceof ParcelasServiceError && error.status === 404) return null;
    throw error;
  }
}

const enc = encodeURIComponent;

// ---------------------------------------------------------------------------------------------
// Usuarios (the BFF signs the token; the service only stores users and checks credentials)
// ---------------------------------------------------------------------------------------------

export function crearUsuario(payload: CrearUsuarioInternalRequest) {
  return llamar<CrearUsuarioResponse>('POST', '/usuarios', payload);
}

/** 200 with the identity, or ParcelasServiceError(401) on bad credentials. */
export function verificarCredenciales(payload: VerificarCredencialesInternalRequest) {
  return llamar<UsuarioSesionResponse>('POST', '/usuarios/verificar-credenciales', payload);
}

export function sincronizarUsuarioKeycloakRemoto(payload: SincronizarUsuarioKeycloakInternalRequest) {
  return llamar<UsuarioSesionResponse>('POST', '/usuarios/sincronizar-keycloak', payload);
}

/** The user (without password hash) or null when it does not exist. */
export async function obtenerUsuario(id: string): Promise<UsuarioInterno | null> {
  const respuesta = await onNotFound(llamar<UsuarioResponse>('GET', `/usuarios/${enc(id)}`));
  return respuesta?.user ?? null;
}

// ---------------------------------------------------------------------------------------------
// Parcelas and campañas (relayed as the public routes expose them)
// ---------------------------------------------------------------------------------------------

export function crearParcela(payload: { userId: string; nombre: string; poligono: unknown }) {
  return llamar<ParcelaInterna>('POST', '/parcelas', payload);
}

export function listarParcelas(userId: string) {
  return llamar<ParcelaInterna[]>('GET', '/parcelas', undefined, { userId });
}

export function actualizarNombreParcela(id: string, payload: { userId: string; nombre: string }) {
  return llamar<unknown>('PUT', `/parcelas/${enc(id)}`, payload);
}

export function eliminarParcela(id: string, userId: string) {
  return llamar<unknown>('DELETE', `/parcelas/${enc(id)}`, undefined, { userId });
}

export function listarCampanias(id: string, userId: string, rol: string) {
  return llamar<unknown[]>('GET', `/parcelas/${enc(id)}/campanias`, undefined, { userId, rol });
}

export function crearCampania(
  id: string,
  payload: { userId: string; cultivo: string; campania: string; rindeReal?: number; observaciones?: string },
) {
  return llamar<unknown>('POST', `/parcelas/${enc(id)}/campanias`, payload);
}

export function editarCampania(
  id: string,
  campaniaId: string,
  payload: { userId: string; cultivo?: string; campania?: string; rindeReal?: number; observaciones?: string },
) {
  return llamar<unknown>('PUT', `/parcelas/${enc(id)}/campanias/${enc(campaniaId)}`, payload);
}

export function eliminarCampania(id: string, campaniaId: string, userId: string) {
  return llamar<unknown>('DELETE', `/parcelas/${enc(id)}/campanias/${enc(campaniaId)}`, undefined, { userId });
}

// ---------------------------------------------------------------------------------------------
// Ownership checks and per-use-case reads (null = not found or no access, always a 404 upstream)
// ---------------------------------------------------------------------------------------------

/** The parcela if the user owns it or is an associated técnico; null otherwise (anti-enumeration). */
export function obtenerParcelaConAcceso(id: string, userId: string, rol: string): Promise<ParcelaInterna | null> {
  return onNotFound(llamar<ParcelaInterna>('GET', `/parcelas/${enc(id)}`, undefined, { userId, rol }));
}

/** The parcela (id, nombre, hectáreas) if the user owns it; null otherwise. */
export function obtenerParcelaPropia(id: string, userId: string): Promise<ParcelaPropiaResponse | null> {
  return onNotFound(llamar<ParcelaPropiaResponse>('GET', `/parcelas/${enc(id)}/propia`, undefined, { userId }));
}

export function obtenerContextoRotacion(id: string, userId: string, rol: string) {
  return onNotFound(
    llamar<ContextoRotacionResponse>('GET', `/parcelas/${enc(id)}/contexto-rotacion`, undefined, { userId, rol }),
  );
}

export function obtenerContextoRecomendacion(id: string, userId: string) {
  return onNotFound(
    llamar<ContextoRecomendacionResponse>('GET', `/parcelas/${enc(id)}/contexto-recomendacion`, undefined, {
      userId,
    }),
  );
}

export function obtenerContextoSimulacion(id: string, userId: string) {
  return onNotFound(
    llamar<ContextoSimulacionResponse>('GET', `/parcelas/${enc(id)}/contexto-simulacion`, undefined, { userId }),
  );
}

export function obtenerDatosInforme(id: string, userId: string, rol: string) {
  return onNotFound(
    llamar<DatosParcelaInformeResponse>('GET', `/parcelas/${enc(id)}/datos-informe`, undefined, { userId, rol }),
  );
}

// ---------------------------------------------------------------------------------------------
// Productor <-> técnico associations
// ---------------------------------------------------------------------------------------------

export function vincularTecnico(payload: VincularTecnicoInternalRequest) {
  return llamar<unknown>('POST', '/asociaciones', payload);
}

export function listarTecnicosDelProductor(productorId: string) {
  return llamar<TecnicoAsociadoInterno[]>('GET', `/asociaciones/productor/${enc(productorId)}/tecnicos`);
}

export function revocarTecnico(productorId: string, tecnicoId: string) {
  return llamar<unknown>('DELETE', `/asociaciones/productor/${enc(productorId)}/tecnicos/${enc(tecnicoId)}`);
}

export function listarProductoresDelTecnico(tecnicoId: string) {
  return llamar<ProductorAsociadoInterno[]>('GET', `/asociaciones/tecnico/${enc(tecnicoId)}/productores`);
}

export function desvincularProductor(tecnicoId: string, productorId: string) {
  return llamar<unknown>('DELETE', `/asociaciones/tecnico/${enc(tecnicoId)}/productores/${enc(productorId)}`);
}
