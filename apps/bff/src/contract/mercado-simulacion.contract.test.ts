/**
 * Contract tests for /api/mercado and /api/parcelas/:id/simulacion.
 *
 * They freeze the public responses (status + body) that the frontend consumes, so the
 * extraction of the mercado service cannot change them silently. The snapshots were recorded
 * against the monolith (commit 605849a) and must not change.
 *
 * Full path under test: BFF routes -> real HTTP -> mercado service (services/mercado), agro
 * service (services/agro, which owns the crop catalog the simulación reads) and parcelas service
 * (services/parcelas, which owns the parcela and its campañas), each listening on a random local
 * port. Data lives in an in-memory store behind the Prisma delegates of each service's own client
 * (the BFF client has no model patched) and the BCRA call is faked: no external network, no
 * database.
 *
 * Dates are relative to "today" and normalized before comparing against the snapshot.
 */
import { after, afterEach, before, beforeEach, describe, it } from 'node:test';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import { mercadoRoutes } from '../routes/mercado.js';
import { simulacionRoutes } from '../routes/simulacion.js';

// The services are other workspaces: load them at runtime (tsx) so the BFF build does not
// compile files outside its rootDir.
const SERVICES_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '../../../../services');
const loadFrom = <T>(service: 'mercado' | 'agro' | 'parcelas', file: string): Promise<T> =>
  import(pathToFileURL(resolve(SERVICES_DIR, service, 'src', file)).href) as Promise<T>;
const loadService = <T>(file: string): Promise<T> => loadFrom<T>('mercado', file);

interface ServiceModules {
  buildApp: (opts: { logger: boolean }) => Promise<FastifyInstance>;
  prisma: unknown;
  FUENTE_BOLSA: string;
  resetearCacheTipoCambio: () => void;
}

let service: ServiceModules;
let agroService: { buildApp: ServiceModules['buildApp']; prisma: unknown };
let parcelasService: { buildApp: ServiceModules['buildApp']; prisma: unknown };

async function loadServiceModules(): Promise<ServiceModules> {
  const [agroApp, agroDb] = await Promise.all([
    loadFrom<Pick<ServiceModules, 'buildApp'>>('agro', 'app.ts'),
    loadFrom<Pick<ServiceModules, 'prisma'>>('agro', 'db.ts'),
  ]);
  agroService = { buildApp: agroApp.buildApp, prisma: agroDb.prisma };
  const [parcelasApp, parcelasDb] = await Promise.all([
    loadFrom<Pick<ServiceModules, 'buildApp'>>('parcelas', 'app.ts'),
    loadFrom<Pick<ServiceModules, 'prisma'>>('parcelas', 'db.ts'),
  ]);
  parcelasService = { buildApp: parcelasApp.buildApp, prisma: parcelasDb.prisma };
  const [app, db, mercado, tipoCambio] = await Promise.all([
    loadService<Pick<ServiceModules, 'buildApp'>>('app.ts'),
    loadService<Pick<ServiceModules, 'prisma'>>('db.ts'),
    loadService<Pick<ServiceModules, 'FUENTE_BOLSA'>>('services/mercado.ts'),
    loadService<Pick<ServiceModules, 'resetearCacheTipoCambio'>>('services/tipoCambio.ts'),
  ]);
  return {
    buildApp: app.buildApp,
    prisma: db.prisma,
    FUENTE_BOLSA: mercado.FUENTE_BOLSA,
    resetearCacheTipoCambio: tipoCambio.resetearCacheTipoCambio,
  };
}

const USER_ID = 'user-1';
const PARCELA_ID = 'parcela-1';

const DAY_MS = 24 * 60 * 60 * 1000;
const todayUtc = (): Date => {
  const d = new Date();
  d.setUTCHours(0, 0, 0, 0);
  return d;
};
const daysAgo = (n: number): Date => new Date(todayUtc().getTime() - n * DAY_MS);
const iso = (d: Date): string => d.toISOString().slice(0, 10);

type Row = Record<string, unknown>;

interface Store {
  precio: Row[];
  parcela: Row[];
  cultivo: Row[];
  parametroEconomico: Row[];
  campaniaCultivo: Row[];
}

function buildStore(): Store {
  const now = new Date();
  const precio: Row[] = [];
  let seq = 0;
  const push = (cultivo: string, posicion: string, fecha: Date, valor: number) => {
    seq += 1;
    precio.push({
      id: `precio-${seq}`,
      cultivo,
      posicion,
      fecha,
      fuente: service.FUENTE_BOLSA,
      valor,
      moneda: 'USD',
      createdAt: now,
    });
  };
  // Soja: spot + two futures, with a previous day to compute variations and history.
  push('Soja', 'DISPONIBLE', daysAgo(2), 300);
  push('Soja', 'DISPONIBLE', daysAgo(1), 306);
  push('Soja', 'DISPONIBLE', daysAgo(0), 310.5);
  push('Soja', 'MAY27', daysAgo(1), 315);
  push('Soja', 'MAY27', daysAgo(0), 318);
  push('Soja', 'NOV27', daysAgo(0), 322.25);
  push('Maíz', 'DISPONIBLE', daysAgo(0), 190);
  push('Trigo', 'DISPONIBLE', daysAgo(0), 225);

  return {
    precio,
    parcela: [
      { id: PARCELA_ID, userId: USER_ID, nombre: 'Lote Norte', hectareas: 42.456 },
      { id: 'parcela-ajena', userId: 'otro-user', nombre: 'Ajena', hectareas: 10 },
    ],
    cultivo: [
      { nombre: 'Soja 1ra', familiaBotanica: 'Leguminosa' },
      { nombre: 'Maíz tardío', familiaBotanica: 'Gramínea' },
      { nombre: 'Trigo pan', familiaBotanica: 'Gramínea' },
      { nombre: 'Girasol', familiaBotanica: 'Asterácea' },
    ],
    parametroEconomico: [
      { cultivo: 'Soja 1ra', retencionPct: 26, costoPorHa: 400, fechaVigenteDesde: daysAgo(30), createdAt: daysAgo(30) },
      { cultivo: 'Maíz tardío', retencionPct: 9.5, costoPorHa: 560, fechaVigenteDesde: daysAgo(30), createdAt: daysAgo(30) },
      { cultivo: 'Trigo pan', retencionPct: 9.5, costoPorHa: 330, fechaVigenteDesde: daysAgo(30), createdAt: daysAgo(30) },
    ],
    campaniaCultivo: [
      { parcelaId: PARCELA_ID, cultivo: 'Soja 1ra', rindeReal: 32 },
      { parcelaId: PARCELA_ID, cultivo: 'Soja 1ra', rindeReal: 3.4 },
      { parcelaId: PARCELA_ID, cultivo: 'Maíz tardío', rindeReal: null },
    ],
  };
}

// ---------------------------------------------------------------------------
// Minimal in-memory implementation of the Prisma query shapes these routes use.
// ---------------------------------------------------------------------------

function matchesWhere(row: Row, where: Record<string, unknown> | undefined): boolean {
  if (!where) return true;
  return Object.entries(where).every(([key, cond]) => {
    const value = row[key];
    if (cond !== null && typeof cond === 'object' && !(cond instanceof Date)) {
      const c = cond as Record<string, unknown>;
      if ('in' in c) return (c.in as unknown[]).includes(value);
      if ('gte' in c) return (value as Date).getTime() >= (c.gte as Date).getTime();
      if ('lte' in c) return (value as Date).getTime() <= (c.lte as Date).getTime();
      if ('not' in c) return value !== c.not;
      return false;
    }
    if (cond instanceof Date) return (value as Date).getTime() === cond.getTime();
    return value === cond;
  });
}

function compare(a: unknown, b: unknown): number {
  const av = a instanceof Date ? a.getTime() : (a as string | number);
  const bv = b instanceof Date ? b.getTime() : (b as string | number);
  if (av < bv) return -1;
  if (av > bv) return 1;
  return 0;
}

function applyOrder(rows: Row[], orderBy: unknown): Row[] {
  if (!orderBy) return rows;
  const clauses = (Array.isArray(orderBy) ? orderBy : [orderBy]) as Record<string, 'asc' | 'desc'>[];
  // Stable sort keeps insertion order for ties, like a deterministic DB index scan would here.
  return [...rows].sort((r1, r2) => {
    for (const clause of clauses) {
      const [key, dir] = Object.entries(clause)[0];
      const c = compare(r1[key], r2[key]);
      if (c !== 0) return dir === 'desc' ? -c : c;
    }
    return 0;
  });
}

function applySelect(row: Row, select: Record<string, boolean> | undefined): Row {
  if (!select) return { ...row };
  const out: Row = {};
  for (const [k, v] of Object.entries(select)) if (v) out[k] = row[k];
  return out;
}

interface QueryArgs {
  where?: Record<string, unknown>;
  orderBy?: unknown;
  select?: Record<string, boolean>;
  distinct?: string[];
}

function delegate(getRows: () => Row[]) {
  const findMany = async (args: QueryArgs = {}) => {
    let rows = applyOrder(getRows().filter((r) => matchesWhere(r, args.where)), args.orderBy);
    if (args.distinct) {
      const seen = new Set<string>();
      rows = rows.filter((r) => {
        const key = args.distinct!.map((k) => String(r[k])).join('|');
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
    }
    return rows.map((r) => applySelect(r, args.select));
  };
  const findFirst = async (args: QueryArgs = {}) => (await findMany(args))[0] ?? null;
  return { findMany, findFirst };
}

type Patchable = Record<string, unknown>;
const MODELS = ['precio', 'parcela', 'cultivo', 'parametroEconomico', 'campaniaCultivo'] as const;

/**
 * Which process owns each model: the mercado service owns prices and economic parameters, the
 * agro service owns the crop catalog, the parcelas service owns parcelas and campañas.
 */
function clientFor(model: (typeof MODELS)[number]): Record<string, Patchable> {
  const owner =
    model === 'precio' || model === 'parametroEconomico'
      ? service.prisma
      : model === 'cultivo'
        ? agroService.prisma
        : parcelasService.prisma;
  return owner as unknown as Record<string, Patchable>;
}

let store: Store;
const originals = new Map<string, { findMany: unknown; findFirst: unknown }>();

function installFakePrisma(): void {
  for (const model of MODELS) {
    const target = clientFor(model)[model];
    originals.set(model, { findMany: target.findMany, findFirst: target.findFirst });
    const fake = delegate(() => store[model]);
    target.findMany = fake.findMany;
    target.findFirst = fake.findFirst;
  }
}

function restorePrisma(): void {
  for (const model of MODELS) {
    const target = clientFor(model)[model];
    const orig = originals.get(model);
    if (orig) {
      target.findMany = orig.findMany;
      target.findFirst = orig.findFirst;
    }
  }
}

// ---------------------------------------------------------------------------
// Fake BCRA endpoint (tipo de cambio). Everything else that touches the network fails loudly.
// ---------------------------------------------------------------------------

const originalFetch = globalThis.fetch;

function installFakeFetch(): void {
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    if (
      url.startsWith(process.env.MERCADO_SERVICE_URL ?? '\u0000') ||
      url.startsWith(process.env.AGRO_SERVICE_URL ?? '\u0000') ||
      url.startsWith(process.env.PARCELAS_SERVICE_URL ?? '\u0000')
    ) {
      return originalFetch(input, init);
    }
    if (url.includes('bcra')) {
      return new Response(
        JSON.stringify({
          status: 200,
          results: [
            {
              idVariable: 4,
              detalle: [
                { fecha: iso(daysAgo(1)), valor: 1450.5 },
                { fecha: iso(daysAgo(0)), valor: 1455.25 },
              ],
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    throw new Error(`Unexpected network call in contract test: ${url}`);
  }) as typeof fetch;
}

// ---------------------------------------------------------------------------
// Snapshot normalization: replace date-relative values with stable placeholders.
// ---------------------------------------------------------------------------

function normalize(value: unknown): unknown {
  const placeholders = new Map<string, string>();
  for (let i = 0; i <= 40; i += 1) placeholders.set(iso(daysAgo(i)), `<today-${i}>`);
  const walk = (v: unknown, key?: string): unknown => {
    if (Array.isArray(v)) return v.map((x) => walk(x));
    if (v && typeof v === 'object') {
      return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x, k)]));
    }
    if (typeof v === 'string') {
      if (key === 'fechaSimulacion') return '<timestamp>';
      let out = v;
      for (const [date, ph] of placeholders) out = out.split(date).join(ph);
      return out;
    }
    return v;
  };
  return walk(value);
}

// ---------------------------------------------------------------------------
// App under test: the real route plugins with a fake authenticate hook.
// ---------------------------------------------------------------------------

async function buildApp(): Promise<FastifyInstance> {
  const app = Fastify({ logger: false });
  app.decorate('authenticate', async (request: FastifyRequest, reply: FastifyReply) => {
    if (request.headers.authorization !== 'Bearer test') {
      await reply.code(401).send({ error: 'No autorizado' });
      return;
    }
    request.user = { id: USER_ID, email: 'test@example.com', rol: 'AGRICULTOR' };
  });
  await app.register(mercadoRoutes, { prefix: '/api/mercado' });
  await app.register(simulacionRoutes, { prefix: '/api/parcelas' });
  await app.ready();
  return app;
}

const AUTH = { authorization: 'Bearer test' };

describe('Contract: /api/mercado and /api/parcelas/:id/simulacion', () => {
  let app: FastifyInstance;
  let serviceApp: FastifyInstance;
  let agroApp: FastifyInstance;
  let parcelasApp: FastifyInstance;
  const previousServiceUrl = process.env.MERCADO_SERVICE_URL;
  const previousAgroUrl = process.env.AGRO_SERVICE_URL;
  const previousParcelasUrl = process.env.PARCELAS_SERVICE_URL;

  before(async () => {
    service = await loadServiceModules();
    installFakePrisma();
    installFakeFetch();
    serviceApp = await service.buildApp({ logger: false });
    await serviceApp.listen({ port: 0, host: '127.0.0.1' });
    const address = serviceApp.server.address();
    if (!address || typeof address === 'string') throw new Error('Service did not bind a TCP port');
    process.env.MERCADO_SERVICE_URL = `http://127.0.0.1:${address.port}`;
    agroApp = await agroService.buildApp({ logger: false });
    await agroApp.listen({ port: 0, host: '127.0.0.1' });
    const agroAddress = agroApp.server.address();
    if (!agroAddress || typeof agroAddress === 'string') throw new Error('Agro service did not bind a TCP port');
    process.env.AGRO_SERVICE_URL = `http://127.0.0.1:${agroAddress.port}`;
    parcelasApp = await parcelasService.buildApp({ logger: false });
    await parcelasApp.listen({ port: 0, host: '127.0.0.1' });
    const parcelasAddress = parcelasApp.server.address();
    if (!parcelasAddress || typeof parcelasAddress === 'string') throw new Error('Parcelas service did not bind a TCP port');
    process.env.PARCELAS_SERVICE_URL = `http://127.0.0.1:${parcelasAddress.port}`;
    app = await buildApp();
  });

  after(async () => {
    await app.close();
    await serviceApp.close();
    await agroApp.close();
    await parcelasApp.close();
    restorePrisma();
    globalThis.fetch = originalFetch;
    if (previousServiceUrl === undefined) delete process.env.MERCADO_SERVICE_URL;
    else process.env.MERCADO_SERVICE_URL = previousServiceUrl;
    if (previousAgroUrl === undefined) delete process.env.AGRO_SERVICE_URL;
    else process.env.AGRO_SERVICE_URL = previousAgroUrl;
    if (previousParcelasUrl === undefined) delete process.env.PARCELAS_SERVICE_URL;
    else process.env.PARCELAS_SERVICE_URL = previousParcelasUrl;
  });

  beforeEach(() => {
    store = buildStore();
    service.resetearCacheTipoCambio();
  });

  afterEach(() => {
    service.resetearCacheTipoCambio();
  });

  const cases: Array<{ name: string; method: 'GET' | 'POST'; url: string; body?: unknown; auth?: boolean }> = [
    { name: 'GET /api/mercado/cotizaciones (default cultivo)', method: 'GET', url: '/api/mercado/cotizaciones' },
    { name: 'GET /api/mercado/cotizaciones?cultivo=maiz', method: 'GET', url: '/api/mercado/cotizaciones?cultivo=maiz' },
    { name: 'GET /api/mercado/cotizaciones?cultivo=Girasol (no rows)', method: 'GET', url: '/api/mercado/cotizaciones?cultivo=Girasol' },
    { name: 'GET /api/mercado/cotizaciones?cultivo=Arroz (unsupported)', method: 'GET', url: '/api/mercado/cotizaciones?cultivo=Arroz' },
    { name: 'GET /api/mercado/cotizaciones without token', method: 'GET', url: '/api/mercado/cotizaciones', auth: false },
    { name: 'GET /api/mercado/historico (defaults)', method: 'GET', url: '/api/mercado/historico' },
    { name: 'GET /api/mercado/historico?posicion=MAY27&dias=7', method: 'GET', url: '/api/mercado/historico?cultivo=Soja&posicion=MAY27&dias=7' },
    { name: 'GET /api/mercado/historico?posicion=XX (invalid)', method: 'GET', url: '/api/mercado/historico?posicion=XX' },
    { name: 'GET /api/mercado/historico?dias=0 (schema)', method: 'GET', url: '/api/mercado/historico?dias=0' },
    { name: 'GET /api/mercado/cultivos', method: 'GET', url: '/api/mercado/cultivos' },
    { name: 'GET /api/parcelas/:id/simulacion/parametros', method: 'GET', url: `/api/parcelas/${PARCELA_ID}/simulacion/parametros` },
    { name: 'GET /api/parcelas/:id/simulacion/parametros (other owner)', method: 'GET', url: '/api/parcelas/parcela-ajena/simulacion/parametros' },
    { name: 'GET /api/parcelas/:id/simulacion/parametros without token', method: 'GET', url: `/api/parcelas/${PARCELA_ID}/simulacion/parametros`, auth: false },
    {
      name: 'POST /api/parcelas/:id/simulacion (two scenarios, 3 years)',
      method: 'POST',
      url: `/api/parcelas/${PARCELA_ID}/simulacion`,
      body: {
        horizonteAnios: 3,
        escenarios: [
          { id: 'a', nombre: 'Soja normal', cultivo: 'Soja 1ra' },
          { id: 'b', nombre: 'Maíz seco', cultivo: 'Maíz tardío', escenarioClima: 'seco', inversionPorHaUsd: 600 },
        ],
      },
    },
    {
      name: 'POST /api/parcelas/:id/simulacion (overrides, 5 years)',
      method: 'POST',
      url: `/api/parcelas/${PARCELA_ID}/simulacion`,
      body: {
        horizonteAnios: 5,
        tipoCambioOverride: 1500,
        escenarios: [
          { cultivo: 'Trigo pan', rindeBaseTnHa: 4.2, precioFobUsdOverride: 240, escenarioClima: 'favorable' },
          { cultivo: 'Girasol', escenarioClima: 'heladas' },
        ],
      },
    },
    {
      name: 'POST /api/parcelas/:id/simulacion (unknown cultivo)',
      method: 'POST',
      url: `/api/parcelas/${PARCELA_ID}/simulacion`,
      body: { horizonteAnios: 1, escenarios: [{ cultivo: 'Arroz largo fino' }] },
    },
    {
      name: 'POST /api/parcelas/:id/simulacion (invalid horizon)',
      method: 'POST',
      url: `/api/parcelas/${PARCELA_ID}/simulacion`,
      body: { horizonteAnios: 2, escenarios: [{ cultivo: 'Soja 1ra' }] },
    },
    {
      name: 'POST /api/parcelas/:id/simulacion (other owner)',
      method: 'POST',
      url: '/api/parcelas/parcela-ajena/simulacion',
      body: { horizonteAnios: 1, escenarios: [{ cultivo: 'Soja 1ra' }] },
    },
  ];

  for (const c of cases) {
    it(c.name, async (t) => {
      const res = await app.inject({
        method: c.method,
        url: c.url,
        headers: c.auth === false ? {} : AUTH,
        ...(c.body ? { payload: c.body as object } : {}),
      });
      t.assert.snapshot(normalize({ status: res.statusCode, body: res.json() }));
    });
  }
});
