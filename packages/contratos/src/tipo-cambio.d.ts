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
