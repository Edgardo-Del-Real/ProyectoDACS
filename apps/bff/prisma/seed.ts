import bcrypt from 'bcryptjs';
import { prisma } from '../src/db.js';

interface CultivoSeed {
  nombre: string;
  familiaBotanica: string;
  cicloDias: number;
  tempMinCritica: number;
}

const CULTIVOS_BASE: CultivoSeed[] = [
  {
    nombre: 'Soja 1ra',
    familiaBotanica: 'Leguminosa',
    cicloDias: 135,
    tempMinCritica: 1.0,
  },
  {
    nombre: 'Maíz tardío',
    familiaBotanica: 'Gramínea',
    cicloDias: 150,
    tempMinCritica: 0.0,
  },
  {
    nombre: 'Trigo pan',
    familiaBotanica: 'Gramínea',
    cicloDias: 160,
    tempMinCritica: -3.0,
  },
  {
    nombre: 'Girasol',
    familiaBotanica: 'Asterácea',
    cicloDias: 125,
    tempMinCritica: 0.0,
  },
  {
    nombre: 'Sorgo granífero',
    familiaBotanica: 'Gramínea',
    cicloDias: 120,
    tempMinCritica: 2.0,
  },
  {
    nombre: 'Cebada cervecera',
    familiaBotanica: 'Gramínea',
    cicloDias: 140,
    tempMinCritica: -2.0,
  },
];

interface ReglaSeed {
  cultivoAnterior: string;
  cultivoSiguiente: string;
  aniosEsperaMin: number;
  efectoSuelo: string;
  prioridadSugerencia: number;
}

const REGLAS_ROTACION_BASE: ReglaSeed[] = [
  // Transiciones recomendadas entre distintas familias botánicas (aniosEsperaMin = 0)
  {
    cultivoAnterior: 'Soja 1ra',
    cultivoSiguiente: 'Maíz tardío',
    aniosEsperaMin: 0,
    efectoSuelo:
      'Aporte clave de carbono y volumen de rastrojo tras leguminosa. Rompe ciclo biológico de malezas tolerantes (Conyza, Amaranthus) y mejora la infiltración.',
    prioridadSugerencia: 5,
  },
  {
    cultivoAnterior: 'Soja 1ra',
    cultivoSiguiente: 'Trigo pan',
    aniosEsperaMin: 0,
    efectoSuelo:
      'Excelente opción invernal. Mantiene el suelo cubierto durante el invierno reduciendo la erosión eólica e hídrica y aprovechando nutrientes residuales.',
    prioridadSugerencia: 4,
  },
  {
    cultivoAnterior: 'Soja 1ra',
    cultivoSiguiente: 'Sorgo granífero',
    aniosEsperaMin: 0,
    efectoSuelo:
      'Aporta abundante biomasa aérea y radicular tras leguminosa, recomponiendo la relación C/N y la estabilidad estructural en lotes con restricción hídrica.',
    prioridadSugerencia: 4,
  },
  {
    cultivoAnterior: 'Soja 1ra',
    cultivoSiguiente: 'Cebada cervecera',
    aniosEsperaMin: 0,
    efectoSuelo:
      'Cereal invernal que provee cobertura viva temprana sobre el rastrojo escaso de la soja, protegiendo el suelo de la erosión y liberando temprano el lote.',
    prioridadSugerencia: 3,
  },
  {
    cultivoAnterior: 'Maíz tardío',
    cultivoSiguiente: 'Soja 1ra',
    aniosEsperaMin: 0,
    efectoSuelo:
      'Aprovecha el rastrojo denso del maíz como cobertura superficial y aporta nitrógeno al suelo mediante fijación biológica simbiótica de bacterias Rhizobium.',
    prioridadSugerencia: 5,
  },
  {
    cultivoAnterior: 'Maíz tardío',
    cultivoSiguiente: 'Girasol',
    aniosEsperaMin: 0,
    efectoSuelo:
      'El sistema radicular pivotante y vigoroso del girasol descompacta capas intermedias del suelo, explorando agua en profundidad.',
    prioridadSugerencia: 3,
  },
  {
    cultivoAnterior: 'Trigo pan',
    cultivoSiguiente: 'Soja 1ra',
    aniosEsperaMin: 0,
    efectoSuelo:
      'Rotación tradicional intensiva pampeana. Alterna especies con diferente profundidad de arraigo y optimiza la eficiencia de uso del agua.',
    prioridadSugerencia: 5,
  },
  {
    cultivoAnterior: 'Trigo pan',
    cultivoSiguiente: 'Girasol',
    aniosEsperaMin: 0,
    efectoSuelo:
      'El rastrojo fibroso del trigo protege la superficie mientras la raíz pivotante del girasol descompacta el subsuelo y recicla nutrientes.',
    prioridadSugerencia: 3,
  },
  {
    cultivoAnterior: 'Girasol',
    cultivoSiguiente: 'Maíz tardío',
    aniosEsperaMin: 0,
    efectoSuelo:
      'El maíz compensa el escaso residuo que deja el girasol, evitando el encostramiento de suelos limosos y mejorando la materia orgánica.',
    prioridadSugerencia: 5,
  },
  {
    cultivoAnterior: 'Girasol',
    cultivoSiguiente: 'Trigo pan',
    aniosEsperaMin: 0,
    efectoSuelo:
      'La liberación temprana del lote por el girasol facilita la recarga del perfil y la implantación otoñal del trigo para restituir cobertura.',
    prioridadSugerencia: 4,
  },
  {
    cultivoAnterior: 'Girasol',
    cultivoSiguiente: 'Sorgo granífero',
    aniosEsperaMin: 0,
    efectoSuelo:
      'Repone rápidamente carbono orgánico y rastrojo persistente luego de una oleaginosa de baja cobertura residual.',
    prioridadSugerencia: 4,
  },
  {
    cultivoAnterior: 'Sorgo granífero',
    cultivoSiguiente: 'Soja 1ra',
    aniosEsperaMin: 0,
    efectoSuelo:
      'Alta tolerancia al estrés térmico e hídrico; deja una masa radicular muy densa que reconstituye la estabilidad de los agregados del suelo.',
    prioridadSugerencia: 5,
  },
  {
    cultivoAnterior: 'Cebada cervecera',
    cultivoSiguiente: 'Soja 1ra',
    aniosEsperaMin: 0,
    efectoSuelo:
      'Libera temprano el lote en primavera con buena cobertura fibrosa superficial, favoreciendo la captación de agua e implantación de la leguminosa.',
    prioridadSugerencia: 4,
  },
  {
    cultivoAnterior: 'Cebada cervecera',
    cultivoSiguiente: 'Girasol',
    aniosEsperaMin: 0,
    efectoSuelo:
      'Alterna raíces fasciculadas superficiales de invierno con raíz pivotante profunda estival, diversificando familias botánicas.',
    prioridadSugerencia: 3,
  },

  // Restricciones sanitarias por patógenos polífagos compartidos entre familias (Sclerotinia sclerotiorum)
  {
    cultivoAnterior: 'Soja 1ra',
    cultivoSiguiente: 'Girasol',
    aniosEsperaMin: 1,
    efectoSuelo:
      'Desaconsejada en campañas consecutivas: Soja y Girasol comparten susceptibilidad a Sclerotinia sclerotiorum (moho blanco / podredumbre húmeda) y ambos dejan escaso rastrojo. Intercalar al menos 1 campaña de gramínea.',
    prioridadSugerencia: 1,
  },
  {
    cultivoAnterior: 'Girasol',
    cultivoSiguiente: 'Soja 1ra',
    aniosEsperaMin: 1,
    efectoSuelo:
      'Desaconsejada en campañas consecutivas: ambos cultivos son hospedantes de Sclerotinia sclerotiorum (moho blanco) y aportan baja cobertura de rastrojo. Intercalar una gramínea antes de implantar soja.',
    prioridadSugerencia: 1,
  },

  // Reglas de espera para repetir la misma familia botánica (US-09 Criterio 2 / INTA)
  {
    cultivoAnterior: 'Soja 1ra',
    cultivoSiguiente: 'Soja 1ra',
    aniosEsperaMin: 1,
    efectoSuelo:
      'Desaconsejada por INTA: el monocultivo de leguminosas agota el fósforo disponible, acidifica el horizonte superficial y propicia patógenos de raíz (Fusarium, Macrophomina).',
    prioridadSugerencia: 1,
  },
  {
    cultivoAnterior: 'Girasol',
    cultivoSiguiente: 'Girasol',
    aniosEsperaMin: 3,
    efectoSuelo:
      'Desaconsejada por INTA: requiere al menos 3 campañas de espera sin Asteráceas en el lote para cortar el ciclo de hongos de suelo (Sclerotinia sclerotiorum y Verticillium).',
    prioridadSugerencia: 1,
  },
  {
    cultivoAnterior: 'Maíz tardío',
    cultivoSiguiente: 'Maíz tardío',
    aniosEsperaMin: 1,
    efectoSuelo:
      'Se recomienda esperar al menos 1 campaña y alternar con otra familia botánica para evitar la inmovilización de nitrógeno y cortar ciclos de plagas e insectos de suelo.',
    prioridadSugerencia: 1,
  },
  {
    cultivoAnterior: 'Trigo pan',
    cultivoSiguiente: 'Trigo pan',
    aniosEsperaMin: 1,
    efectoSuelo:
      'Se recomienda esperar al menos 1 campaña antes de repetir gramíneas invernales para cortar el ciclo de manchas foliares y fusariosis de la espiga.',
    prioridadSugerencia: 1,
  },
  {
    cultivoAnterior: 'Sorgo granífero',
    cultivoSiguiente: 'Sorgo granífero',
    aniosEsperaMin: 1,
    efectoSuelo:
      'Se recomienda alternar con leguminosas para reponer nitrógeno disponible tras la alta demanda por descomposición del rastrojo de sorgo.',
    prioridadSugerencia: 1,
  },
  {
    cultivoAnterior: 'Cebada cervecera',
    cultivoSiguiente: 'Cebada cervecera',
    aniosEsperaMin: 1,
    efectoSuelo:
      'Se recomienda esperar al menos 1 campaña y rotar con otra familia botánica para prevenir enfermedades necrotróficas de rastrojo (mancha en red y escaldadura).',
    prioridadSugerencia: 1,
  },
];

interface ParametroEconomicoSeed {
  cultivo: string;
  retencionPct: number;
  costoPorHa: number;
}

const PARAMETROS_ECONOMICOS_BASE: ParametroEconomicoSeed[] = [
  {
    cultivo: 'Soja 1ra',
    retencionPct: 33.0,
    costoPorHa: 385.0,
  },
  {
    cultivo: 'Maíz tardío',
    retencionPct: 12.0,
    costoPorHa: 540.0,
  },
  {
    cultivo: 'Trigo pan',
    retencionPct: 12.0,
    costoPorHa: 320.0,
  },
  {
    cultivo: 'Girasol',
    retencionPct: 7.0,
    costoPorHa: 345.0,
  },
  {
    cultivo: 'Sorgo granífero',
    retencionPct: 12.0,
    costoPorHa: 310.0,
  },
  {
    cultivo: 'Cebada cervecera',
    retencionPct: 12.0,
    costoPorHa: 330.0,
  },
];

export async function main() {
  console.log('🌱 Iniciando carga de datos semilla agronómicos...');

  // 1. Cargar catálogo de cultivos
  const mapaCultivos = new Map<string, string>();
  for (const c of CULTIVOS_BASE) {
    const registro = await prisma.cultivo.upsert({
      where: { nombre: c.nombre },
      update: {
        familiaBotanica: c.familiaBotanica,
        cicloDias: c.cicloDias,
        tempMinCritica: c.tempMinCritica,
      },
      create: {
        nombre: c.nombre,
        familiaBotanica: c.familiaBotanica,
        cicloDias: c.cicloDias,
        tempMinCritica: c.tempMinCritica,
      },
    });
    mapaCultivos.set(c.nombre, registro.id);
  }
  console.log(`✅ ${mapaCultivos.size} cultivos registrados/actualizados.`);

  // 2. Cargar reglas de rotación
  let reglasCargadas = 0;
  for (const r of REGLAS_ROTACION_BASE) {
    const anteriorId = mapaCultivos.get(r.cultivoAnterior);
    const siguienteId = mapaCultivos.get(r.cultivoSiguiente);

    if (!anteriorId || !siguienteId) continue;

    await prisma.reglaRotacion.upsert({
      where: {
        cultivoAnteriorId_cultivoSiguienteId: {
          cultivoAnteriorId: anteriorId,
          cultivoSiguienteId: siguienteId,
        },
      },
      update: {
        aniosEsperaMin: r.aniosEsperaMin,
        efectoSuelo: r.efectoSuelo,
        prioridadSugerencia: r.prioridadSugerencia,
      },
      create: {
        cultivoAnteriorId: anteriorId,
        cultivoSiguienteId: siguienteId,
        aniosEsperaMin: r.aniosEsperaMin,
        efectoSuelo: r.efectoSuelo,
        prioridadSugerencia: r.prioridadSugerencia,
      },
    });
    reglasCargadas++;
  }
  console.log(`✅ ${reglasCargadas} reglas de rotación agronómica cargadas.`);

  // 3. Cargar parámetros económicos
  let parametrosCargados = 0;
  for (const p of PARAMETROS_ECONOMICOS_BASE) {
    const existente = await prisma.parametroEconomico.findFirst({
      where: { cultivo: p.cultivo },
    });

    if (existente) {
      await prisma.parametroEconomico.update({
        where: { id: existente.id },
        data: {
          retencionPct: p.retencionPct,
          costoPorHa: p.costoPorHa,
        },
      });
    } else {
      await prisma.parametroEconomico.create({
        data: {
          cultivo: p.cultivo,
          retencionPct: p.retencionPct,
          costoPorHa: p.costoPorHa,
        },
      });
    }
    parametrosCargados++;
  }
  console.log(`✅ ${parametrosCargados} parámetros económicos cargados.`);

  // 4. Cotizaciones de mercado e histórico de 60 días para tendencia (US-07, US-08, US-10, US-11)
  const FUENTE_BOLSA = 'Bolsa de Cereales de Buenos Aires (FOB Ley 21.453)';
  const MESES_CODIGO = [
    'ENE', 'FEB', 'MAR', 'ABR', 'MAY', 'JUN',
    'JUL', 'AGO', 'SEP', 'OCT', 'NOV', 'DIC',
  ] as const;

  const ahora = new Date();
  const hoyUtc = new Date(Date.UTC(ahora.getUTCFullYear(), ahora.getUTCMonth(), ahora.getUTCDate()));

  const formatearFechaISO = (d: Date): string => d.toISOString().slice(0, 10);
  const sumarDiasUtc = (base: Date, dias: number): Date => {
    const copia = new Date(base.getTime());
    copia.setUTCDate(copia.getUTCDate() + dias);
    return copia;
  };

  // Posiciones futuras válidas (código MES + año 2 dígitos) a partir del mes actual
  const offsetsMesesFuturos = [0, 1, 3, 5];
  const primasFuturosUsd = [3, 7, 12, 16];
  const posicionesFuturo = offsetsMesesFuturos.map((offsetMes, idx) => {
    const fechaMes = new Date(Date.UTC(hoyUtc.getUTCFullYear(), hoyUtc.getUTCMonth() + offsetMes, 1));
    const mes = MESES_CODIGO[fechaMes.getUTCMonth()];
    const anio = String(fechaMes.getUTCFullYear()).slice(-2);
    return { codigo: `${mes}${anio}`, primaUsd: primasFuturosUsd[idx] };
  });

  const cultivosMercadoDemo: ReadonlyArray<{
    cultivo: string;
    spotBase: number;
    amplitud: number;
    fase: number;
  }> = [
    { cultivo: 'Soja', spotBase: 468, amplitud: 14, fase: 0.4 },
    { cultivo: 'Maíz', spotBase: 206, amplitud: 8, fase: 1.3 },
    { cultivo: 'Trigo', spotBase: 236, amplitud: 10, fase: 2.1 },
    { cultivo: 'Girasol', spotBase: 610, amplitud: 18, fase: 0.9 },
    { cultivo: 'Sorgo', spotBase: 218, amplitud: 7, fase: 2.8 },
    { cultivo: 'Cebada', spotBase: 231, amplitud: 9, fase: 1.9 },
  ];

  // Fechas hábiles de los últimos 60 días + hoy garantizado para que nunca aparezca como stale
  const fechasHistoricas: Date[] = [];
  for (let d = 60; d >= 1; d--) {
    const fecha = sumarDiasUtc(hoyUtc, -d);
    const diaSemana = fecha.getUTCDay();
    if (diaSemana !== 0 && diaSemana !== 6) {
      fechasHistoricas.push(fecha);
    }
  }

  const filasHistoricas: Array<{
    cultivo: string;
    posicion: string;
    fecha: Date;
    fuente: string;
    valor: number;
    moneda: string;
    createdAt: Date;
  }> = [];

  const filasHoy: Array<{
    cultivo: string;
    posicion: string;
    fecha: Date;
    fuente: string;
    valor: number;
    moneda: string;
  }> = [];

  const todasLasPosiciones = [
    { codigo: 'DISPONIBLE', primaUsd: 0 },
    ...posicionesFuturo,
  ];

  for (const item of cultivosMercadoDemo) {
    todasLasPosiciones.forEach((pos, posIdx) => {
      const basePos = item.spotBase + pos.primaUsd;

      fechasHistoricas.forEach((fecha, dayIdx) => {
        const variacion =
          item.amplitud * Math.sin(dayIdx * 0.27 + item.fase) +
          item.amplitud * 0.35 * Math.cos(dayIdx * 0.61 + posIdx) +
          dayIdx * 0.08;
        const valor = Number((basePos + variacion).toFixed(2));
        filasHistoricas.push({
          cultivo: item.cultivo,
          posicion: pos.codigo,
          fecha,
          fuente: FUENTE_BOLSA,
          valor,
          moneda: 'USD',
          createdAt: fecha,
        });
      });

      const lastIdx = fechasHistoricas.length;
      const variacionHoy =
        item.amplitud * Math.sin(lastIdx * 0.27 + item.fase) +
        item.amplitud * 0.35 * Math.cos(lastIdx * 0.61 + posIdx) +
        lastIdx * 0.08;
      filasHoy.push({
        cultivo: item.cultivo,
        posicion: pos.codigo,
        fecha: hoyUtc,
        fuente: FUENTE_BOLSA,
        valor: Number((basePos + variacionHoy).toFixed(2)),
        moneda: 'USD',
      });
    });
  }

  await prisma.precio.createMany({
    data: filasHistoricas,
    skipDuplicates: true,
  });

  await prisma.$transaction(
    filasHoy.map((fila) =>
      prisma.precio.upsert({
        where: {
          cultivo_posicion_fecha_fuente: {
            cultivo: fila.cultivo,
            posicion: fila.posicion,
            fecha: fila.fecha,
            fuente: fila.fuente,
          },
        },
        update: {
          valor: fila.valor,
          moneda: fila.moneda,
          createdAt: ahora,
        },
        create: {
          ...fila,
          createdAt: ahora,
        },
      }),
    ),
  );

  console.log(
    `✅ ${filasHistoricas.length + filasHoy.length} registros de cotizaciones FOB sembrados (6 granos, 5 posiciones, 60 días de tendencia).`,
  );

  // 5. Usuarios de prueba y asociación técnico-productor (Fase 2 / US-11)
  // Contraseña de acceso para los usuarios de prueba: "12345678"
  const passwordHash = await bcrypt.hash('12345678', 10);

  const productorDemo = await prisma.usuario.upsert({
    where: { email: 'gonvasch@gmail.com' },
    update: {
      passwordHash,
      nombre: 'Gonzalo (Productor Demo)',
      rol: 'AGRICULTOR',
    },
    create: {
      email: 'gonvasch@gmail.com',
      passwordHash,
      nombre: 'Gonzalo (Productor Demo)',
      rol: 'AGRICULTOR',
    },
  });

  const productor = await prisma.usuario.upsert({
    where: { email: 'productor@dacs.com' },
    update: {
      passwordHash,
      nombre: 'Juan Carlos Rossi',
      rol: 'AGRICULTOR',
    },
    create: {
      email: 'productor@dacs.com',
      passwordHash,
      nombre: 'Juan Carlos Rossi',
      rol: 'AGRICULTOR',
    },
  });

  await prisma.usuario.upsert({
    where: { email: 'cooperativa@dacs.com' },
    update: {
      passwordHash,
      nombre: 'Cooperativa Agrícola Pampeana',
      rol: 'COOPERATIVA',
    },
    create: {
      email: 'cooperativa@dacs.com',
      passwordHash,
      nombre: 'Cooperativa Agrícola Pampeana',
      rol: 'COOPERATIVA',
    },
  });

  const tecnico = await prisma.usuario.upsert({
    where: { email: 'tecnico@dacs.com' },
    update: {
      passwordHash,
      nombre: 'Ing. Agr. Marcelo Morales (Asesor INTA)',
      rol: 'TECNICO',
    },
    create: {
      email: 'tecnico@dacs.com',
      passwordHash,
      nombre: 'Ing. Agr. Marcelo Morales (Asesor INTA)',
      rol: 'TECNICO',
    },
  });

  // Asociar al técnico extensionista con ambos productores (gonvasch@gmail.com y productor@dacs.com)
  for (const prod of [productorDemo, productor]) {
    await prisma.asociacionProductor.upsert({
      where: {
        tecnicoId_productorId: {
          tecnicoId: tecnico.id,
          productorId: prod.id,
        },
      },
      update: {},
      create: {
        tecnicoId: tecnico.id,
        productorId: prod.id,
      },
    });
  }

  const pronosticoTemplado = (base: Date) => [
    { fecha: formatearFechaISO(sumarDiasUtc(base, 0)), tempMax: 26.5, tempMin: 13.8, precipitacion: 0 },
    { fecha: formatearFechaISO(sumarDiasUtc(base, 1)), tempMax: 27.8, tempMin: 14.5, precipitacion: 2.4 },
    { fecha: formatearFechaISO(sumarDiasUtc(base, 2)), tempMax: 23.2, tempMin: 12.1, precipitacion: 18.5 },
    { fecha: formatearFechaISO(sumarDiasUtc(base, 3)), tempMax: 21.4, tempMin: 10.6, precipitacion: 6.2 },
    { fecha: formatearFechaISO(sumarDiasUtc(base, 4)), tempMax: 24.0, tempMin: 11.8, precipitacion: 0 },
    { fecha: formatearFechaISO(sumarDiasUtc(base, 5)), tempMax: 25.9, tempMin: 13.0, precipitacion: 0 },
    { fecha: formatearFechaISO(sumarDiasUtc(base, 6)), tempMax: 27.1, tempMin: 14.2, precipitacion: 1.5 },
  ];

  // Pronóstico con riesgo real de HELADA (≤ 0 °C en 72h) y ESTRÉS HÍDRICO (< 10 mm en 7 días)
  // para disparar alertas y envío de email en vivo al hacer clic en "Verificar alertas" (US-06).
  const pronosticoRiesgoClimatico = (base: Date) => [
    { fecha: formatearFechaISO(sumarDiasUtc(base, 0)), tempMax: 16.2, tempMin: 2.1, precipitacion: 0 },
    { fecha: formatearFechaISO(sumarDiasUtc(base, 1)), tempMax: 12.4, tempMin: -1.5, precipitacion: 0 },
    { fecha: formatearFechaISO(sumarDiasUtc(base, 2)), tempMax: 14.0, tempMin: 0.4, precipitacion: 1.2 },
    { fecha: formatearFechaISO(sumarDiasUtc(base, 3)), tempMax: 17.5, tempMin: 3.2, precipitacion: 0 },
    { fecha: formatearFechaISO(sumarDiasUtc(base, 4)), tempMax: 19.1, tempMin: 4.8, precipitacion: 0.8 },
    { fecha: formatearFechaISO(sumarDiasUtc(base, 5)), tempMax: 20.5, tempMin: 6.0, precipitacion: 0 },
    { fecha: formatearFechaISO(sumarDiasUtc(base, 6)), tempMax: 21.8, tempMin: 7.4, precipitacion: 0 },
  ];

  // 6. Parcelas demo completas para gonvasch@gmail.com (cubre US-01, US-04, US-05, US-06, US-08, US-09, US-10 y US-11)
  const asegurarParcelaDemo = async (config: {
    userId: string;
    nombre: string;
    hectareas: number;
    coordinates: number[][][];
    campanias: Array<{
      cultivo: string;
      campania: string;
      rindeReal: number;
      observaciones: string;
    }>;
    pronostico: Array<{
      fecha: string;
      tempMax: number;
      tempMin: number;
      precipitacion: number;
    }>;
  }) => {
    let parcela = await prisma.parcela.findFirst({
      where: { userId: config.userId, nombre: config.nombre },
    });

    if (!parcela) {
      const parcelaCreada = await prisma.parcela.create({
        data: {
          userId: config.userId,
          nombre: config.nombre,
          hectareas: config.hectareas,
          poligono: {
            type: 'Polygon',
            coordinates: config.coordinates,
          },
        },
      });
      parcela = parcelaCreada;

      if (config.campanias.length > 0) {
        await prisma.campaniaCultivo.createMany({
          data: config.campanias.map((c) => ({
            parcelaId: parcelaCreada.id,
            ...c,
          })),
        });
      }
    }

    await prisma.pronosticoClima.upsert({
      where: { parcelaId: parcela.id },
      update: {
        datos: config.pronostico,
        fetchedAt: ahora,
      },
      create: {
        parcelaId: parcela.id,
        datos: config.pronostico,
        fetchedAt: ahora,
      },
    });

    return parcela;
  };

  // Parcela 1: Historial completo (3 campañas) + clima templado + 1 alerta visible en el panel
  const lotePergamino = await asegurarParcelaDemo({
    userId: productorDemo.id,
    nombre: 'Lote Don Pedro (Zona Pergamino)',
    hectareas: 8.5,
    coordinates: [
      [
        [-60.575, -33.890],
        [-60.571, -33.890],
        [-60.571, -33.893],
        [-60.575, -33.893],
        [-60.575, -33.890],
      ],
    ],
    campanias: [
      {
        cultivo: 'Trigo pan',
        campania: '2025/2026',
        rindeReal: 4.1,
        observaciones: 'Buena sanidad foliar y adecuada fertilización nitrogenada.',
      },
      {
        cultivo: 'Soja 1ra',
        campania: '2024/2025',
        rindeReal: 3.5,
        observaciones: 'Excelente rastrojo remanente y control de malezas en barbecho.',
      },
      {
        cultivo: 'Maíz tardío',
        campania: '2023/2024',
        rindeReal: 8.2,
        observaciones: 'Alto aporte de carbono y buena infiltración en el perfil.',
      },
    ],
    pronostico: pronosticoTemplado(hoyUtc),
  });

  // Alerta inicial visible en el Panel Principal (se puede reenviar email o marcar como leída)
  const fechaAlertaDemo = formatearFechaISO(hoyUtc);
  await prisma.alerta.upsert({
    where: {
      parcelaId_tipo_fechaEvento: {
        parcelaId: lotePergamino.id,
        tipo: 'HELADA',
        fechaEvento: fechaAlertaDemo,
      },
    },
    update: {},
    create: {
      userId: productorDemo.id,
      parcelaId: lotePergamino.id,
      tipo: 'HELADA',
      fechaEvento: fechaAlertaDemo,
      valorDetectado: -0.8,
      umbral: 0,
      mensaje: `Riesgo de helada en Lote Don Pedro (Zona Pergamino) para el ${fechaAlertaDemo}: mínima prevista de -0.8 °C (umbral ≤ 0 °C).`,
      emailEnviado: true,
      enviadoAt: ahora,
      leida: false,
    },
  });

  // Parcela 2: Historial con Soja/Girasol + pronóstico con HELADA (-1.5 °C) y SEQUÍA (2.0 mm)
  // Sin alerta precargada: al pulsar "Verificar alertas" en vivo crea alertas y envía mail a gonvasch@gmail.com
  await asegurarParcelaDemo({
    userId: productorDemo.id,
    nombre: 'Lote El Aromito (Zona Balcarce)',
    hectareas: 6.2,
    coordinates: [
      [
        [-58.265, -37.840],
        [-58.261, -37.840],
        [-58.261, -37.843],
        [-58.265, -37.843],
        [-58.265, -37.840],
      ],
    ],
    campanias: [
      {
        cultivo: 'Soja 1ra',
        campania: '2025/2026',
        rindeReal: 3.1,
        observaciones: 'Ciclo con déficit hídrico moderado; conviene rotar con gramínea.',
      },
      {
        cultivo: 'Girasol',
        campania: '2024/2025',
        rindeReal: 2.4,
        observaciones: 'Buena exploración radicular profunda.',
      },
    ],
    pronostico: pronosticoRiesgoClimatico(hoyUtc),
  });

  // Parcela 3: Sin historial de campañas (ideal para demostrar US-08 CA3 y carga en vivo en US-04)
  await asegurarParcelaDemo({
    userId: productorDemo.id,
    nombre: 'Lote La Esperanza (Sin historial)',
    hectareas: 4.8,
    coordinates: [
      [
        [-64.355, -33.130],
        [-64.352, -33.130],
        [-64.352, -33.132],
        [-64.355, -33.132],
        [-64.355, -33.130],
      ],
    ],
    campanias: [],
    pronostico: pronosticoTemplado(hoyUtc),
  });

  // Parcela demo para productor@dacs.com (se conserva para compatibilidad con pruebas existentes)
  await asegurarParcelaDemo({
    userId: productor.id,
    nombre: 'Lote Don Pedro (Campo Norte)',
    hectareas: 8.8,
    coordinates: [
      [
        [-62.26, -38.71],
        [-62.24, -38.71],
        [-62.24, -38.73],
        [-62.26, -38.73],
        [-62.26, -38.71],
      ],
    ],
    campanias: [
      {
        cultivo: 'Trigo pan',
        campania: '2025/2026',
        rindeReal: 3.9,
        observaciones: 'Campaña con adecuada disponibilidad de fósforo.',
      },
      {
        cultivo: 'Soja 1ra',
        campania: '2024/2025',
        rindeReal: 3.4,
        observaciones: 'Buen rastrojo remanente.',
      },
    ],
    pronostico: pronosticoTemplado(hoyUtc),
  });

  console.log('✅ Usuarios demo (gonvasch@gmail.com, productor@dacs.com, cooperativa@dacs.com, tecnico@dacs.com), parcelas, alertas y asociaciones sembradas.');
  console.log('🌾 Seed completado con éxito.');
}

main()
  .catch((e) => {
    console.error('❌ Error al ejecutar el seed:', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
