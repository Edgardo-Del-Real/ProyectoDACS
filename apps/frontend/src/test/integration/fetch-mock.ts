import { vi } from 'vitest';

export type RutaMock = {
  metodo: string;
  url: RegExp | string;
  respuesta: unknown;
  status?: number;
};

interface RespuestaMock {
  ok: boolean;
  status: number;
  json: () => Promise<unknown>;
}

function coincideUrl(patron: RegExp | string, url: string): boolean {
  return patron instanceof RegExp ? patron.test(url) : url.includes(patron);
}

function resolverUrl(input: RequestInfo | URL): string {
  if (typeof input === 'string') return input;
  if (input instanceof URL) return input.toString();
  return input.url;
}

function construirRespuesta(status: number, respuesta: unknown): RespuestaMock {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => respuesta,
  };
}

/**
 * Reemplaza `globalThis.fetch` por un doble que responde según una tabla de rutas.
 *
 * No tiene efectos de importación: sólo actúa al invocarse. Las respuestas son
 * objetos planos con la forma mínima que consume el código (`ok`, `status`, `json`),
 * porque jsdom no garantiza la existencia del constructor `Response`.
 */
export function instalarFetchMock(rutas: RutaMock[]): ReturnType<typeof vi.fn> {
  const mock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit): Promise<RespuestaMock> => {
    const url = resolverUrl(input);
    const metodo = (init?.method ?? 'GET').toUpperCase();

    const ruta = rutas.find(
      (candidata) => candidata.metodo.toUpperCase() === metodo && coincideUrl(candidata.url, url),
    );

    if (!ruta) {
      return construirRespuesta(404, { message: `ruta no mockeada: ${url}` });
    }

    return construirRespuesta(ruta.status ?? 200, ruta.respuesta);
  });

  vi.stubGlobal('fetch', mock);
  return mock;
}

export function desinstalarFetchMock(): void {
  vi.unstubAllGlobals();
}
