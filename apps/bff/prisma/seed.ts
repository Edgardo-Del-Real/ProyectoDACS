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

  // 4. Cotizaciones iniciales de respaldo (US-07 CA 2 / RNF-09)
  //
  // Solo se cargan si la tabla Precio está vacía, para garantizar que la pantalla de Mercado
  // y el gráfico de tendencia tengan últimos valores guardados si la Bolsa de Cereales no
  // responde (ej. bloqueo 403 o caída). Cuando la Bolsa responde, `obtenerCotizacionesMercado()`
  // sincroniza y antepone las cotizaciones oficiales reales.
  const preciosExistentes = await prisma.precio.count();
  if (preciosExistentes === 0) {
    const fuenteRespaldo = 'Referencia inicial de respaldo (FOB)';
    const seriesBase: Array<{
      cultivo: string;
      spot: number;
      futuros: Array<{ posicion: string; delta: number }>;
    }> = [
      {
        cultivo: 'Soja',
        spot: 395,
        futuros: [
          { posicion: 'MAY27', delta: 8 },
          { posicion: 'JUL27', delta: 14 },
          { posicion: 'NOV27', delta: 19 },
        ],
      },
      {
        cultivo: 'Maíz',
        spot: 205,
        futuros: [
          { posicion: 'ABR27', delta: -4 },
          { posicion: 'JUL27', delta: 3 },
          { posicion: 'DIC27', delta: 9 },
        ],
      },
      {
        cultivo: 'Trigo',
        spot: 235,
        futuros: [
          { posicion: 'ENE27', delta: 5 },
          { posicion: 'MAR27', delta: 11 },
          { posicion: 'JUL27', delta: 16 },
        ],
      },
      {
        cultivo: 'Girasol',
        spot: 430,
        futuros: [
          { posicion: 'MAR27', delta: 6 },
          { posicion: 'MAY27', delta: 10 },
        ],
      },
      {
        cultivo: 'Sorgo',
        spot: 185,
        futuros: [
          { posicion: 'MAY27', delta: 4 },
          { posicion: 'JUL27', delta: 7 },
        ],
      },
      {
        cultivo: 'Cebada',
        spot: 225,
        futuros: [
          { posicion: 'ENE27', delta: 4 },
          { posicion: 'MAR27', delta: 9 },
        ],
      },
    ];

    const diasOffsets = [10, 7, 5, 3, 1];
    const ajustesHistoricos = [-9, -5, -2, 3, 0];
    const hoyUtc = new Date();
    hoyUtc.setUTCHours(0, 0, 0, 0);

    const filasPrecio: Array<{
      cultivo: string;
      posicion: string;
      fecha: Date;
      fuente: string;
      valor: number;
      moneda: string;
    }> = [];

    for (const serie of seriesBase) {
      for (let i = 0; i < diasOffsets.length; i++) {
        const fecha = new Date(hoyUtc);
        fecha.setUTCDate(fecha.getUTCDate() - diasOffsets[i]);
        const ajuste = ajustesHistoricos[i];

        filasPrecio.push({
          cultivo: serie.cultivo,
          posicion: 'DISPONIBLE',
          fecha,
          fuente: fuenteRespaldo,
          valor: serie.spot + ajuste,
          moneda: 'USD',
        });

        for (const fut of serie.futuros) {
          filasPrecio.push({
            cultivo: serie.cultivo,
            posicion: fut.posicion,
            fecha,
            fuente: fuenteRespaldo,
            valor: serie.spot + fut.delta + ajuste,
            moneda: 'USD',
          });
        }
      }
    }

    await prisma.precio.createMany({
      data: filasPrecio,
      skipDuplicates: true,
    });
    console.log(`✅ ${filasPrecio.length} cotizaciones iniciales de respaldo cargadas.`);
  } else {
    console.log(`ℹ️  Cotizaciones de mercado: ya existen ${preciosExistentes} registros en BD.`);
  }

  // 5. Usuarios de prueba y asociación técnico-productor (Fase 2 / US-11)
  // Contraseña de acceso para los usuarios de prueba: "12345678"
  const passwordHash = await bcrypt.hash('12345678', 10);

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

  await prisma.asociacionProductor.upsert({
    where: {
      tecnicoId_productorId: {
        tecnicoId: tecnico.id,
        productorId: productor.id,
      },
    },
    update: {},
    create: {
      tecnicoId: tecnico.id,
      productorId: productor.id,
    },
  });

  const parcelaExistente = await prisma.parcela.findFirst({
    where: { userId: productor.id },
  });

  if (!parcelaExistente) {
    const parcela = await prisma.parcela.create({
      data: {
        userId: productor.id,
        nombre: 'Lote Don Pedro (Campo Norte)',
        hectareas: 85.5,
        poligono: {
          type: 'Polygon',
          coordinates: [
            [
              [-62.26, -38.71],
              [-62.24, -38.71],
              [-62.24, -38.73],
              [-62.26, -38.73],
              [-62.26, -38.71],
            ],
          ],
        },
      },
    });

    await prisma.campaniaCultivo.createMany({
      data: [
        {
          parcelaId: parcela.id,
          cultivo: 'Trigo pan',
          campania: '2025/2026',
          rindeReal: 3.9,
          observaciones: 'Campaña con adecuada disponibilidad de fósforo.',
        },
        {
          parcelaId: parcela.id,
          cultivo: 'Soja 1ra',
          campania: '2024/2025',
          rindeReal: 3.4,
          observaciones: 'Buen rastrojo remanente.',
        },
      ],
    });

    await prisma.pronosticoClima.create({
      data: {
        parcelaId: parcela.id,
        datos: [
          { fecha: '2026-11-15', tempMax: 26.5, tempMin: 14.2, precipitacion: 0 },
          { fecha: '2026-11-16', tempMax: 28.0, tempMin: 15.0, precipitacion: 0 },
          { fecha: '2026-11-17', tempMax: 24.1, tempMin: 12.8, precipitacion: 18.5 },
          { fecha: '2026-11-18', tempMax: 21.0, tempMin: 10.5, precipitacion: 4.2 },
          { fecha: '2026-11-19', tempMax: 23.4, tempMin: 11.0, precipitacion: 0 },
          { fecha: '2026-11-20', tempMax: 25.0, tempMin: 13.2, precipitacion: 0 },
          { fecha: '2026-11-21', tempMax: 27.2, tempMin: 14.5, precipitacion: 0 },
        ],
      },
    });
  }

  console.log('✅ Asociación técnico-productor y parcela demo sembradas.');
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
