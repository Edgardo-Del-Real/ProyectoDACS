/**
 * Contract tests for the agro routes: clima, rotación, recomendación and /api/alertas.
 *
 * They freeze the public responses (status + body) that the frontend consumes, plus the emails
 * each request sends, so the extraction of the agro service cannot change them silently.
 *
 * Full path under test: BFF routes -> real HTTP -> agro service (services/agro) and parcelas service
 * (services/parcelas), each listening on a random local port (the agro worker asks the parcelas
 * service over HTTP for parcelas and owners). Data lives in an in-memory store behind the Prisma
 * delegates of each service's own client (the BFF client has no model patched), Open-Meteo and the
 * mercado service are faked through `fetch` (BFF -> services and agro -> parcelas calls go through
 * to the real local services), the mailer uses a recording sender and the clock is frozen: no
 * external network, no database, no SMTP.
 */
import { after, before, beforeEach, describe, it, mock } from 'node:test';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import { climaRoutes } from '../routes/clima.js';
import { rotacionRoutes } from '../routes/rotacion.js';
import { recomendacionRoutes } from '../routes/recomendacion.js';
import { alertasRoutes } from '../routes/alertas.js';

// The agro service is another workspace: load it at runtime (tsx) so the BFF build does not
// compile files outside its rootDir.
const SERVICES_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '../../../../services');
const loadFrom = <T>(service: 'agro' | 'parcelas', file: string): Promise<T> =>
  import(pathToFileURL(resolve(SERVICES_DIR, service, 'src', file)).href) as Promise<T>;
const loadService = <T>(file: string): Promise<T> => loadFrom<T>('agro', file);

interface EmailAlertaPayload {
  to: string;
  subject: string;
  meta: unknown;
}

interface ServiceModules {
  buildApp: (opts: { logger: boolean }) => Promise<FastifyInstance>;
  prisma: unknown;
  alertaEmailService: {
    configurarSender: (sender: ((payload: EmailAlertaPayload) => Promise<void>) | null) => void;
  };
  limpiarRegistroFallasEnvio: () => void;
  isColaAlertasProcesando: () => boolean;
}

let service: ServiceModules;
let parcelasService: { buildApp: ServiceModules['buildApp']; prisma: unknown };

async function loadServiceModules(): Promise<ServiceModules> {
  const [parcelasApp, parcelasDb] = await Promise.all([
    loadFrom<Pick<ServiceModules, 'buildApp'>>('parcelas', 'app.ts'),
    loadFrom<Pick<ServiceModules, 'prisma'>>('parcelas', 'db.ts'),
  ]);
  parcelasService = { buildApp: parcelasApp.buildApp, prisma: parcelasDb.prisma };
  const [app, db, mailer, alertas] = await Promise.all([
    loadService<Pick<ServiceModules, 'buildApp'>>('app.ts'),
    loadService<Pick<ServiceModules, 'prisma'>>('db.ts'),
    loadService<Pick<ServiceModules, 'alertaEmailService'>>('services/alertas/alerta-mailer.ts'),
    loadService<Pick<ServiceModules, 'limpiarRegistroFallasEnvio' | 'isColaAlertasProcesando'>>(
      'services/alertas/alertas.ts',
    ),
  ]);
  return {
    buildApp: app.buildApp,
    prisma: db.prisma,
    alertaEmailService: mailer.alertaEmailService,
    limpiarRegistroFallasEnvio: alertas.limpiarRegistroFallasEnvio,
    isColaAlertasProcesando: alertas.isColaAlertasProcesando,
  };
}

const NOW = new Date('2026-12-09T12:00:00.000Z');
const HOUR_MS = 60 * 60 * 1000;
const MERCADO_URL = 'http://mercado.contract.test';

const USER_ID = 'user-1';
const OTHER_USER_ID = 'user-2';
const TECNICO_ID = 'tecnico-1';

type Row = Record<string, unknown>;

interface Store {
  usuario: Row[];
  parcela: Row[];
  asociacionProductor: Row[];
  campaniaCultivo: Row[];
  cultivo: Row[];
  reglaRotacion: Row[];
  pronosticoClima: Row[];
  alerta: Row[];
}

const square = (lng: number, lat: number) => ({
  type: 'Polygon',
  coordinates: [[[lng, lat], [lng + 0.01, lat], [lng + 0.01, lat + 0.01], [lng, lat + 0.01], [lng, lat]]],
});

function buildStore(): Store {
  const at = (iso: string) => new Date(iso);
  const cultivo = [
    { id: 'c-soja', nombre: 'Soja', familiaBotanica: 'Leguminosa', cicloDias: 140, tempMinCritica: 2, createdAt: at('2026-01-01T00:00:00Z') },
    { id: 'c-maiz', nombre: 'Maíz', familiaBotanica: 'Gramínea', cicloDias: 150, tempMinCritica: 0, createdAt: at('2026-01-01T00:00:01Z') },
    { id: 'c-trigo', nombre: 'Trigo', familiaBotanica: 'Gramínea', cicloDias: 180, tempMinCritica: -4, createdAt: at('2026-01-01T00:00:02Z') },
    { id: 'c-girasol', nombre: 'Girasol', familiaBotanica: 'Asterácea', cicloDias: 130, tempMinCritica: -2, createdAt: at('2026-01-01T00:00:03Z') },
  ];
  const regla = (id: string, anterior: string, siguiente: string, espera: number, prioridad: number, efecto: string) => ({
    id,
    cultivoAnteriorId: anterior,
    cultivoSiguienteId: siguiente,
    aniosEsperaMin: espera,
    prioridadSugerencia: prioridad,
    efectoSuelo: efecto,
  });
  return {
    usuario: [
      { id: USER_ID, email: 'productor@example.com', nombre: 'Ana Productora', rol: 'AGRICULTOR' },
      { id: OTHER_USER_ID, email: 'otro@example.com', nombre: 'Otro', rol: 'AGRICULTOR' },
      { id: TECNICO_ID, email: 'tecnico@example.com', nombre: 'Tito Técnico', rol: 'TECNICO' },
    ],
    parcela: [
      { id: 'parcela-1', userId: USER_ID, nombre: 'Lote Norte', hectareas: 42.5, poligono: square(-60.5, -33.2) },
      { id: 'parcela-2', userId: USER_ID, nombre: 'Lote Sur', hectareas: 18, poligono: square(-60.6, -33.4) },
      { id: 'parcela-ajena', userId: OTHER_USER_ID, nombre: 'Ajena', hectareas: 10, poligono: square(-61, -34) },
    ],
    asociacionProductor: [{ id: 'asoc-1', tecnicoId: TECNICO_ID, productorId: USER_ID }],
    campaniaCultivo: [
      { id: 'cc-1', parcelaId: 'parcela-1', campania: '2023/24', cultivo: 'Maíz', createdAt: at('2023-10-01T00:00:00Z') },
      { id: 'cc-2', parcelaId: 'parcela-1', campania: '2024/25', cultivo: 'Soja', createdAt: at('2024-10-01T00:00:00Z') },
      { id: 'cc-3', parcelaId: 'parcela-1', campania: '2025/26', cultivo: 'Soja', createdAt: at('2025-10-01T00:00:00Z') },
    ],
    cultivo,
    reglaRotacion: [
      regla('r-1', 'c-soja', 'c-soja', 2, 1, 'Evitar monocultivo de soja: enfermedades de suelo.'),
      regla('r-2', 'c-soja', 'c-maiz', 0, 5, 'El maíz aprovecha el nitrógeno residual de la soja.'),
      regla('r-3', 'c-maiz', 'c-soja', 0, 4, 'La soja corta el ciclo de plagas del maíz.'),
      regla('r-4', 'c-maiz', 'c-trigo', 1, 1, 'Misma familia: esperar una campaña.'),
      regla('r-5', 'c-trigo', 'c-soja', 0, 4, 'Soja de segunda sobre rastrojo de trigo.'),
      regla('r-6', 'c-girasol', 'c-trigo', 0, 3, 'El trigo aprovecha la estructura que deja el girasol.'),
    ],
    pronosticoClima: [
      {
        id: 'pc-2',
        parcelaId: 'parcela-2',
        fetchedAt: new Date(NOW.getTime() - HOUR_MS),
        datos: [
          { fecha: '2026-12-09', tempMax: 31, tempMin: 18, precipitacion: 0 },
          { fecha: '2026-12-10', tempMax: 33, tempMin: 19, precipitacion: 0.4 },
          { fecha: '2026-12-11', tempMax: 34, tempMin: 20, precipitacion: 0 },
        ],
      },
    ],
    alerta: [
      {
        id: 'alerta-1', userId: USER_ID, parcelaId: 'parcela-2', tipo: 'SEQUIA', fechaEvento: '2026-12-08',
        valorDetectado: 2.5, umbral: 10, mensaje: 'Sequía prevista en Lote Sur', emailEnviado: true,
        enviadoAt: at('2026-12-08T09:00:00Z'), leida: false, createdAt: at('2026-12-08T09:00:00Z'),
      },
      {
        id: 'alerta-2', userId: USER_ID, parcelaId: 'parcela-1', tipo: 'HELADA', fechaEvento: '2026-12-05',
        valorDetectado: -1.5, umbral: 0, mensaje: 'Helada prevista en Lote Norte', emailEnviado: false,
        enviadoAt: null, leida: true, createdAt: at('2026-12-04T09:00:00Z'),
      },
      {
        id: 'alerta-ajena', userId: OTHER_USER_ID, parcelaId: 'parcela-ajena', tipo: 'HELADA', fechaEvento: '2026-12-06',
        valorDetectado: -3, umbral: 0, mensaje: 'Helada ajena', emailEnviado: false,
        enviadoAt: null, leida: false, createdAt: at('2026-12-05T09:00:00Z'),
      },
    ],
  };
}

// ---------------------------------------------------------------------------
// In-memory Prisma delegates (only the query shapes the agro code uses).
// ---------------------------------------------------------------------------

function matchesWhere(row: Row, where: Record<string, unknown> | undefined): boolean {
  if (!where) return true;
  return Object.entries(where).every(([k, v]) =>
    v !== null && typeof v === 'object' && 'in' in v ? (v.in as unknown[]).includes(row[k]) : row[k] === v,
  );
}

function compare(a: unknown, b: unknown): number {
  const va = a instanceof Date ? a.getTime() : a;
  const vb = b instanceof Date ? b.getTime() : b;
  if (typeof va === 'boolean' && typeof vb === 'boolean') return Number(va) - Number(vb);
  if (typeof va === 'number' && typeof vb === 'number') return va - vb;
  return String(va).localeCompare(String(vb));
}

function applyOrder(rows: Row[], orderBy: unknown): Row[] {
  if (!orderBy) return rows;
  const clauses = (Array.isArray(orderBy) ? orderBy : [orderBy]) as Record<string, 'asc' | 'desc'>[];
  return [...rows].sort((r1, r2) => {
    for (const clause of clauses) {
      const [key, dir] = Object.entries(clause)[0];
      const c = compare(r1[key], r2[key]);
      if (c !== 0) return dir === 'desc' ? -c : c;
    }
    return 0;
  });
}

function applySelect(row: Row, select: Record<string, unknown> | undefined): Row {
  if (!select) return { ...row };
  const out: Row = {};
  for (const [k, v] of Object.entries(select)) if (v) out[k] = row[k];
  return out;
}

interface QueryArgs {
  where?: Record<string, unknown>;
  orderBy?: unknown;
  select?: Record<string, unknown>;
  include?: Record<string, { select?: Record<string, unknown> } | boolean>;
}

let store: Store;
let seq = 0;

/** Resolves `include: { parcela | usuario: { select } }` against the store. */
function withIncludes(row: Row, include: QueryArgs['include']): Row {
  const out = { ...row };
  if (!include) return out;
  for (const [rel, spec] of Object.entries(include)) {
    const select = typeof spec === 'object' ? spec.select : undefined;
    if (rel === 'parcela') {
      const p = store.parcela.find((x) => x.id === row.parcelaId);
      out.parcela = p ? applySelect(p, select) : null;
    } else if (rel === 'usuario') {
      const u = store.usuario.find((x) => x.id === row.userId);
      out.usuario = u ? applySelect(u, select) : null;
    } else {
      throw new Error(`Unsupported include in contract fake: ${rel}`);
    }
  }
  return out;
}

function genericDelegate(model: keyof Store) {
  const findMany = async (args: QueryArgs = {}) =>
    applyOrder(store[model].filter((r) => matchesWhere(r, args.where)), args.orderBy).map((r) =>
      args.include ? withIncludes(r, args.include) : applySelect(r, args.select),
    );
  const findFirst = async (args: QueryArgs = {}) => (await findMany(args))[0] ?? null;
  return { findMany, findFirst, findUnique: findFirst };
}

function cultivoDelegate() {
  const byId = (id: unknown) => store.cultivo.find((c) => c.id === id);
  return {
    findMany: async (args: QueryArgs = {}) =>
      applyOrder(store.cultivo, args.orderBy).map((c) => ({
        ...c,
        reglasOrigen: store.reglaRotacion
          .filter((r) => r.cultivoAnteriorId === c.id)
          .map((r) => ({ ...r, cultivoSiguiente: byId(r.cultivoSiguienteId) })),
        reglasDestino: store.reglaRotacion
          .filter((r) => r.cultivoSiguienteId === c.id)
          .map((r) => ({ ...r, cultivoAnterior: byId(r.cultivoAnteriorId) })),
      })),
  };
}

function pronosticoDelegate() {
  return {
    findUnique: async ({ where }: { where: { parcelaId: string } }) =>
      store.pronosticoClima.find((p) => p.parcelaId === where.parcelaId) ?? null,
    upsert: async (args: { where: { parcelaId: string }; create: Row; update: Row }) => {
      const existing = store.pronosticoClima.find((p) => p.parcelaId === args.where.parcelaId);
      if (existing) return Object.assign(existing, args.update);
      seq += 1;
      const created = { id: `pc-new-${seq}`, ...args.create };
      store.pronosticoClima.push(created);
      return created;
    },
  };
}

function alertaDelegate() {
  const base = genericDelegate('alerta');
  return {
    ...base,
    upsert: async (args: {
      where: { parcelaId_tipo_fechaEvento: { parcelaId: string; tipo: string; fechaEvento: string } };
      create: Row;
      update: Row;
    }) => {
      const key = args.where.parcelaId_tipo_fechaEvento;
      const existing = store.alerta.find(
        (a) => a.parcelaId === key.parcelaId && a.tipo === key.tipo && a.fechaEvento === key.fechaEvento,
      );
      if (existing) return Object.assign(existing, args.update);
      seq += 1;
      const created = { id: `alerta-new-${seq}`, enviadoAt: null, leida: false, createdAt: new Date(), ...args.create };
      store.alerta.push(created);
      return { ...created };
    },
    update: async (args: { where: { id: string }; data: Row }) => {
      const row = store.alerta.find((a) => a.id === args.where.id);
      if (!row) throw new Error(`Alerta ${args.where.id} not found`);
      return { ...Object.assign(row, args.data) };
    },
    updateMany: async (args: { where: Record<string, unknown>; data: Row }) => {
      const rows = store.alerta.filter((a) => matchesWhere(a, args.where));
      for (const r of rows) Object.assign(r, args.data);
      return { count: rows.length };
    },
  };
}

const FAKES: Record<string, () => Record<string, unknown>> = {
  usuario: () => genericDelegate('usuario'),
  parcela: () => genericDelegate('parcela'),
  asociacionProductor: () => genericDelegate('asociacionProductor'),
  campaniaCultivo: () => genericDelegate('campaniaCultivo'),
  cultivo: cultivoDelegate,
  pronosticoClima: pronosticoDelegate,
  alerta: alertaDelegate,
};

/**
 * Which models each process's client serves. The agro service owns clima, alertas and the crop
 * catalog; the parcelas service owns usuarios, parcelas, asociaciones and campañas; the BFF owns
 * none of them. Patching only these lists makes a stray access to a model the process does not
 * own fail loudly (it would hit the real database client).
 */
const AGRO_MODELS = ['cultivo', 'pronosticoClima', 'alerta'];
const PARCELAS_MODELS = ['usuario', 'parcela', 'asociacionProductor', 'campaniaCultivo'];

const originals: Array<{ target: Record<string, unknown>; orig: Record<string, unknown> }> = [];

function installFakePrisma(): void {
  const clients: Array<[unknown, string[]]> = [
    [parcelasService.prisma, PARCELAS_MODELS],
    [service.prisma, AGRO_MODELS],
  ];
  for (const [client, models] of clients) {
    for (const model of models) {
      const target = (client as Record<string, Record<string, unknown>>)[model];
      const fake = FAKES[model]();
      originals.push({ target, orig: Object.fromEntries(Object.keys(fake).map((k) => [k, target[k]])) });
      Object.assign(target, fake);
    }
  }
}

function restorePrisma(): void {
  for (const { target, orig } of originals) Object.assign(target, orig);
  originals.length = 0;
}

// ---------------------------------------------------------------------------
// Fake network: Open-Meteo and the mercado service. BFF -> agro/parcelas and agro -> parcelas calls
// go through to the real local services. Anything else fails loudly.
// ---------------------------------------------------------------------------

const originalFetch = globalThis.fetch;
const originalMercadoUrl = process.env.MERCADO_SERVICE_URL;
const originalAgroUrl = process.env.AGRO_SERVICE_URL;
const originalParcelasUrl = process.env.PARCELAS_SERVICE_URL;

const OPEN_METEO_DAILY = {
  time: ['2026-12-09', '2026-12-10', '2026-12-11', '2026-12-12', '2026-12-13', '2026-12-14', '2026-12-15'],
  temperature_2m_max: [24, 22, 15, 18, 26, 28, 27],
  temperature_2m_min: [10, 4, -1.5, 1, 12, 14, 13],
  precipitation_sum: [0, 0.2, 0, 0, 0.1, 0, 0],
};

const PRECIOS: Record<string, number> = { Soja: 330, 'Maíz': 185, Trigo: 210 };

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

function installFakeFetch(): void {
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input instanceof Request ? input.url : input));
    if (url.origin === process.env.AGRO_SERVICE_URL || url.origin === process.env.PARCELAS_SERVICE_URL) {
      return originalFetch(input, init);
    }
    if (url.hostname === 'api.open-meteo.com') return json({ daily: OPEN_METEO_DAILY });
    if (url.origin === MERCADO_URL && url.pathname === '/precios/ultimo') {
      const valor = PRECIOS[url.searchParams.get('cultivo') ?? ''];
      return json({ precio: valor ? { valor, fecha: '2026-12-08T00:00:00.000Z', moneda: 'USD' } : null });
    }
    throw new Error(`Unexpected network call in contract test: ${url.href}`);
  }) as typeof fetch;
}

// ---------------------------------------------------------------------------
// App under test: the real route plugins with a fake authenticate hook.
// ---------------------------------------------------------------------------

const USERS_BY_TOKEN: Record<string, { id: string; email: string; rol: string }> = {
  'Bearer productor': { id: USER_ID, email: 'productor@example.com', rol: 'AGRICULTOR' },
  'Bearer tecnico': { id: TECNICO_ID, email: 'tecnico@example.com', rol: 'TECNICO' },
};

async function buildApp(): Promise<FastifyInstance> {
  const app = Fastify({ logger: false });
  app.decorate('authenticate', async (request: FastifyRequest, reply: FastifyReply) => {
    const user = USERS_BY_TOKEN[request.headers.authorization ?? ''];
    if (!user) {
      await reply.code(401).send({ error: 'No autorizado' });
      return;
    }
    request.user = user as FastifyRequest['user'];
  });
  await app.register(climaRoutes, { prefix: '/api/parcelas' });
  await app.register(rotacionRoutes, { prefix: '/api/parcelas' });
  await app.register(recomendacionRoutes, { prefix: '/api/parcelas' });
  await app.register(alertasRoutes, { prefix: '/api/alertas' });
  await app.ready();
  return app;
}

/**
 * Lets the background alert queue (enqueued by GET /clima) finish before the next case. The worker
 * now asks the parcelas service over HTTP, so besides yielding to the event loop it waits until the
 * queue reports idle.
 */
const drainBackground = async () => {
  for (let i = 0; i < 10; i += 1) await new Promise((r) => setImmediate(r));
  while (service.isColaAlertasProcesando()) await new Promise((r) => setTimeout(r, 5));
};

type Method = 'GET' | 'POST' | 'PATCH';
interface Case {
  name: string;
  method: Method;
  url: string;
  body?: unknown;
  token?: 'productor' | 'tecnico' | null;
}

const cases: Case[] = [
  { name: 'GET /api/parcelas/:id/clima (no cache: Open-Meteo)', method: 'GET', url: '/api/parcelas/parcela-1/clima' },
  { name: 'GET /api/parcelas/:id/clima (fresh cache)', method: 'GET', url: '/api/parcelas/parcela-2/clima' },
  { name: 'GET /api/parcelas/:id/clima (associated tecnico)', method: 'GET', url: '/api/parcelas/parcela-2/clima', token: 'tecnico' },
  { name: 'GET /api/parcelas/:id/clima (other owner)', method: 'GET', url: '/api/parcelas/parcela-ajena/clima' },
  { name: 'GET /api/parcelas/:id/clima without token', method: 'GET', url: '/api/parcelas/parcela-1/clima', token: null },
  { name: 'GET /api/parcelas/catalogo-rotacion', method: 'GET', url: '/api/parcelas/catalogo-rotacion' },
  { name: 'GET /api/parcelas/:id/rotacion (default horizon)', method: 'GET', url: '/api/parcelas/parcela-1/rotacion' },
  { name: 'GET /api/parcelas/:id/rotacion?anios=6', method: 'GET', url: '/api/parcelas/parcela-1/rotacion?anios=6' },
  { name: 'GET /api/parcelas/:id/rotacion (no history, tecnico)', method: 'GET', url: '/api/parcelas/parcela-2/rotacion', token: 'tecnico' },
  { name: 'GET /api/parcelas/:id/rotacion?anios=7 (schema)', method: 'GET', url: '/api/parcelas/parcela-1/rotacion?anios=7' },
  { name: 'GET /api/parcelas/:id/rotacion (other owner)', method: 'GET', url: '/api/parcelas/parcela-ajena/rotacion' },
  { name: 'POST /api/parcelas/:id/recomendacion', method: 'POST', url: '/api/parcelas/parcela-1/recomendacion' },
  { name: 'POST /api/parcelas/:id/recomendacion (cached forecast)', method: 'POST', url: '/api/parcelas/parcela-2/recomendacion' },
  { name: 'POST /api/parcelas/:id/recomendacion (tecnico is not owner)', method: 'POST', url: '/api/parcelas/parcela-1/recomendacion', token: 'tecnico' },
  { name: 'POST /api/parcelas/:id/recomendacion (other owner)', method: 'POST', url: '/api/parcelas/parcela-ajena/recomendacion' },
  { name: 'GET /api/alertas', method: 'GET', url: '/api/alertas' },
  { name: 'GET /api/alertas?soloNoLeidas=true', method: 'GET', url: '/api/alertas?soloNoLeidas=true' },
  { name: 'GET /api/alertas?parcelaId=parcela-1', method: 'GET', url: '/api/alertas?parcelaId=parcela-1' },
  { name: 'GET /api/alertas without token', method: 'GET', url: '/api/alertas', token: null },
  { name: 'POST /api/alertas/verificar (one parcela)', method: 'POST', url: '/api/alertas/verificar', body: { parcelaId: 'parcela-1' } },
  { name: 'POST /api/alertas/verificar (all parcelas)', method: 'POST', url: '/api/alertas/verificar', body: {} },
  { name: 'POST /api/alertas/verificar (other owner)', method: 'POST', url: '/api/alertas/verificar', body: { parcelaId: 'parcela-ajena' } },
  { name: 'PATCH /api/alertas/:id/leida', method: 'PATCH', url: '/api/alertas/alerta-1/leida', body: { leida: true } },
  { name: 'PATCH /api/alertas/:id/leida (mark unread)', method: 'PATCH', url: '/api/alertas/alerta-2/leida', body: { leida: false } },
  { name: 'PATCH /api/alertas/:id/leida (other owner)', method: 'PATCH', url: '/api/alertas/alerta-ajena/leida', body: { leida: true } },
  { name: 'POST /api/alertas/test-email', method: 'POST', url: '/api/alertas/test-email' },
  { name: 'POST /api/alertas/:id/reenviar-email', method: 'POST', url: '/api/alertas/alerta-2/reenviar-email' },
  { name: 'POST /api/alertas/:id/reenviar-email (other owner)', method: 'POST', url: '/api/alertas/alerta-ajena/reenviar-email' },
];

describe('Contract: agro routes (clima, rotación, recomendación, alertas)', () => {
  let app: FastifyInstance;
  let serviceApp: FastifyInstance;
  let parcelasApp: FastifyInstance;
  let emails: EmailAlertaPayload[] = [];

  before(async () => {
    service = await loadServiceModules();
    mock.timers.enable({ apis: ['Date'], now: NOW });
    process.env.MERCADO_SERVICE_URL = MERCADO_URL;
    installFakePrisma();
    service.alertaEmailService.configurarSender(async (payload) => {
      emails.push(payload);
    });
    parcelasApp = await parcelasService.buildApp({ logger: false });
    await parcelasApp.listen({ port: 0, host: '127.0.0.1' });
    const parcelasAddress = parcelasApp.server.address();
    if (!parcelasAddress || typeof parcelasAddress === 'string') throw new Error('Parcelas service did not bind a TCP port');
    process.env.PARCELAS_SERVICE_URL = `http://127.0.0.1:${parcelasAddress.port}`;
    serviceApp = await service.buildApp({ logger: false });
    await serviceApp.listen({ port: 0, host: '127.0.0.1' });
    const address = serviceApp.server.address();
    if (!address || typeof address === 'string') throw new Error('Service did not bind a TCP port');
    process.env.AGRO_SERVICE_URL = `http://127.0.0.1:${address.port}`;
    installFakeFetch();
    app = await buildApp();
  });

  after(async () => {
    await app.close();
    await serviceApp.close();
    await parcelasApp.close();
    service.alertaEmailService.configurarSender(null);
    restorePrisma();
    globalThis.fetch = originalFetch;
    if (originalAgroUrl === undefined) delete process.env.AGRO_SERVICE_URL;
    else process.env.AGRO_SERVICE_URL = originalAgroUrl;
    if (originalParcelasUrl === undefined) delete process.env.PARCELAS_SERVICE_URL;
    else process.env.PARCELAS_SERVICE_URL = originalParcelasUrl;
    if (originalMercadoUrl === undefined) delete process.env.MERCADO_SERVICE_URL;
    else process.env.MERCADO_SERVICE_URL = originalMercadoUrl;
    mock.timers.reset();
  });

  beforeEach(() => {
    store = buildStore();
    seq = 0;
    emails = [];
    service.limpiarRegistroFallasEnvio();
  });

  for (const c of cases) {
    it(c.name, async (t) => {
      const token = c.token === undefined ? 'productor' : c.token;
      const res = await app.inject({
        method: c.method,
        url: c.url,
        headers: token ? { authorization: `Bearer ${token}` } : {},
        ...(c.body !== undefined ? { payload: c.body as object } : {}),
      });
      await drainBackground();
      t.assert.snapshot({
        status: res.statusCode,
        body: res.json(),
        emails: emails.map((e) => ({ to: e.to, subject: e.subject, meta: e.meta })),
      });
    });
  }
});
