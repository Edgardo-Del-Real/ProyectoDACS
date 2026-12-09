/**
 * Minimal HTTP client for the internal parcelas service (services/parcelas).
 *
 * The agro service does not own `Parcela` nor `Usuario` anymore: the alertas worker, the clima
 * lookup and the alertas listing ask the parcelas service (service-to-service, inside the Docker
 * network, no authentication) for the parcela, its polygon and its owner's email.
 */
import type {
  ListaParcelaIdsResponse,
  ParcelaConUsuarioInterna,
  ParcelasLoteResponse,
  UsuarioResponse,
} from '@proyectodacs/contratos';

const DEFAULT_PARCELAS_SERVICE_URL = 'http://localhost:8084';

const TIMEOUT_MS = 10_000;

export function parcelasServiceUrl(): string {
  return (process.env.PARCELAS_SERVICE_URL ?? DEFAULT_PARCELAS_SERVICE_URL).replace(/\/+$/, '');
}

export type ParcelaConUsuario = ParcelaConUsuarioInterna;

export interface ParcelaResumen {
  id: string;
  nombre: string | null;
  hectareas: number;
}

export interface UsuarioContacto {
  id: string;
  email: string;
  nombre: string | null;
}

/** What the agro code needs from the parcelas service. Injectable so tests need no network. */
export interface ParcelasClient {
  /** The parcela with its polygon and owner, or null when it does not exist. */
  obtenerParcela(parcelaId: string): Promise<ParcelaConUsuario | null>;
  /** Ids of the parcelas of a user (or one parcela); without filters, every parcela. */
  listarParcelaIds(filtro?: { userId?: string; parcelaId?: string }): Promise<Array<{ id: string }>>;
  /** Name and surface of the given parcelas (missing ids are simply absent). */
  obtenerParcelasPorIds(ids: string[]): Promise<ParcelaResumen[]>;
  /** The user (email and name for the notifications), or null when it does not exist. */
  obtenerUsuario(userId: string): Promise<UsuarioContacto | null>;
}

async function pedir<T>(path: string, init: RequestInit = {}): Promise<T | null> {
  const res = await fetch(`${parcelasServiceUrl()}${path}`, {
    ...init,
    headers: { accept: 'application/json', ...(init.headers ?? {}) },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`El servicio de parcelas respondió ${res.status}`);
  return (await res.json()) as T;
}

export const parcelasClient: ParcelasClient = {
  obtenerParcela: (parcelaId) => pedir<ParcelaConUsuario>(`/internos/parcelas/${encodeURIComponent(parcelaId)}`),

  async listarParcelaIds(filtro = {}) {
    const qs = new URLSearchParams();
    if (filtro.userId) qs.set('userId', filtro.userId);
    if (filtro.parcelaId) qs.set('parcelaId', filtro.parcelaId);
    const respuesta = await pedir<ListaParcelaIdsResponse>(`/internos/parcelas${qs.size > 0 ? `?${qs}` : ''}`);
    return respuesta?.parcelas ?? [];
  },

  async obtenerParcelasPorIds(ids) {
    if (ids.length === 0) return [];
    const respuesta = await pedir<ParcelasLoteResponse>('/internos/parcelas/lote', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ids }),
    });
    return respuesta?.parcelas ?? [];
  },

  async obtenerUsuario(userId) {
    const respuesta = await pedir<UsuarioResponse>(`/usuarios/${encodeURIComponent(userId)}`);
    return respuesta ? { id: respuesta.user.id, email: respuesta.user.email, nombre: respuesta.user.nombre } : null;
  },
};
