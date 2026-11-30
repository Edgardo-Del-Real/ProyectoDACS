import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ApiError } from '../api/http';
import {
  COLORES_ESCENARIOS,
  ejecutarSimulacion,
  obtenerParametrosSimulacion,
  type ClaveEscenarioClima,
  type CultivoParametroSimulacion,
  type HorizonteSimulacion,
  type ParametrosSimulacionResponse,
  type SimulacionResponse,
} from '../api/simulacion';
import { GraficoComparativoSimulacion } from '../components/GraficoComparativoSimulacion';

type NivelInversion = 'baja' | 'estandar' | 'alta' | 'personalizada';

interface EscenarioForm {
  id: string;
  nombre: string;
  cultivo: string;
  nivelInversion: NivelInversion;
  inversionPorHaUsd: string;
  escenarioClima: ClaveEscenarioClima;
}

const LETRAS = ['A', 'B', 'C', 'D'];

const OPCIONES_INVERSION: readonly {
  clave: Exclude<NivelInversion, 'personalizada'>;
  etiqueta: string;
  multiplicador: number;
  detalle: string;
}[] = [
  { clave: 'baja', etiqueta: 'Baja (-20%)', multiplicador: 0.8, detalle: 'Menor costo directo presupuestado' },
  { clave: 'estandar', etiqueta: 'Estándar', multiplicador: 1.0, detalle: 'Costo directo de referencia' },
  { clave: 'alta', etiqueta: 'Alta (+20%)', multiplicador: 1.2, detalle: 'Mayor costo directo presupuestado' },
] as const;

function calcularInversionPorNivel(costoBase: number, nivel: NivelInversion): number {
  const opcion = OPCIONES_INVERSION.find((o) => o.clave === nivel);
  return Math.round(costoBase * (opcion?.multiplicador ?? 1));
}

function formatearUsd(valor: number): string {
  return `USD ${valor.toLocaleString('es-AR', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function formatearArs(valor: number): string {
  return `$ ${valor.toLocaleString('es-AR', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  })}`;
}

function formatearMontoEnMoneda(
  valorUsd: number,
  tipoCambio: number,
  moneda: 'USD' | 'ARS',
): string {
  if (moneda === 'USD') {
    return formatearUsd(valorUsd);
  }
  return `${formatearArs(Math.round(valorUsd * tipoCambio))} ARS`;
}

function crearEscenarioDesdeCultivo(
  cultivoInfo: CultivoParametroSimulacion,
  indice: number,
  escId: string,
  clima: ClaveEscenarioClima = 'normal',
): EscenarioForm {
  const letra = LETRAS[indice] ?? String(indice + 1);
  return {
    id: escId,
    nombre: `Escenario ${letra} — ${cultivoInfo.cultivo}`,
    cultivo: cultivoInfo.cultivo,
    nivelInversion: 'estandar',
    inversionPorHaUsd: String(cultivoInfo.costoBasePorHaUsd),
    escenarioClima: clima,
  };
}

export function SimulacionParcela() {
  const { id } = useParams<{ id: string }>();

  const [parametros, setParametros] = useState<ParametrosSimulacionResponse | null>(null);
  const [cargandoParametros, setCargandoParametros] = useState(true);
  const [errorCarga, setErrorCarga] = useState<string | null>(null);

  const [horizonteAnios, setHorizonteAnios] = useState<HorizonteSimulacion>(3);
  const [moneda, setMoneda] = useState<'USD' | 'ARS'>('USD');
  const [usarTipoCambioManual, setUsarTipoCambioManual] = useState(false);
  const [tipoCambioManual, setTipoCambioManual] = useState<string>('');
  const [escenariosForm, setEscenariosForm] = useState<EscenarioForm[]>([]);
  const [hayCambiosSinSimular, setHayCambiosSinSimular] = useState(false);

  const [resultado, setResultado] = useState<SimulacionResponse | null>(null);
  const [simulando, setSimulando] = useState(false);
  const [errorSimulacion, setErrorSimulacion] = useState<string | null>(null);
  const [escenarioDetalleId, setEscenarioDetalleId] = useState<string | null>(null);

  const simulacionAbortRef = useRef<AbortController | null>(null);
  const idSeqRef = useRef(0);
  const siguienteIdEscenario = useCallback(() => {
    idSeqRef.current += 1;
    return `esc-${idSeqRef.current}`;
  }, []);

  const correrSimulacion = useCallback(
    async (
      parcelaId: string,
      horizonte: HorizonteSimulacion,
      listaEscenarios: EscenarioForm[],
      aplicarTcManual: boolean,
      tcManual: string,
    ) => {
      // Cancelar cualquier simulación anterior en vuelo para evitar race conditions
      simulacionAbortRef.current?.abort();
      const controller = new AbortController();
      simulacionAbortRef.current = controller;

      setSimulando(true);
      setErrorSimulacion(null);

      try {
        if (aplicarTcManual && tcManual.trim() === '') {
          setErrorSimulacion(
            'Ingresá un tipo de cambio manual mayor a 0 o desmarcá "Probar con otro dólar".',
          );
          setSimulando(false);
          return false;
        }

        const tcOverrideNum = aplicarTcManual ? Number(tcManual) : undefined;
        if (tcOverrideNum !== undefined && (!Number.isFinite(tcOverrideNum) || tcOverrideNum <= 0)) {
          setErrorSimulacion('El tipo de cambio manual debe ser un número mayor a 0.');
          setSimulando(false);
          return false;
        }

        const payloadEscenarios = listaEscenarios.map((esc) => {
          const inv = Number(esc.inversionPorHaUsd);
          if (!Number.isFinite(inv) || inv <= 0) {
            throw new Error(`La inversión por hectárea en "${esc.nombre}" debe ser mayor a 0.`);
          }
          // No se envía `rindeBaseTnHa`: el backend aplica automáticamente el historial
          // real de la parcela (CampaniaCultivo) o el promedio de referencia INTA.
          return {
            id: esc.id,
            nombre: esc.nombre.trim() || esc.cultivo,
            cultivo: esc.cultivo,
            inversionPorHaUsd: inv,
            escenarioClima: esc.escenarioClima,
          };
        });

        const data = await ejecutarSimulacion(
          parcelaId,
          {
            horizonteAnios: horizonte,
            ...(tcOverrideNum !== undefined ? { tipoCambioOverride: tcOverrideNum } : {}),
            escenarios: payloadEscenarios,
          },
          controller.signal,
        );

        if (controller.signal.aborted) return false;

        setResultado(data);
        setHorizonteAnios(data.horizonteAnios);
        setHayCambiosSinSimular(false);
        setEscenarioDetalleId((prev) =>
          prev && data.escenarios.some((e) => e.id === prev)
            ? prev
            : (data.escenarios[0]?.id ?? null),
        );
        return true;
      } catch (err) {
        if (controller.signal.aborted) return false;
        if (err instanceof ApiError) {
          setErrorSimulacion(err.message);
        } else if (err instanceof Error) {
          setErrorSimulacion(err.message);
        } else {
          setErrorSimulacion('No se pudo ejecutar la simulación.');
        }
        return false;
      } finally {
        if (!controller.signal.aborted) {
          setSimulando(false);
        }
      }
    },
    [],
  );

  useEffect(() => {
    if (!id) return;
    const parcelaId = id;
    const controller = new AbortController();

    async function inicializar() {
      // Resetear estado previo al cambiar de parcela para evitar desincronización visual
      setCargandoParametros(true);
      setErrorCarga(null);
      setErrorSimulacion(null);
      setResultado(null);
      setEscenariosForm([]);
      setEscenarioDetalleId(null);
      setHorizonteAnios(3);
      setUsarTipoCambioManual(false);
      setTipoCambioManual('');
      setHayCambiosSinSimular(false);

      try {
        const data = await obtenerParametrosSimulacion(parcelaId, controller.signal);
        if (controller.signal.aborted) return;
        setParametros(data);

        if (data.cultivos.length > 0) {
          const primero = data.cultivos[0];
          const segundo = data.cultivos[1] ?? data.cultivos[0];
          const iniciales: EscenarioForm[] = [
            crearEscenarioDesdeCultivo(primero, 0, siguienteIdEscenario(), 'normal'),
            data.cultivos.length > 1
              ? crearEscenarioDesdeCultivo(segundo, 1, siguienteIdEscenario(), 'normal')
              : {
                  ...crearEscenarioDesdeCultivo(primero, 1, siguienteIdEscenario(), 'seco'),
                  nombre: `Escenario B — ${primero.cultivo} (Clima seco)`,
                },
          ];
          setEscenariosForm(iniciales);
          await correrSimulacion(parcelaId, 3, iniciales, false, '');
        }
      } catch (err) {
        if (controller.signal.aborted) return;
        setErrorCarga(
          err instanceof ApiError
            ? err.message
            : 'No se pudieron cargar los parámetros de simulación.',
        );
      } finally {
        if (!controller.signal.aborted) {
          setCargandoParametros(false);
        }
      }
    }

    void inicializar();
    return () => {
      controller.abort();
      simulacionAbortRef.current?.abort();
    };
  }, [id, correrSimulacion, siguienteIdEscenario]);

  const buscarCultivo = (nombre: string): CultivoParametroSimulacion | undefined =>
    parametros?.cultivos.find((c) => c.cultivo === nombre);

  const handleCambiarCultivo = (escId: string, nuevoCultivo: string) => {
    const info = buscarCultivo(nuevoCultivo);
    setHayCambiosSinSimular(true);
    setEscenariosForm((prev) =>
      prev.map((esc, idx) => {
        if (esc.id !== escId) return esc;
        const letra = LETRAS[idx] ?? String(idx + 1);
        const nivelSiguiente: NivelInversion =
          esc.nivelInversion === 'personalizada' ? 'estandar' : esc.nivelInversion;
        const costoCalculado = info
          ? calcularInversionPorNivel(info.costoBasePorHaUsd, nivelSiguiente)
          : Number(esc.inversionPorHaUsd);
        const esNombreAutomatico =
          esc.nombre.trim() === '' || /^Escenario [A-Z0-9]+ — /.test(esc.nombre);
        return {
          ...esc,
          cultivo: nuevoCultivo,
          nombre: esNombreAutomatico ? `Escenario ${letra} — ${nuevoCultivo}` : esc.nombre,
          nivelInversion: nivelSiguiente,
          inversionPorHaUsd: String(costoCalculado),
        };
      }),
    );
  };

  const handleSeleccionarNivelInversion = (escId: string, nivel: NivelInversion) => {
    setHayCambiosSinSimular(true);
    setEscenariosForm((prev) =>
      prev.map((esc) => {
        if (esc.id !== escId) return esc;
        const info = buscarCultivo(esc.cultivo);
        if (nivel === 'personalizada') {
          return { ...esc, nivelInversion: 'personalizada' };
        }
        const monto = info
          ? calcularInversionPorNivel(info.costoBasePorHaUsd, nivel)
          : Number(esc.inversionPorHaUsd);
        return {
          ...esc,
          nivelInversion: nivel,
          inversionPorHaUsd: String(monto),
        };
      }),
    );
  };

  const handleActualizarCampo = (
    escId: string,
    campo: 'nombre' | 'inversionPorHaUsd' | 'escenarioClima',
    valor: string,
  ) => {
    setHayCambiosSinSimular(true);
    setEscenariosForm((prev) =>
      prev.map((esc) => (esc.id === escId ? { ...esc, [campo]: valor } : esc)),
    );
  };

  const handleAgregarEscenario = () => {
    if (!parametros || escenariosForm.length >= 4) return;
    const usados = new Set(escenariosForm.map((e) => e.cultivo));
    const siguienteCultivo =
      parametros.cultivos.find((c) => !usados.has(c.cultivo)) ?? parametros.cultivos[0];
    if (!siguienteCultivo) return;

    const nuevo = crearEscenarioDesdeCultivo(
      siguienteCultivo,
      escenariosForm.length,
      siguienteIdEscenario(),
      'normal',
    );
    setHayCambiosSinSimular(true);
    setEscenariosForm((prev) => [...prev, nuevo]);
  };

  const handleDuplicarEscenario = (origen: EscenarioForm) => {
    if (escenariosForm.length >= 4) return;
    const climaAlternativo: ClaveEscenarioClima =
      origen.escenarioClima === 'normal' ? 'seco' : 'normal';
    const copia: EscenarioForm = {
      ...origen,
      id: siguienteIdEscenario(),
      nombre: `${origen.nombre} (${climaAlternativo === 'seco' ? 'Seco' : 'Copia'})`,
      escenarioClima: climaAlternativo,
    };
    setHayCambiosSinSimular(true);
    setEscenariosForm((prev) => [...prev, copia]);
  };

  const handleEliminarEscenario = (escId: string) => {
    if (escenariosForm.length <= 1) return;
    setHayCambiosSinSimular(true);
    setEscenariosForm((prev) => prev.filter((e) => e.id !== escId));
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!id) return;
    void correrSimulacion(
      id,
      horizonteAnios,
      escenariosForm,
      usarTipoCambioManual,
      tipoCambioManual,
    );
  };

  const handleCambiarHorizonte = (nuevoHorizonte: HorizonteSimulacion) => {
    if (id && escenariosForm.length > 0) {
      void correrSimulacion(
        id,
        nuevoHorizonte,
        escenariosForm,
        usarTipoCambioManual,
        tipoCambioManual,
      );
    } else {
      setHorizonteAnios(nuevoHorizonte);
    }
  };

  const handleToggleTipoCambioManual = (activado: boolean) => {
    setUsarTipoCambioManual(activado);
    if (!activado) {
      setTipoCambioManual('');
      if (id && escenariosForm.length > 0) {
        void correrSimulacion(id, horizonteAnios, escenariosForm, false, '');
      }
    } else if (parametros && tipoCambioManual.trim() === '') {
      setTipoCambioManual(String(parametros.tipoCambio.valor));
    }
  };

  if (!id) {
    return (
      <div className="max-w-5xl mx-auto px-4 py-8">
        <div className="bg-white p-6 rounded-2xl border border-red-200 text-red-700 text-sm">
          No se identificó la parcela solicitada.
        </div>
      </div>
    );
  }

  if (cargandoParametros) {
    return (
      <div className="max-w-5xl mx-auto px-4 py-12 text-center space-y-3">
        <div className="inline-block w-8 h-8 border-4 border-emerald-200 border-t-emerald-600 rounded-full animate-spin" />
        <p className="text-sm text-slate-600 font-medium">
          Cargando parámetros económicos, precios vigentes y tipo de cambio...
        </p>
      </div>
    );
  }

  if (errorCarga || !parametros) {
    return (
      <div className="max-w-5xl mx-auto px-4 py-8 space-y-4">
        <div
          role="alert"
          className="bg-white p-6 rounded-2xl border border-red-200 shadow-sm space-y-4"
        >
          <div className="flex items-center gap-3 text-red-600">
            <span className="text-2xl">⚠️</span>
            <h1 className="text-xl font-bold">No se pudo cargar el simulador</h1>
          </div>
          <p className="text-sm text-slate-700 bg-red-50 p-4 rounded-xl border border-red-100">
            {errorCarga ?? 'Ocurrió un error inesperado.'}
          </p>
          <Link
            to={`/parcelas/${id}`}
            className="inline-flex items-center gap-2 px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-semibold rounded-xl transition"
          >
            ← Volver a la parcela
          </Link>
        </div>
      </div>
    );
  }

  const tipoCambioMostrar = resultado?.tipoCambioUtilizado ?? parametros.tipoCambio;
  const advertenciasMostrar = resultado?.advertencias ?? parametros.advertencias;
  const escenarioDetalle =
    resultado?.escenarios.find((e) => e.id === escenarioDetalleId) ??
    resultado?.escenarios[0] ??
    null;

  return (
    <div className="max-w-6xl mx-auto px-4 py-6 sm:py-8 space-y-6">
      {/* Encabezado */}
      <header className="bg-white p-6 rounded-2xl border border-slate-200 shadow-sm flex flex-col md:flex-row md:items-center md:justify-between gap-4">
        <div>
          <Link
            to={`/parcelas/${id}`}
            className="inline-flex items-center gap-1 px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold rounded-xl transition"
          >
            ← Volver a la parcela
          </Link>
          <h1 className="text-2xl sm:text-3xl font-bold text-slate-900 mt-3">
            Simulación de escenarios
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 mt-1">
            Compará margen bruto estimado cambiando cultivo, nivel de inversión o supuesto
            climático a 1, 3 o 5 años, con retenciones y tipo de cambio vigentes.
          </p>
          <div className="flex flex-wrap items-center gap-2 mt-3">
            <span className="text-xs font-semibold px-2.5 py-1 rounded-full bg-slate-100 text-slate-700">
              🌾 {parametros.parcela.nombre || 'Parcela sin nombre'}
            </span>
            <span className="text-xs font-semibold px-2.5 py-1 rounded-full bg-emerald-50 text-emerald-800 border border-emerald-200">
              {parametros.parcela.hectareas.toFixed(2)} ha
            </span>
            <span
              className={`text-xs font-semibold px-2.5 py-1 rounded-full border ${
                tipoCambioMostrar.stale
                  ? 'bg-amber-50 text-amber-800 border-amber-200'
                  : 'bg-blue-50 text-blue-800 border-blue-200'
              }`}
              title={tipoCambioMostrar.descripcionFuente}
            >
              💵 TC: $ {tipoCambioMostrar.valor.toLocaleString('es-AR')} ARS/USD (
              {tipoCambioMostrar.fuente.toUpperCase()} · {tipoCambioMostrar.fecha})
            </span>
          </div>
        </div>

        {/* Moneda de visualización */}
        <div className="flex items-center gap-2 self-start md:self-center">
          <span className="text-xs font-semibold text-slate-500">Ver en:</span>
          <div className="inline-flex rounded-xl bg-slate-100 p-1">
            {(['USD', 'ARS'] as const).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setMoneda(m)}
                className={`px-3 py-1.5 text-xs font-bold rounded-lg transition ${
                  moneda === m
                    ? 'bg-white text-emerald-700 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {m}
              </button>
            ))}
          </div>
        </div>
      </header>

      {/* Advertencias de fallback / precios de referencia */}
      {advertenciasMostrar.length > 0 && (
        <div className="rounded-2xl p-4 bg-amber-50 border border-amber-200 text-amber-900 text-xs sm:text-sm space-y-1">
          <p className="font-bold flex items-center gap-1.5">
            <span>ℹ️</span> Datos de respaldo o referencias utilizadas
          </p>
          <ul className="list-disc pl-5 space-y-0.5">
            {advertenciasMostrar.map((adv, idx) => (
              <li key={idx}>{adv}</li>
            ))}
          </ul>
        </div>
      )}

      {/* Formulario de configuración y escenarios */}
      <form onSubmit={handleSubmit} className="space-y-5">
        {/* Barra de controles globales */}
        <section className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm space-y-4">
          <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
            <div className="flex flex-wrap items-end gap-5">
              {/* Selector de horizonte 1 / 3 / 5 años */}
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1.5">
                  Horizonte de proyección
                </label>
                <div className="inline-flex rounded-xl bg-slate-100 p-1">
                  {parametros.horizontesValidos.map((h) => (
                    <button
                      key={h}
                      type="button"
                      onClick={() => handleCambiarHorizonte(h)}
                      className={`px-3.5 py-1.5 text-xs sm:text-sm font-semibold rounded-lg transition ${
                        horizonteAnios === h
                          ? 'bg-emerald-600 text-white shadow-sm'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {h} {h === 1 ? 'año' : 'años'}
                    </button>
                  ))}
                </div>
              </div>

              {/* Opción oculta por defecto para probar otro tipo de cambio */}
              <div className="flex flex-wrap items-center gap-3 pb-1">
                <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-600 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={usarTipoCambioManual}
                    onChange={(e) => handleToggleTipoCambioManual(e.target.checked)}
                    className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                  />
                  Probar con otro dólar (opcional)
                </label>

                {usarTipoCambioManual && (
                  <div className="flex items-center gap-1.5">
                    <span className="text-xs text-slate-500">$</span>
                    <input
                      id="tc-manual"
                      type="number"
                      step="0.01"
                      min="1"
                      aria-label="Tipo de cambio manual ARS por USD"
                      value={tipoCambioManual}
                      onChange={(e) => {
                        setTipoCambioManual(e.target.value);
                        setHayCambiosSinSimular(true);
                      }}
                      className="w-32 px-2.5 py-1.5 text-sm border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-500"
                    />
                    <span className="text-xs text-slate-500">ARS/USD</span>
                  </div>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={handleAgregarEscenario}
                disabled={escenariosForm.length >= 4}
                className="px-3.5 py-2 text-xs sm:text-sm font-semibold text-emerald-700 bg-emerald-50 hover:bg-emerald-100 disabled:opacity-50 border border-emerald-200 rounded-xl transition"
              >
                + Agregar escenario ({escenariosForm.length}/4)
              </button>
              <button
                type="submit"
                disabled={simulando}
                className={`px-5 py-2 disabled:bg-slate-400 text-white text-xs sm:text-sm font-semibold rounded-xl shadow-sm transition ${
                  hayCambiosSinSimular
                    ? 'bg-amber-600 hover:bg-amber-700 ring-2 ring-amber-200'
                    : 'bg-emerald-600 hover:bg-emerald-700'
                }`}
              >
                {simulando
                  ? 'Calculando...'
                  : hayCambiosSinSimular
                    ? 'Simular cambios'
                    : 'Simular y comparar'}
              </button>
            </div>
          </div>
          {hayCambiosSinSimular && (
            <p className="text-xs font-medium text-amber-800 bg-amber-50 border border-amber-200 rounded-xl px-3 py-2">
              Modificaste los supuestos de la simulación. Presioná{' '}
              <strong>Simular cambios</strong> para actualizar los resultados y el gráfico.
            </p>
          )}
        </section>

        {/* Tarjetas editables de cada escenario */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {escenariosForm.map((esc, idx) => {
            const color = COLORES_ESCENARIOS[idx % COLORES_ESCENARIOS.length];
            const cultivoInfo = buscarCultivo(esc.cultivo);
            const rindeReferencia = cultivoInfo
              ? (cultivoInfo.rindeHistoricoParcelaTnHa ?? cultivoInfo.rindeBaseTnHa)
              : null;
            const origenRinde =
              cultivoInfo?.rindeHistoricoParcelaTnHa !== null && cultivoInfo
                ? 'tu historial del lote'
                : 'referencia INTA';

            const invNum = Number(esc.inversionPorHaUsd);
            const invFueraDeRangoTipico =
              esc.nivelInversion === 'personalizada' &&
              cultivoInfo &&
              Number.isFinite(invNum) &&
              (invNum < cultivoInfo.costoBasePorHaUsd * 0.5 ||
                invNum > cultivoInfo.costoBasePorHaUsd * 2);

            return (
              <div
                key={esc.id}
                className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm space-y-4"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 flex-1 min-w-0">
                    <span className={`w-3 h-3 rounded-full shrink-0 ${color.dot}`} />
                    <input
                      type="text"
                      value={esc.nombre}
                      onChange={(e) => handleActualizarCampo(esc.id, 'nombre', e.target.value)}
                      aria-label={`Nombre del escenario ${idx + 1}`}
                      className="w-full text-sm font-bold text-slate-900 bg-slate-50 hover:bg-slate-100 focus:bg-white px-2.5 py-1 rounded-lg border border-transparent focus:border-emerald-400 focus:outline-none"
                    />
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => handleDuplicarEscenario(esc)}
                      disabled={escenariosForm.length >= 4}
                      title="Clonar escenario para comparar cambiando clima o inversión"
                      className="px-2 py-1 text-xs font-semibold text-slate-600 hover:text-emerald-700 hover:bg-emerald-50 disabled:opacity-40 rounded-lg transition"
                    >
                      Duplicar
                    </button>
                    {escenariosForm.length > 1 && (
                      <button
                        type="button"
                        onClick={() => handleEliminarEscenario(esc.id)}
                        title="Eliminar escenario"
                        className="px-2 py-1 text-xs font-semibold text-red-600 hover:bg-red-50 rounded-lg transition"
                      >
                        ✕
                      </button>
                    )}
                  </div>
                </div>

                {/* 1. Cultivo y 2. Supuesto climático */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-600 mb-1">
                      Cultivo
                    </label>
                    <select
                      value={esc.cultivo}
                      onChange={(e) => handleCambiarCultivo(esc.id, e.target.value)}
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-xl bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500"
                    >
                      {parametros.cultivos.map((c) => (
                        <option key={c.cultivo} value={c.cultivo}>
                          {c.cultivo}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-600 mb-1">
                      Supuesto climático
                    </label>
                    <select
                      value={esc.escenarioClima}
                      onChange={(e) =>
                        handleActualizarCampo(esc.id, 'escenarioClima', e.target.value)
                      }
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-xl bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500"
                    >
                      {parametros.escenariosClima.map((cl) => (
                        <option key={cl.clave} value={cl.clave}>
                          {cl.etiqueta} (
                          {Math.round((cl.factorRendimiento - 1) * 100) >= 0 ? '+' : ''}
                          {Math.round((cl.factorRendimiento - 1) * 100)}%)
                        </option>
                      ))}
                    </select>
                    <p className="text-[11px] text-slate-400 mt-1">
                      Por defecto: año normal. Cambialo para probar sequía o heladas.
                    </p>
                  </div>
                </div>

                {/* 3. Nivel de inversión */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <label className="text-xs font-semibold text-slate-600">
                      Nivel de inversión (costo directo por ha)
                    </label>
                    <span className="text-xs font-mono font-bold text-slate-800">
                      USD {Number(esc.inversionPorHaUsd || 0).toLocaleString('es-AR')}/ha
                    </span>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                    {OPCIONES_INVERSION.map((opt) => {
                      const activo = esc.nivelInversion === opt.clave;
                      return (
                        <button
                          key={opt.clave}
                          type="button"
                          title={opt.detalle}
                          onClick={() => handleSeleccionarNivelInversion(esc.id, opt.clave)}
                          className={`px-2.5 py-1.5 text-xs font-semibold rounded-xl border transition ${
                            activo
                              ? 'bg-emerald-600 text-white border-emerald-600 shadow-sm'
                              : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                          }`}
                        >
                          {opt.etiqueta}
                        </button>
                      );
                    })}
                    <button
                      type="button"
                      onClick={() => handleSeleccionarNivelInversion(esc.id, 'personalizada')}
                      className={`px-2.5 py-1.5 text-xs font-semibold rounded-xl border transition ${
                        esc.nivelInversion === 'personalizada'
                          ? 'bg-emerald-600 text-white border-emerald-600 shadow-sm'
                          : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      Otro monto
                    </button>
                  </div>
                  <p className="text-[11px] text-slate-500">
                    La inversión modifica el costo; el rendimiento estimado depende del historial o la referencia del cultivo y del supuesto climático.
                  </p>

                  {esc.nivelInversion === 'personalizada' && (
                    <div className="space-y-1 pt-1">
                      <div className="flex items-center gap-2">
                        <input
                          type="number"
                          step="1"
                          min="1"
                          required
                          aria-label={`Monto de inversión personalizada USD/ha para ${esc.nombre}`}
                          value={esc.inversionPorHaUsd}
                          onChange={(e) =>
                            handleActualizarCampo(esc.id, 'inversionPorHaUsd', e.target.value)
                          }
                          className="w-40 px-3 py-1.5 text-sm border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-500"
                        />
                        <span className="text-xs text-slate-500">
                          USD/ha{' '}
                          {cultivoInfo && (
                            <span>(ref. estándar: ${cultivoInfo.costoBasePorHaUsd}/ha)</span>
                          )}
                        </span>
                      </div>
                      {invFueraDeRangoTipico && (
                        <p className="text-[11px] text-amber-700">
                          ⚠️ Este monto se aleja bastante del costo de referencia del cultivo.
                        </p>
                      )}
                    </div>
                  )}
                </div>

                {/* Datos de referencia automáticos (solo lectura para evitar distorsiones) */}
                {cultivoInfo && (
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-500 bg-slate-50 px-3 py-2 rounded-xl border border-slate-100">
                    <span>
                      FOB:{' '}
                      <strong className="text-slate-700">${cultivoInfo.precioFobUsdTn}/tn</strong>
                    </span>
                    <span>
                      Retención:{' '}
                      <strong className="text-slate-700">{cultivoInfo.retencionPct}%</strong>
                    </span>
                    {rindeReferencia !== null && (
                      <span>
                        Rinde auto:{' '}
                        <strong className="text-emerald-800">{rindeReferencia} tn/ha</strong> (
                        {origenRinde})
                      </span>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </form>

      {/* Error de validación/ejecución */}
      {errorSimulacion && (
        <div
          role="alert"
          className="rounded-xl p-4 bg-red-50 border border-red-200 text-red-800 text-sm flex items-center gap-2"
        >
          <span>⚠️</span>
          <p className="font-medium">{errorSimulacion}</p>
        </div>
      )}

      {/* Resultados de la simulación */}
      {resultado && (() => {
        const tcResultado = resultado.tipoCambioUtilizado.valor;
        const hayMultiples = resultado.escenarios.length > 1;
        const hayEmpate =
          hayMultiples && resultado.comparacion.diferenciaMejorVsPeorUsd === 0;
        const mejorEscenario = resultado.escenarios.find(
          (e) => e.id === resultado.comparacion.mejorEscenarioId,
        );
        const mejorMargenUsd = mejorEscenario?.totales.margenBrutoUsd ?? 0;
        const todosEnPerdida = resultado.escenarios.every(
          (e) => e.totales.margenBrutoUsd < 0,
        );

        return (
        <div className="space-y-6">
          {/* Banner comparativo del escenario ganador / empate / menor pérdida */}
          {hayMultiples && (
            <div
              className={`rounded-2xl p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border ${
                hayEmpate
                  ? 'bg-slate-50 border-slate-200'
                  : todosEnPerdida
                    ? 'bg-amber-50 border-amber-300'
                    : 'bg-emerald-50 border-emerald-200'
              }`}
            >
              <div>
                <p
                  className={`text-xs font-bold uppercase tracking-wide ${
                    hayEmpate
                      ? 'text-slate-600'
                      : todosEnPerdida
                        ? 'text-amber-800'
                        : 'text-emerald-700'
                  }`}
                >
                  {hayEmpate
                    ? `Empate técnico a ${resultado.horizonteAnios} ${resultado.horizonteAnios === 1 ? 'año' : 'años'}`
                    : todosEnPerdida
                      ? `Opción con menor pérdida estimada a ${resultado.horizonteAnios} ${resultado.horizonteAnios === 1 ? 'año' : 'años'}`
                      : `Opción más rentable a ${resultado.horizonteAnios} ${resultado.horizonteAnios === 1 ? 'año' : 'años'}`}
                </p>
                <p className="text-lg font-bold text-slate-900 mt-0.5">
                  {hayEmpate
                    ? '⚖️ Todos los escenarios proyectan el mismo margen bruto estimado'
                    : todosEnPerdida
                      ? `⚠️ ${resultado.comparacion.mejorEscenarioNombre}`
                      : `🏆 ${resultado.comparacion.mejorEscenarioNombre}`}
                </p>
              </div>
              {!hayEmpate && (
                <div className="text-left sm:text-right">
                  <p className="text-xs text-slate-600">
                    {todosEnPerdida
                      ? 'Ahorro de pérdida frente a la peor opción'
                      : 'Brecha frente a la opción menos rentable'}
                  </p>
                  <p
                    className={`text-base font-bold font-mono ${
                      todosEnPerdida ? 'text-amber-900' : 'text-emerald-800'
                    }`}
                  >
                    +
                    {moneda === 'USD'
                      ? formatearUsd(resultado.comparacion.diferenciaMejorVsPeorUsd)
                      : `${formatearArs(resultado.comparacion.diferenciaMejorVsPeorArs)} ARS`}
                  </p>
                </div>
              )}
            </div>
          )}

          {/* Tarjetas KPI por escenario */}
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
            {resultado.escenarios.map((esc, idx) => {
              const color = COLORES_ESCENARIOS[idx % COLORES_ESCENARIOS.length];
              const esMejor =
                hayMultiples &&
                !hayEmpate &&
                esc.totales.margenBrutoUsd === mejorMargenUsd;
              const margenPrincipal =
                moneda === 'USD'
                  ? formatearUsd(esc.totales.margenBrutoUsd)
                  : `${formatearArs(esc.totales.margenBrutoArs)} ARS`;
              const margenSecundario =
                moneda === 'USD'
                  ? `${formatearArs(esc.totales.margenBrutoArs)} ARS`
                  : formatearUsd(esc.totales.margenBrutoUsd);

              return (
                <article
                  key={esc.id}
                  className={`bg-white p-5 rounded-2xl border shadow-sm space-y-3 ${
                    esMejor
                      ? todosEnPerdida
                        ? 'border-amber-400 ring-1 ring-amber-200'
                        : 'border-emerald-400 ring-1 ring-emerald-200'
                      : 'border-slate-200'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className={`w-2.5 h-2.5 rounded-full shrink-0 ${color.dot}`} />
                      <h3 className="text-sm font-bold text-slate-900 truncate" title={esc.nombre}>
                        {esc.nombre}
                      </h3>
                    </div>
                    {esMejor && (
                      <span
                        className={`text-[10px] font-bold px-2 py-0.5 rounded-full shrink-0 ${
                          todosEnPerdida
                            ? 'bg-amber-100 text-amber-900'
                            : 'bg-emerald-100 text-emerald-800'
                        }`}
                      >
                        {todosEnPerdida ? 'Menor pérdida' : 'Mejor'}
                      </span>
                    )}
                  </div>

                  <div>
                    <p className="text-xs text-slate-500">
                      Margen bruto ({resultado.horizonteAnios}{' '}
                      {resultado.horizonteAnios === 1 ? 'año' : 'años'})
                    </p>
                    <p
                      className={`text-xl font-extrabold font-mono mt-0.5 ${
                        esc.totales.margenBrutoUsd < 0 ? 'text-red-600' : 'text-slate-900'
                      }`}
                    >
                      {margenPrincipal}
                    </p>
                    <p className="text-xs text-slate-400 font-mono">{margenSecundario}</p>
                  </div>

                  <dl className="grid grid-cols-2 gap-2 pt-2 border-t border-slate-100 text-xs">
                    <div>
                      <dt className="text-slate-400">Margen / ha</dt>
                      <dd className="font-semibold text-slate-800 font-mono">
                        {formatearMontoEnMoneda(
                          esc.totales.margenBrutoPorHaUsd,
                          tcResultado,
                          moneda,
                        )}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-slate-400">ROI</dt>
                      <dd
                        className={`font-semibold font-mono ${
                          esc.totales.roiPct < 0 ? 'text-red-600' : 'text-emerald-700'
                        }`}
                      >
                        {esc.totales.roiPct}%
                      </dd>
                    </div>
                    <div>
                      <dt className="text-slate-400">Retenciones</dt>
                      <dd className="font-semibold text-slate-700 font-mono">
                        {esc.retencionPctPromedio}% (
                        {formatearMontoEnMoneda(
                          esc.totales.retencionTotalUsd,
                          tcResultado,
                          moneda,
                        )}
                        )
                      </dd>
                    </div>
                    <div>
                      <dt className="text-slate-400">Costo total</dt>
                      <dd className="font-semibold text-slate-700 font-mono">
                        {formatearMontoEnMoneda(esc.totales.costoTotalUsd, tcResultado, moneda)}
                      </dd>
                    </div>
                  </dl>

                  {idx > 0 && (
                    <div
                      className={`text-xs font-semibold px-2.5 py-1.5 rounded-lg border ${
                        esc.comparacionVsBase.diferenciaMargenUsd >= 0
                          ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                          : 'bg-red-50 text-red-800 border-red-200'
                      }`}
                    >
                      vs base:{' '}
                      {esc.comparacionVsBase.diferenciaMargenUsd >= 0 ? '+' : ''}
                      {moneda === 'USD'
                        ? formatearUsd(esc.comparacionVsBase.diferenciaMargenUsd)
                        : `${formatearArs(esc.comparacionVsBase.diferenciaMargenArs)} ARS`}
                      {esc.comparacionVsBase.variacionPct !== null &&
                        ` (${esc.comparacionVsBase.variacionPct >= 0 ? '+' : ''}${esc.comparacionVsBase.variacionPct}%)`}
                    </div>
                  )}
                </article>
              );
            })}
          </div>

          {/* Gráfico comparativo 1-3-5 años */}
          <GraficoComparativoSimulacion
            escenarios={resultado.escenarios}
            horizonteAnios={resultado.horizonteAnios}
            moneda={moneda}
          />

          {/* Tabla comparativa general */}
          <section className="bg-white p-5 sm:p-6 rounded-2xl border border-slate-200 shadow-sm space-y-4">
            <h2 className="text-base sm:text-lg font-bold text-slate-900">
              Comparativa detallada de escenarios
            </h2>
            <div className="overflow-x-auto">
              <table className="w-full text-xs sm:text-sm text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="py-2.5 pr-4 font-semibold">Escenario</th>
                    <th className="py-2.5 px-3 font-semibold">Clima</th>
                    <th className="py-2.5 px-3 font-semibold text-right">Precio neto</th>
                    <th className="py-2.5 px-3 font-semibold text-right">Inversión/ha</th>
                    <th className="py-2.5 px-3 font-semibold text-right">Producción</th>
                    <th className="py-2.5 px-3 font-semibold text-right">
                      Ingreso neto ({moneda})
                    </th>
                    <th className="py-2.5 px-3 font-semibold text-right">Margen bruto USD</th>
                    <th className="py-2.5 pl-3 font-semibold text-right">Margen bruto ARS</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {resultado.escenarios.map((esc, idx) => {
                    const color = COLORES_ESCENARIOS[idx % COLORES_ESCENARIOS.length];
                    return (
                      <tr key={esc.id} className="hover:bg-slate-50">
                        <td className="py-3 pr-4 font-semibold text-slate-900">
                          <span className="inline-flex items-center gap-2">
                            <span className={`w-2.5 h-2.5 rounded-full ${color.dot}`} />
                            {esc.nombre}
                          </span>
                        </td>
                        <td className="py-3 px-3 text-slate-600">{esc.escenarioClima.etiqueta}</td>
                        <td className="py-3 px-3 text-right font-mono text-slate-700">
                          ${esc.precioNetoReferenciaUsdTn}/tn
                          <span className="block text-[10px] text-slate-400">
                            FOB ${esc.precioFobReferenciaUsdTn} (-{esc.retencionPctPromedio}%)
                          </span>
                        </td>
                        <td className="py-3 px-3 text-right font-mono text-slate-700">
                          ${esc.inversionPorHaUsd}
                        </td>
                        <td className="py-3 px-3 text-right font-mono text-slate-700">
                          {esc.totales.produccionTn.toLocaleString('es-AR')} tn
                        </td>
                        <td className="py-3 px-3 text-right font-mono text-slate-700">
                          {formatearMontoEnMoneda(
                            esc.totales.ingresoBrutoUsd,
                            tcResultado,
                            moneda,
                          )}
                        </td>
                        <td
                          className={`py-3 px-3 text-right font-mono font-bold ${
                            esc.totales.margenBrutoUsd < 0 ? 'text-red-600' : 'text-emerald-700'
                          }`}
                        >
                          {formatearUsd(esc.totales.margenBrutoUsd)}
                        </td>
                        <td
                          className={`py-3 pl-3 text-right font-mono font-bold ${
                            esc.totales.margenBrutoArs < 0 ? 'text-red-600' : 'text-slate-900'
                          }`}
                        >
                          {formatearArs(esc.totales.margenBrutoArs)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>

          {/* Desglose anual por escenario */}
          {escenarioDetalle && (
            <section className="bg-white p-5 sm:p-6 rounded-2xl border border-slate-200 shadow-sm space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                <h2 className="text-base sm:text-lg font-bold text-slate-900">
                  Proyección año por año ({moneda})
                </h2>
                <div className="flex flex-wrap gap-1.5">
                  {resultado.escenarios.map((esc) => (
                    <button
                      key={esc.id}
                      type="button"
                      onClick={() => setEscenarioDetalleId(esc.id)}
                      className={`px-3 py-1.5 text-xs font-semibold rounded-xl border transition ${
                        escenarioDetalle.id === esc.id
                          ? 'bg-emerald-600 text-white border-emerald-600'
                          : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      {esc.nombre}
                    </button>
                  ))}
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-xs sm:text-sm text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500">
                      <th className="py-2 pr-3 font-semibold">Año</th>
                      <th className="py-2 px-3 font-semibold">Cultivo</th>
                      <th className="py-2 px-3 font-semibold text-right">Rinde efectivo</th>
                      <th className="py-2 px-3 font-semibold text-right">Ingreso neto</th>
                      <th className="py-2 px-3 font-semibold text-right">Costos</th>
                      <th className="py-2 px-3 font-semibold text-right">Margen anual</th>
                      <th className="py-2 pl-3 font-semibold text-right">Acumulado</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {escenarioDetalle.proyeccionAnual.map((fila) => (
                      <tr key={fila.anio} className="hover:bg-slate-50">
                        <td className="py-2.5 pr-3 font-semibold text-slate-800">
                          Año {fila.anio}
                        </td>
                        <td className="py-2.5 px-3 text-slate-700">{fila.cultivo}</td>
                        <td className="py-2.5 px-3 text-right font-mono text-slate-700">
                          {fila.rindeEfectivoTnHa} tn/ha
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono text-slate-700">
                          {formatearMontoEnMoneda(fila.ingresoBrutoUsd, tcResultado, moneda)}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono text-slate-700">
                          {formatearMontoEnMoneda(fila.costoTotalUsd, tcResultado, moneda)}
                        </td>
                        <td
                          className={`py-2.5 px-3 text-right font-mono font-semibold ${
                            fila.margenBrutoUsd < 0 ? 'text-red-600' : 'text-emerald-700'
                          }`}
                        >
                          {moneda === 'USD'
                            ? formatearUsd(fila.margenBrutoUsd)
                            : `${formatearArs(fila.margenBrutoArs)} ARS`}
                        </td>
                        <td
                          className={`py-2.5 pl-3 text-right font-mono font-bold ${
                            fila.margenBrutoAcumuladoUsd < 0 ? 'text-red-600' : 'text-slate-900'
                          }`}
                        >
                          {moneda === 'USD'
                            ? formatearUsd(fila.margenBrutoAcumuladoUsd)
                            : `${formatearArs(fila.margenBrutoAcumuladoArs)} ARS`}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}
        </div>
        );
      })()}
    </div>
  );
}
