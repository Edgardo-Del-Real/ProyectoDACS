import type { FastifyBaseLogger, FastifyPluginAsync } from 'fastify';
import type {
  ContextoParcelaSimulacion,
  ParametrosSimulacionInternalRequest,
  ParametrosSimulacionResponse,
  SimulacionInternalRequest,
  SimulacionResponse,
  TipoCambioUtilizado,
} from '@proyectodacs/contratos';
import { prisma } from '../db.js';
import {
  FUENTE_BOLSA,
  ejecutarSincronizacionCompartida,
  esCotizacionStale,
  normalizarCultivoMercado,
} from '../services/mercado.js';
import {
  ESCENARIOS_CLIMA,
  HORIZONTES_VALIDOS,
  MAX_INVERSION_POR_HA_USD,
  MAX_PRECIO_FOB_USD_TN,
  MAX_RINDE_TN_HA,
  MAX_TIPO_CAMBIO_ARS_USD,
  SimulacionValidationError,
  ejecutarSimulacionEscenarios,
  evaluarPrecioSpotFob,
  normalizarRindeHistoricoATnHa,
  obtenerPrecioFobReferenciaUsdTn,
  obtenerRindeReferenciaTnHa,
  round2,
  type ClaveEscenarioClima,
  type CultivoParametroSimulacion,
} from '../services/simulacion.js';
import { obtenerTipoCambioVigente } from '../services/tipoCambio.js';
import { normalizarTexto } from '../utils/texto.js';

interface ParametroRespaldo {
  cultivo: string;
  familiaBotanica: string;
  retencionPct: number;
  costoPorHa: number;
}

const PARAMETROS_RESPALDO: readonly ParametroRespaldo[] = [
  { cultivo: 'Soja 1ra', familiaBotanica: 'Leguminosa', retencionPct: 33.0, costoPorHa: 385.0 },
  { cultivo: 'Maíz tardío', familiaBotanica: 'Gramínea', retencionPct: 12.0, costoPorHa: 540.0 },
  { cultivo: 'Trigo pan', familiaBotanica: 'Gramínea', retencionPct: 12.0, costoPorHa: 320.0 },
  { cultivo: 'Girasol', familiaBotanica: 'Asterácea', retencionPct: 7.0, costoPorHa: 345.0 },
  { cultivo: 'Sorgo granífero', familiaBotanica: 'Gramínea', retencionPct: 12.0, costoPorHa: 310.0 },
  { cultivo: 'Cebada cervecera', familiaBotanica: 'Gramínea', retencionPct: 12.0, costoPorHa: 330.0 },
] as const;

const ERROR_RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    error: { type: 'string' },
  },
} as const;

/** TTL de 6 horas para el refresco lazy de la Bolsa de Cereales (alineado a mercado.ts). */
const TTL_SYNC_BOLSA_MS = 6 * 60 * 60 * 1000;
/** Cooldown de 5 minutos tras una falla de sincronización para no bloquear cada click del simulador. */
const COOLDOWN_FALLA_SYNC_MS = 5 * 60 * 1000;

let ultimaFallaSyncBolsaAt = 0;

interface PrecioFobSimulacion {
  valor: number;
  fuente: 'bd' | 'referencia';
  fecha: string | null;
  advertencia: string | null;
}

/**
 * Ejecuta como máximo UNA sincronización lazy de la Bolsa por ventana de 6 h (con backoff
 * ante fallas) en lugar de disparar `obtenerCotizacionesMercado` 6 veces por request.
 */
async function asegurarPreciosBolsaActualizados(logger: FastifyBaseLogger): Promise<string[]> {
  try {
    const ultimoSincronizado = await prisma.precio.findFirst({
      where: { fuente: FUENTE_BOLSA },
      orderBy: [{ fecha: 'desc' }, { createdAt: 'desc' }],
      select: { createdAt: true, fecha: true },
    });

    const yaTieneCierreVigente =
      ultimoSincronizado?.fecha != null && !esCotizacionStale(ultimoSincronizado.fecha);

    const necesitaRefresco =
      !ultimoSincronizado ||
      (!yaTieneCierreVigente &&
        Date.now() - ultimoSincronizado.createdAt.getTime() > TTL_SYNC_BOLSA_MS);

    if (!necesitaRefresco) return [];

    if (Date.now() - ultimaFallaSyncBolsaAt < COOLDOWN_FALLA_SYNC_MS) {
      return [
        'La Bolsa de Cereales no respondió recientemente; se utilizan los últimos precios disponibles.',
      ];
    }

    const res = await ejecutarSincronizacionCompartida();
    ultimaFallaSyncBolsaAt = 0;
    return res.advertencias;
  } catch (err) {
    ultimaFallaSyncBolsaAt = Date.now();
    logger.warn({ err }, '[simulacion] Error al sincronizar precios desde la Bolsa de Cereales');
    return [
      'No se pudo actualizar desde la Bolsa de Cereales; se utilizan los últimos precios disponibles.',
    ];
  }
}

/**
 * Lee el último precio spot FOB del cultivo en PostgreSQL.
 * Cumple RNF-09: si el dato en BD es válido pero está desactualizado (`stale`), lo sirve con advertencia
 * en vez de descartarlo; solo cae al valor estático de referencia si no existe ningún precio válido en BD.
 */
async function obtenerPrecioFobSimulacion(
  cultivo: string,
  fechaReferencia: Date,
): Promise<PrecioFobSimulacion> {
  const precioReferencia = obtenerPrecioFobReferenciaUsdTn(cultivo);

  try {
    const cultivoMercado = normalizarCultivoMercado(cultivo);
    const precioSpot = await prisma.precio.findFirst({
      where: {
        cultivo: cultivoMercado,
        posicion: 'DISPONIBLE',
        fuente: FUENTE_BOLSA,
      },
      orderBy: { fecha: 'desc' },
      select: { valor: true, fecha: true, moneda: true },
    });

    const evaluacion = evaluarPrecioSpotFob(precioSpot, fechaReferencia);

    if (!precioSpot || evaluacion.estado === 'invalido') {
      return {
        valor: precioReferencia,
        fuente: 'referencia',
        fecha: null,
        advertencia: null,
      };
    }

    if (evaluacion.estado === 'stale') {
      return {
        valor: round2(precioSpot.valor),
        fuente: 'bd',
        fecha: evaluacion.fechaIso,
        advertencia: `Para ${cultivo}, se utilizó la última cotización FOB guardada (${round2(precioSpot.valor)} USD/tn del ${evaluacion.fechaIso}, desactualizada).`,
      };
    }

    return {
      valor: round2(precioSpot.valor),
      fuente: 'bd',
      fecha: evaluacion.fechaIso,
      advertencia: null,
    };
  } catch {
    return {
      valor: precioReferencia,
      fuente: 'referencia',
      fecha: null,
      advertencia: null,
    };
  }
}

interface CatalogoEconomicoResultado {
  catalogo: CultivoParametroSimulacion[];
  advertenciasGenerales: string[];
  advertenciasPorCultivo: Map<string, string[]>;
}

/**
 * Combina el catálogo de cultivos (enviado por el BFF), `ParametroEconomico`, el historial de
 * rindes de la parcela (normalizados de `qq/ha` a `tn/ha`) y los últimos precios spot FOB de `Precio`.
 */
async function cargarCatalogoEconomico(
  contexto: ContextoParcelaSimulacion,
  logger: FastifyBaseLogger,
): Promise<CatalogoEconomicoResultado> {
  const advertenciasGenerales: string[] = [];
  const advertenciasPorCultivo = new Map<string, string[]>();
  const fechaReferencia = new Date();

  const cultivosDb = contexto.cultivos;
  const campaniasConRinde = contexto.rindesHistoricos;

  const [advBolsa, parametrosDb] = await Promise.all([
    asegurarPreciosBolsaActualizados(logger),
    prisma.parametroEconomico.findMany({
      where: { fechaVigenteDesde: { lte: fechaReferencia } },
      orderBy: [{ fechaVigenteDesde: 'desc' }, { createdAt: 'desc' }],
      select: { cultivo: true, retencionPct: true, costoPorHa: true },
    }),
  ]);

  advertenciasGenerales.push(...advBolsa);

  const mapaParametros = new Map<string, { retencionPct: number; costoPorHa: number }>();
  for (const p of parametrosDb) {
    const clave = normalizarTexto(p.cultivo);
    if (!mapaParametros.has(clave)) {
      mapaParametros.set(clave, {
        retencionPct: p.retencionPct,
        costoPorHa: p.costoPorHa,
      });
    }
  }

  // Promedio de rendimientos reales registrados en la parcela por cultivo (normalizados a tn/ha)
  const acumRindes = new Map<string, { suma: number; cuenta: number }>();
  for (const c of campaniasConRinde) {
    if (typeof c.rindeReal !== 'number' || c.rindeReal <= 0) continue;
    const rindeRef = obtenerRindeReferenciaTnHa(c.cultivo);
    const rindeNormalizadoTn = normalizarRindeHistoricoATnHa(c.rindeReal, rindeRef);
    if (rindeNormalizadoTn === null) continue;

    const clave = normalizarTexto(c.cultivo);
    const prev = acumRindes.get(clave) ?? { suma: 0, cuenta: 0 };
    acumRindes.set(clave, { suma: prev.suma + rindeNormalizadoTn, cuenta: prev.cuenta + 1 });
  }

  const baseCultivos =
    cultivosDb.length > 0
      ? cultivosDb.map((c) => ({ nombre: c.nombre, familiaBotanica: c.familiaBotanica }))
      : PARAMETROS_RESPALDO.map((p) => ({
          nombre: p.cultivo,
          familiaBotanica: p.familiaBotanica,
        }));

  if (cultivosDb.length === 0 || parametrosDb.length === 0) {
    advertenciasGenerales.push(
      'El catálogo económico en base de datos está incompleto; se aplicaron valores base de referencia (ejecutá db:seed para persistirlos).',
    );
  }

  const catalogo = await Promise.all(
    baseCultivos.map(async (c): Promise<CultivoParametroSimulacion> => {
      const clave = normalizarTexto(c.nombre);
      const paramDb = mapaParametros.get(clave);
      const respaldo = PARAMETROS_RESPALDO.find((r) => normalizarTexto(r.cultivo) === clave);

      const retencionPct = paramDb?.retencionPct ?? respaldo?.retencionPct ?? 12.0;
      const costoBasePorHaUsd = paramDb?.costoPorHa ?? respaldo?.costoPorHa ?? 350.0;

      const rindeHist = acumRindes.get(clave);
      const rindeHistoricoParcelaTnHa =
        rindeHist && rindeHist.cuenta > 0 ? round2(rindeHist.suma / rindeHist.cuenta) : null;

      const precio = await obtenerPrecioFobSimulacion(c.nombre, fechaReferencia);
      if (precio.advertencia) {
        const lista = advertenciasPorCultivo.get(clave) ?? [];
        lista.push(precio.advertencia);
        advertenciasPorCultivo.set(clave, lista);
      }

      return {
        cultivo: c.nombre,
        familiaBotanica: c.familiaBotanica,
        retencionPct,
        costoBasePorHaUsd,
        rindeBaseTnHa: obtenerRindeReferenciaTnHa(c.nombre),
        rindeHistoricoParcelaTnHa,
        precioFobUsdTn: precio.valor,
        fuentePrecio: precio.fuente,
        fechaPrecio: precio.fecha,
      };
    }),
  );

  return { catalogo, advertenciasGenerales, advertenciasPorCultivo };
}

/** Parcela-domain data the BFF sends after checking ownership. */
const CONTEXTO_PARCELA_PROPERTIES = {
  parcela: {
    type: 'object',
    required: ['id', 'nombre', 'hectareas'],
    properties: {
      id: { type: 'string', minLength: 1 },
      nombre: { type: ['string', 'null'] },
      hectareas: { type: 'number', minimum: 0 },
    },
  },
  cultivos: {
    type: 'array',
    items: {
      type: 'object',
      required: ['nombre', 'familiaBotanica'],
      properties: {
        nombre: { type: 'string' },
        familiaBotanica: { type: 'string' },
      },
    },
  },
  rindesHistoricos: {
    type: 'array',
    items: {
      type: 'object',
      required: ['cultivo', 'rindeReal'],
      properties: {
        cultivo: { type: 'string' },
        rindeReal: { type: 'number' },
      },
    },
  },
} as const;

const CONTEXTO_PARCELA_REQUIRED = ['parcela', 'cultivos', 'rindesHistoricos'] as const;

/**
 * Internal simulation routes (US-10). The BFF owns authentication and parcela ownership:
 * these routes only run the economic model with the data they receive.
 */
export const simulacionRoutes: FastifyPluginAsync = async (app) => {
  /** POST /simulacion/parametros — economic parameters, prices and tipo de cambio for screen P7. */
  app.post<{ Body: ParametrosSimulacionInternalRequest }>(
    '/parametros',
    {
      schema: {
        tags: ['Simulacion'],
        summary: 'Parámetros económicos, precios y tipo de cambio para simular escenarios (US-10)',
        body: {
          type: 'object',
          required: [...CONTEXTO_PARCELA_REQUIRED],
          properties: CONTEXTO_PARCELA_PROPERTIES,
        },
        response: {
          500: ERROR_RESPONSE_SCHEMA,
        },
      },
    },
    async (request, reply): Promise<ParametrosSimulacionResponse | undefined> => {
      try {
        const { parcela } = request.body;

        const [{ catalogo, advertenciasGenerales, advertenciasPorCultivo }, tipoCambio] =
          await Promise.all([
            cargarCatalogoEconomico(request.body, request.log),
            obtenerTipoCambioVigente(),
          ]);

        const advertenciasCultivos = Array.from(advertenciasPorCultivo.values()).flat();
        const todasAdvertencias = Array.from(
          new Set([
            ...advertenciasGenerales,
            ...advertenciasCultivos,
            ...(tipoCambio.advertencia ? [tipoCambio.advertencia] : []),
          ]),
        );

        return {
          parcela: {
            id: parcela.id,
            nombre: parcela.nombre,
            hectareas: round2(parcela.hectareas),
          },
          cultivos: catalogo,
          tipoCambio,
          escenariosClima: ESCENARIOS_CLIMA,
          horizontesValidos: HORIZONTES_VALIDOS,
          advertencias: todasAdvertencias,
        };
      } catch (error) {
        request.log.error(error);
        await reply.code(500).send({ error: 'No se pudieron obtener los parámetros de simulación' });
        return undefined;
      }
    },
  );

  /** POST /simulacion/ejecutar — runs and compares 1 to 4 financial scenarios at 1, 3 or 5 years. */
  app.post<{ Body: SimulacionInternalRequest }>(
    '/ejecutar',
    {
      schema: {
        tags: ['Simulacion'],
        summary: 'Simular y comparar escenarios de rentabilidad por cultivo, inversión y clima (US-10)',
        body: {
          type: 'object',
          required: [...CONTEXTO_PARCELA_REQUIRED, 'horizonteAnios', 'escenarios'],
          properties: {
            ...CONTEXTO_PARCELA_PROPERTIES,
            horizonteAnios: { type: 'integer', enum: [1, 3, 5] },
            tipoCambioOverride: {
              type: 'number',
              exclusiveMinimum: 0,
              maximum: MAX_TIPO_CAMBIO_ARS_USD,
            },
            escenarios: {
              type: 'array',
              minItems: 1,
              maxItems: 4,
              items: {
                type: 'object',
                required: ['cultivo'],
                properties: {
                  id: { type: 'string', minLength: 1, maxLength: 60 },
                  nombre: { type: 'string', minLength: 1, maxLength: 100 },
                  cultivo: { type: 'string', minLength: 2, maxLength: 80 },
                  inversionPorHaUsd: {
                    type: 'number',
                    exclusiveMinimum: 0,
                    maximum: MAX_INVERSION_POR_HA_USD,
                  },
                  escenarioClima: {
                    type: 'string',
                    enum: ['normal', 'favorable', 'seco', 'sequia_severa', 'heladas'],
                  },
                  rindeBaseTnHa: {
                    type: 'number',
                    exclusiveMinimum: 0,
                    maximum: MAX_RINDE_TN_HA,
                  },
                  precioFobUsdOverride: {
                    type: 'number',
                    exclusiveMinimum: 0,
                    maximum: MAX_PRECIO_FOB_USD_TN,
                  },
                },
              },
            },
          },
        },
        response: {
          400: ERROR_RESPONSE_SCHEMA,
          500: ERROR_RESPONSE_SCHEMA,
        },
      },
    },
    async (request, reply): Promise<SimulacionResponse | undefined> => {
      try {
        const { parcela, horizonteAnios, tipoCambioOverride, escenarios } = request.body;

        const { catalogo, advertenciasGenerales, advertenciasPorCultivo } =
          await cargarCatalogoEconomico(request.body, request.log);

        let tipoCambioUtilizado: TipoCambioUtilizado;
        if (tipoCambioOverride !== undefined) {
          tipoCambioUtilizado = {
            valor: round2(tipoCambioOverride),
            monedaBase: 'USD',
            monedaCotizada: 'ARS',
            fecha: new Date().toISOString().slice(0, 10),
            fuente: 'manual',
            descripcionFuente: 'Tipo de cambio definido manualmente para la simulación',
            stale: false,
            advertencia: null,
          };
        } else {
          tipoCambioUtilizado = await obtenerTipoCambioVigente();
        }

        const resultado = ejecutarSimulacionEscenarios({
          hectareas: parcela.hectareas,
          horizonteAnios,
          tipoCambioArsUsd: tipoCambioUtilizado.valor,
          catalogoEconomico: catalogo,
          escenarios: escenarios.map((e) => ({
            ...e,
            escenarioClima: (e.escenarioClima ?? 'normal') as ClaveEscenarioClima,
          })),
        });

        // Solo incluir advertencias de precios de los cultivos efectivamente simulados
        const advCultivosSimulados: string[] = [];
        for (const esc of resultado.escenarios) {
          const advs = advertenciasPorCultivo.get(normalizarTexto(esc.cultivoPrincipal));
          if (advs) advCultivosSimulados.push(...advs);
        }

        const advertencias = Array.from(
          new Set([
            ...advertenciasGenerales,
            ...advCultivosSimulados,
            ...(tipoCambioUtilizado.advertencia ? [tipoCambioUtilizado.advertencia] : []),
            ...resultado.advertencias,
          ]),
        );

        return {
          parcela: {
            id: parcela.id,
            nombre: parcela.nombre,
            hectareas: resultado.hectareas,
          },
          fechaSimulacion: new Date().toISOString(),
          horizonteAnios: resultado.horizonteAnios,
          tipoCambioUtilizado,
          escenarios: resultado.escenarios,
          comparacion: resultado.comparacion,
          advertencias,
        };
      } catch (error) {
        if (error instanceof SimulacionValidationError) {
          await reply.code(400).send({ error: error.message });
          return undefined;
        }
        request.log.error(error);
        await reply.code(500).send({ error: 'No se pudo ejecutar la simulación de escenarios' });
        return undefined;
      }
    },
  );
};
