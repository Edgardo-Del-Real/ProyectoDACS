import React, { useId, useState } from 'react';
import {
  COLORES_ESCENARIOS,
  type ResultadoEscenarioSimulacion,
} from '../api/simulacion';

interface GraficoComparativoSimulacionProps {
  escenarios: ResultadoEscenarioSimulacion[];
  horizonteAnios: number;
  moneda: 'USD' | 'ARS';
}

interface HoveredBar {
  escenarioId: string;
  anio: number;
}

function formatearCorto(valor: number, moneda: 'USD' | 'ARS'): string {
  const signo = valor < 0 ? '-' : '';
  const abs = Math.abs(valor);
  const prefijo = moneda === 'USD' ? 'USD ' : '$';
  if (abs >= 1_000_000) {
    return `${signo}${prefijo}${(abs / 1_000_000).toFixed(1)}M`;
  }
  if (abs >= 1_000) {
    return `${signo}${prefijo}${(abs / 1_000).toFixed(1)}k`;
  }
  return `${signo}${prefijo}${abs.toFixed(0)}`;
}

function formatearMonedaCompleta(valor: number, moneda: 'USD' | 'ARS'): string {
  if (moneda === 'USD') {
    return `USD ${valor.toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  }
  return `$ ${valor.toLocaleString('es-AR', { minimumFractionDigits: 0, maximumFractionDigits: 0 })} ARS`;
}

export const GraficoComparativoSimulacion: React.FC<GraficoComparativoSimulacionProps> = ({
  escenarios,
  horizonteAnios,
  moneda,
}) => {
  const [modo, setModo] = useState<'acumulado' | 'anual'>('acumulado');
  const [hoveredBar, setHoveredBar] = useState<HoveredBar | null>(null);
  const titleId = useId();

  if (escenarios.length === 0) return null;

  const anios = Array.from({ length: horizonteAnios }, (_, i) => i + 1);

  const obtenerValor = (esc: ResultadoEscenarioSimulacion, anio: number): number => {
    const fila = esc.proyeccionAnual.find((p) => p.anio === anio);
    if (!fila) return 0;
    if (modo === 'acumulado') {
      return moneda === 'USD' ? fila.margenBrutoAcumuladoUsd : fila.margenBrutoAcumuladoArs;
    }
    return moneda === 'USD' ? fila.margenBrutoUsd : fila.margenBrutoArs;
  };

  const todosValores: number[] = [0];
  for (const esc of escenarios) {
    for (const anio of anios) {
      todosValores.push(obtenerValor(esc, anio));
    }
  }

  const rawMin = Math.min(...todosValores);
  const rawMax = Math.max(...todosValores);
  const minVal = rawMin < 0 ? rawMin * 1.15 : 0;
  const maxVal = rawMax > 0 ? rawMax * 1.15 : rawMin < 0 ? 0 : 100;
  const rango = maxVal - minVal || 1;

  const width = 760;
  const height = 290;
  const padding = { top: 24, right: 24, bottom: 42, left: 78 };
  const innerWidth = width - padding.left - padding.right;
  const innerHeight = height - padding.top - padding.bottom;

  const yDeValor = (val: number): number =>
    padding.top + innerHeight - ((val - minVal) / rango) * innerHeight;

  const zeroY = yDeValor(0);

  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => {
    const val = minVal + rango * f;
    return { val, y: yDeValor(val) };
  });

  const anchoGrupo = innerWidth / anios.length;
  const paddingGrupo = Math.min(36, anchoGrupo * 0.18);
  const anchoDisponibleGrupo = Math.max(24, anchoGrupo - paddingGrupo * 2);
  const gapBarra = 6;
  const anchoBarra = Math.min(
    48,
    Math.max(12, (anchoDisponibleGrupo - gapBarra * (escenarios.length - 1)) / escenarios.length),
  );
  const anchoRealBarras =
    anchoBarra * escenarios.length + gapBarra * (escenarios.length - 1);

  // Derivado en cada render para evitar valores o monedas obsoletas al cambiar USD/ARS o Acumulado/Anual
  const tooltip = (() => {
    if (!hoveredBar) return null;
    const escIdx = escenarios.findIndex((e) => e.id === hoveredBar.escenarioId);
    if (escIdx === -1) return null;
    const esc = escenarios[escIdx];
    const valor = obtenerValor(esc, hoveredBar.anio);
    const colorBase = COLORES_ESCENARIOS[escIdx % COLORES_ESCENARIOS.length];
    return {
      escenarioId: esc.id,
      escenarioNombre: esc.nombre,
      anio: hoveredBar.anio,
      valor,
      color: valor < 0 ? '#dc2626' : colorBase.hex,
    };
  })();

  return (
    <section className="bg-white p-5 sm:p-6 rounded-2xl border border-slate-200 shadow-sm space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h2 className="text-base sm:text-lg font-bold text-slate-900">
            Gráfico comparativo ({horizonteAnios} {horizonteAnios === 1 ? 'año' : 'años'})
          </h2>
          <p className="text-xs text-slate-500">
            {modo === 'acumulado'
              ? `Margen bruto acumulado proyectado en ${moneda}.`
              : `Margen bruto estimado por campaña anual en ${moneda}.`}
          </p>
        </div>

        <div className="inline-flex rounded-xl bg-slate-100 p-1 self-start sm:self-auto">
          <button
            type="button"
            onClick={() => setModo('acumulado')}
            className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition ${
              modo === 'acumulado'
                ? 'bg-white text-emerald-700 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Acumulado
          </button>
          <button
            type="button"
            onClick={() => setModo('anual')}
            className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition ${
              modo === 'anual'
                ? 'bg-white text-emerald-700 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Por año
          </button>
        </div>
      </div>

      {/* Leyenda */}
      <div className="flex flex-wrap items-center gap-3 text-xs">
        {escenarios.map((esc, idx) => {
          const color = COLORES_ESCENARIOS[idx % COLORES_ESCENARIOS.length];
          return (
            <span
              key={esc.id}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-slate-50 border border-slate-200 text-slate-700 font-medium"
            >
              <span className={`w-2.5 h-2.5 rounded-full ${color.dot}`} />
              {esc.nombre}
            </span>
          );
        })}
      </div>

      {/* Tooltip activo */}
      <div className="min-h-[28px] flex items-center">
        {tooltip ? (
          <div className="inline-flex flex-wrap items-center gap-2 text-xs bg-slate-900 text-white px-3 py-1.5 rounded-lg">
            <span
              className="w-2.5 h-2.5 rounded-full"
              style={{ backgroundColor: tooltip.color }}
            />
            <span className="font-semibold">{tooltip.escenarioNombre}</span>
            <span className="text-slate-300">· Año {tooltip.anio}:</span>
            <span className="font-mono font-bold">
              {formatearMonedaCompleta(tooltip.valor, moneda)}
            </span>
          </div>
        ) : (
          <p className="text-xs text-slate-400">
            Pasá el cursor sobre una barra para ver el detalle exacto.
          </p>
        )}
      </div>

      {/* Gráfico SVG */}
      <div className="overflow-x-auto">
        <svg
          viewBox={`0 0 ${width} ${height}`}
          className="w-full min-w-[460px] h-72 select-none"
          role="img"
          aria-labelledby={titleId}
          onMouseLeave={() => setHoveredBar(null)}
        >
          <title id={titleId}>
            {`Comparación de margen bruto ${modo} en ${moneda} para ${escenarios.length} escenario(s) a ${horizonteAnios} años.`}
          </title>

          {/* Grilla horizontal */}
          {ticks.map((tick, idx) => (
            <g key={idx}>
              <line
                x1={padding.left}
                y1={tick.y}
                x2={width - padding.right}
                y2={tick.y}
                stroke="#e2e8f0"
                strokeDasharray="4 4"
                strokeWidth="1"
              />
              <text
                x={padding.left - 8}
                y={tick.y + 4}
                textAnchor="end"
                className="text-[10px] fill-slate-500 font-mono"
              >
                {formatearCorto(tick.val, moneda)}
              </text>
            </g>
          ))}

          {/* Línea de cero */}
          <line
            x1={padding.left}
            y1={zeroY}
            x2={width - padding.right}
            y2={zeroY}
            stroke="#64748b"
            strokeWidth="1.5"
          />

          {/* Grupos por año */}
          {anios.map((anio, anioIdx) => {
            const centroGrupo = padding.left + anchoGrupo * anioIdx + anchoGrupo / 2;
            const inicioX = centroGrupo - anchoRealBarras / 2;

            return (
              <g key={anio}>
                {escenarios.map((esc, escIdx) => {
                  const valor = obtenerValor(esc, anio);
                  const yVal = yDeValor(valor);
                  const barY = valor >= 0 ? yVal : zeroY;
                  const barHeight = Math.max(2, Math.abs(zeroY - yVal));
                  const barX = inicioX + escIdx * (anchoBarra + gapBarra);
                  const color = COLORES_ESCENARIOS[escIdx % COLORES_ESCENARIOS.length];
                  const activo =
                    tooltip?.escenarioId === esc.id && tooltip?.anio === anio;

                  return (
                    <g key={`${esc.id}-${anio}`}>
                      <rect
                        x={barX}
                        y={barY}
                        width={anchoBarra}
                        height={barHeight}
                        rx={4}
                        fill={valor < 0 ? '#dc2626' : color.hex}
                        fillOpacity={activo ? 1 : 0.85}
                        className="cursor-pointer transition-opacity"
                        onMouseEnter={() =>
                          setHoveredBar({
                            escenarioId: esc.id,
                            anio,
                          })
                        }
                      />
                    </g>
                  );
                })}

                <text
                  x={centroGrupo}
                  y={height - 14}
                  textAnchor="middle"
                  className="text-xs fill-slate-600 font-semibold"
                >
                  Año {anio}
                </text>
              </g>
            );
          })}
        </svg>
      </div>
    </section>
  );
};
