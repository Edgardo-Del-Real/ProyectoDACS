/**
 * Minimal HTTP client for the internal mercado service (services/mercado).
 *
 * The recomendación needs the latest price of every crop. The agro service asks mercado directly
 * (service-to-service, inside the Docker network, no authentication) so the BFF does not have to
 * orchestrate one price call per crop.
 */
import type { UltimoPrecioCultivoResponse } from '@proyectodacs/contratos';

const DEFAULT_MERCADO_SERVICE_URL = 'http://localhost:8082';

/** Same budget the BFF used: the price lookup may trigger the lazy Bolsa de Cereales sync. */
const TIMEOUT_MS = 30_000;

export function mercadoServiceUrl(): string {
  return (process.env.MERCADO_SERVICE_URL ?? DEFAULT_MERCADO_SERVICE_URL).replace(/\/+$/, '');
}

export interface UltimoPrecioCultivo {
  valor: number;
  fecha: Date;
  moneda: string;
}

/** Latest price for a crop (spot first), or null when there is none. Throws if mercado fails. */
export async function obtenerUltimoPrecioCultivo(
  cultivo: string,
): Promise<UltimoPrecioCultivo | null> {
  const qs = new URLSearchParams({ cultivo });
  const res = await fetch(`${mercadoServiceUrl()}/precios/ultimo?${qs}`, {
    headers: { accept: 'application/json' },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`El servicio de mercado respondió ${res.status}`);
  const { precio } = (await res.json()) as UltimoPrecioCultivoResponse;
  return precio ? { ...precio, fecha: new Date(precio.fecha) } : null;
}
