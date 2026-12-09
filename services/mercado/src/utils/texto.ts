/**
 * Lowercases and strips accents so crop names compare reliably ("Maíz Tardío" -> "maiz tardio").
 * Same behavior as `normalizarTexto` in the BFF rotation module.
 */
export function normalizarTexto(texto: string): string {
  return texto
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .trim()
    .toLowerCase();
}
