import type { ParcelaInterna } from '@proyectodacs/contratos';
import { obtenerParcelaConAcceso } from '../clients/parcelas.js';

/**
 * Busca una parcela verificando los permisos de acceso del usuario (US-11 CA 3). La regla vive en
 * el servicio parcelas (dueño, o técnico extensionista asociado por el productor); acá se le
 * pasa el usuario que el BFF ya autenticó.
 *
 * Si no existe o no tiene permisos devuelve null (anti-enumeración: siempre 404).
 */
export function buscarParcelaConAcceso(
  parcelaId: string,
  userId: string,
  userRol: string,
): Promise<ParcelaInterna | null> {
  return obtenerParcelaConAcceso(parcelaId, userId, userRol);
}
