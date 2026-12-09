/**
 * Contract tests for /api/parcelas (CRUD + campañas), /api/auth (config, register, login, me) and
 * /api/reportes (informe PDF/JSON, vinculación productor-técnico).
 *
 * They freeze the public responses (status + body, plus the rows left in the store by every write)
 * so the extraction of the parcelas + usuarios service cannot change them silently. The snapshots
 * were recorded against the monolith and must not change.
 *
 * Full path under test: the real BFF plugins (`setupAuth` with a real HS256 secret, so 401s and
 * tokens are the production ones) and routes -> real HTTP -> the parcelas service (services/parcelas,
 * booted in-process on a random local port) -> in-memory Prisma delegates patched on the service's
 * own client. The informe routes also reach the agro service (booted in-process on a random local
 * port, in-memory crop catalog and cached forecast) and the mercado service (faked through
 * `fetch`). The BFF client has no model patched: any direct table access from the BFF would hit
 * the real database client and fail loudly. The clock is frozen: no external network, no database.
 *
 * Volatile values are normalized, never snapshotted: JWTs are verified against the test secret
 * (claims asserted) and replaced by `<jwt>`; bcrypt hashes are verified with `bcrypt.compare` and
 * replaced by `<bcrypt>`; PDFs are snapshotted as headers + the text drawn on the pages.
 */
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { after, before, beforeEach, describe, it, mock } from 'node:test';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import bcrypt from 'bcryptjs';
import Fastify, { type FastifyInstance } from 'fastify';
import { setupAuth } from '../plugins/auth.js';
import { authRoutes } from '../routes/auth.js';
import { parcelasRoutes } from '../routes/parcelas.js';
import { reportesRoutes } from '../routes/reportes.js';

// The services are other workspaces: load them at runtime (tsx) so the BFF build does not
// compile files outside its rootDir.
const SERVICES_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '../../../../services');
const loadFrom = <T>(service: 'agro' | 'parcelas', file: string): Promise<T> =>
  import(pathToFileURL(resolve(SERVICES_DIR, service, 'src', file)).href) as Promise<T>;

interface ServiceModules {
  buildApp: (opts: { logger: boolean }) => Promise<FastifyInstance>;
  prisma: unknown;
}

let parcelasService: ServiceModules;

const NOW = new Date('2026-12-09T12:00:00.000Z');
const HOUR_MS = 60 * 60 * 1000;
const MERCADO_URL = 'http://mercado.contract.test';
const KEYCLOAK_URL = 'http://keycloak.contract.test';
const JWT_SECRET = 'contract-test-secret-0123456789abcdef';
const PASSWORD = 'clave-segura-123';

const USER_ID = 'user-1';
const OTHER_USER_ID = 'user-2';
const TECNICO_ID = 'tecnico-1';
const TECNICO2_ID = 'tecnico-2';

type Row = Record<string, unknown>;

interface Store {
  usuario: Row[];
  parcela: Row[];
  asociacionProductor: Row[];
  campaniaCultivo: Row[];
  pronosticoClima: Row[];
  cultivo: Row[];
  reglaRotacion: Row[];
}

const square = (lng: number, lat: number, side = 0.01) => ({
  type: 'Polygon',
  coordinates: [[[lng, lat], [lng + side, lat], [lng + side, lat + side], [lng, lat + side], [lng, lat]]],
});

let passwordHash = '';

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
      { id: USER_ID, email: 'productor@example.com', passwordHash, nombre: 'Ana Productora', rol: 'AGRICULTOR', createdAt: at('2026-06-01T10:00:00Z') },
      { id: OTHER_USER_ID, email: 'otro@example.com', passwordHash, nombre: null, rol: 'AGRICULTOR', createdAt: at('2026-06-02T10:00:00Z') },
      { id: TECNICO_ID, email: 'tecnico@example.com', passwordHash, nombre: 'Tito Técnico', rol: 'TECNICO', createdAt: at('2026-06-03T10:00:00Z') },
      { id: TECNICO2_ID, email: 'tecnico2@example.com', passwordHash, nombre: 'Tamara Técnica', rol: 'TECNICO', createdAt: at('2026-06-04T10:00:00Z') },
    ],
    parcela: [
      { id: 'parcela-1', userId: USER_ID, nombre: 'Lote Norte', hectareas: 42.5, poligono: square(-60.5, -33.2), createdAt: at('2026-07-01T10:00:00Z'), updatedAt: at('2026-07-01T10:00:00Z') },
      { id: 'parcela-2', userId: USER_ID, nombre: 'Lote Sur', hectareas: 18, poligono: square(-60.6, -33.4), createdAt: at('2026-08-01T10:00:00Z'), updatedAt: at('2026-08-01T10:00:00Z') },
      { id: 'parcela-ajena', userId: OTHER_USER_ID, nombre: 'Ajena', hectareas: 10, poligono: square(-61, -34), createdAt: at('2026-07-15T10:00:00Z'), updatedAt: at('2026-07-15T10:00:00Z') },
    ],
    asociacionProductor: [
      { id: 'asoc-1', tecnicoId: TECNICO_ID, productorId: USER_ID, createdAt: at('2026-09-01T10:00:00Z') },
      { id: 'asoc-2', tecnicoId: TECNICO_ID, productorId: OTHER_USER_ID, createdAt: at('2026-10-01T10:00:00Z') },
    ],
    campaniaCultivo: [
      { id: 'cc-1', parcelaId: 'parcela-1', campania: '2023/24', cultivo: 'Maíz', rindeReal: 9.1, observaciones: null, createdAt: at('2023-10-01T00:00:00Z'), updatedAt: at('2023-10-01T00:00:00Z') },
      { id: 'cc-2', parcelaId: 'parcela-1', campania: '2024/25', cultivo: 'Soja', rindeReal: null, observaciones: 'Sequía en enero', createdAt: at('2024-10-01T00:00:00Z'), updatedAt: at('2024-10-01T00:00:00Z') },
      { id: 'cc-3', parcelaId: 'parcela-1', campania: '2025/26', cultivo: 'Soja', rindeReal: 3.4, observaciones: null, createdAt: at('2025-10-01T00:00:00Z'), updatedAt: at('2025-10-01T00:00:00Z') },
      { id: 'cc-ajena', parcelaId: 'parcela-ajena', campania: '2025/26', cultivo: 'Trigo', rindeReal: null, observaciones: null, createdAt: at('2025-10-01T00:00:00Z'), updatedAt: at('2025-10-01T00:00:00Z') },
    ],
    pronosticoClima: [
      {
        id: 'pc-1',
        parcelaId: 'parcela-1',
        fetchedAt: new Date(NOW.getTime() - HOUR_MS),
        datos: [
          { fecha: '2026-12-09', tempMax: 31, tempMin: 18, precipitacion: 0 },
          { fecha: '2026-12-10', tempMax: 33, tempMin: -1, precipitacion: 0.4 },
          { fecha: '2026-12-11', tempMax: 34, tempMin: 20, precipitacion: 12 },
        ],
      },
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
  };
}

// ---------------------------------------------------------------------------
// In-memory Prisma delegates (only the query shapes the BFF code under test uses).
// ---------------------------------------------------------------------------

function matchesWhere(row: Row, where: Record<string, unknown> | undefined): boolean {
  if (!where) return true;
  return Object.entries(where).every(([k, v]) => {
    // Compound unique key, e.g. { tecnicoId_productorId: { tecnicoId, productorId } }.
    if (k.includes('_') && v && typeof v === 'object') return matchesWhere(row, v as Record<string, unknown>);
    return row[k] === v;
  });
}

function compare(a: unknown, b: unknown): number {
  const va = a instanceof Date ? a.getTime() : a;
  const vb = b instanceof Date ? b.getTime() : b;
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

interface QueryArgs {
  where?: Record<string, unknown>;
  orderBy?: unknown;
  select?: Record<string, unknown>;
  include?: Record<string, unknown>;
  data?: Row;
}

let store: Store;
let seq = 0;

/** Relations resolved by `include` / nested `select`: model -> relation -> (row) => related rows. */
const RELATIONS: Record<string, Record<string, { many: boolean; table: keyof Store; link: (row: Row, other: Row) => boolean }>> = {
  parcela: {
    usuario: { many: false, table: 'usuario', link: (r, o) => o.id === r.userId },
    pronostico: { many: false, table: 'pronosticoClima', link: (r, o) => o.parcelaId === r.id },
    campanias: { many: true, table: 'campaniaCultivo', link: (r, o) => o.parcelaId === r.id },
  },
  usuario: {
    parcelas: { many: true, table: 'parcela', link: (r, o) => o.userId === r.id },
  },
  asociacionProductor: {
    tecnico: { many: false, table: 'usuario', link: (r, o) => o.id === r.tecnicoId },
    productor: { many: false, table: 'usuario', link: (r, o) => o.id === r.productorId },
  },
};

/** Applies a Prisma `select` (booleans or nested selects) or `include` (extra relations) to a row. */
function project(model: string, row: Row, select?: Record<string, unknown>, include?: Record<string, unknown>): Row {
  const out: Row = select ? {} : { ...row };
  const entries: Array<[string, unknown]> = [...Object.entries(select ?? {}), ...Object.entries(include ?? {})];
  for (const [key, spec] of entries) {
    const relation = RELATIONS[model]?.[key];
    if (relation) {
      const sub = typeof spec === 'object' && spec ? (spec as QueryArgs) : {};
      const related = applyOrder(
        store[relation.table].filter((o) => relation.link(row, o)),
        sub.orderBy,
      ).map((o) => project(relationModel(relation.table), o, sub.select, sub.include));
      out[key] = relation.many ? related : (related[0] ?? null);
    } else if (spec) {
      out[key] = row[key];
    }
  }
  return out;
}

function relationModel(table: keyof Store): string {
  return table === 'pronosticoClima' ? 'pronosticoClima' : table;
}

function newRow(model: string, data: Row, defaults: Row = {}): Row {
  seq += 1;
  return { id: `${model}-new-${seq}`, createdAt: new Date(), updatedAt: new Date(), ...defaults, ...data };
}

function delegate(model: keyof Store, defaults: Row = {}) {
  const findMany = async (args: QueryArgs = {}) =>
    applyOrder(store[model].filter((r) => matchesWhere(r, args.where)), args.orderBy).map((r) =>
      project(model, r, args.select, args.include),
    );
  const findFirst = async (args: QueryArgs = {}) => (await findMany(args))[0] ?? null;
  return {
    findMany,
    findFirst,
    findUnique: findFirst,
    create: async (args: { data: Row; select?: Record<string, unknown> }) => {
      const row = newRow(model, args.data, defaults);
      store[model].push(row);
      return project(model, row, args.select);
    },
    update: async (args: { where: Row; data: Row }) => {
      const row = store[model].find((r) => matchesWhere(r, args.where));
      if (!row) throw new Error(`${model} not found`);
      return { ...Object.assign(row, args.data, { updatedAt: new Date() }) };
    },
    updateMany: async (args: { where: Row; data: Row }) => {
      const rows = store[model].filter((r) => matchesWhere(r, args.where));
      for (const r of rows) Object.assign(r, args.data, { updatedAt: new Date() });
      return { count: rows.length };
    },
    delete: async (args: { where: Row }) => {
      const row = store[model].find((r) => matchesWhere(r, args.where));
      if (!row) throw new Error(`${model} not found`);
      store[model] = store[model].filter((r) => r !== row);
      return row;
    },
    deleteMany: async (args: { where: Row }) => {
      const rows = store[model].filter((r) => matchesWhere(r, args.where));
      store[model] = store[model].filter((r) => !rows.includes(r));
      // The database cascades parcela deletes to campañas and the cached forecast.
      if (model === 'parcela') {
        const ids = rows.map((r) => r.id);
        store.campaniaCultivo = store.campaniaCultivo.filter((c) => !ids.includes(c.parcelaId));
        store.pronosticoClima = store.pronosticoClima.filter((p) => !ids.includes(p.parcelaId));
      }
      return { count: rows.length };
    },
  };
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

// The parcelas service owns these tables.
const PARCELAS_FAKES: Record<string, () => Record<string, unknown>> = {
  usuario: () => delegate('usuario', { rol: 'AGRICULTOR' }),
  parcela: () => delegate('parcela'),
  asociacionProductor: () => delegate('asociacionProductor'),
  campaniaCultivo: () => delegate('campaniaCultivo'),
};
// The agro service only needs the crop catalog (POST /rotacion/plan) and the cached forecast
// (GET /clima/:parcelaId/cache); any other model it touched would hit the real database client and
// fail loudly.
const AGRO_FAKES: Record<string, () => Record<string, unknown>> = {
  cultivo: cultivoDelegate,
  pronosticoClima: () => ({
    findUnique: async (args: { where: { parcelaId: string } }) =>
      store.pronosticoClima.find((p) => p.parcelaId === args.where.parcelaId) ?? null,
  }),
};

const originals: Array<{ target: Record<string, unknown>; orig: Record<string, unknown> }> = [];

function installFakePrisma(parcelasClient: unknown, agroClient: unknown): void {
  const clients: Array<[unknown, Record<string, () => Record<string, unknown>>]> = [
    [parcelasClient, PARCELAS_FAKES],
    [agroClient, AGRO_FAKES],
  ];
  for (const [client, fakes] of clients) {
    for (const [model, make] of Object.entries(fakes)) {
      const target = (client as Record<string, Record<string, unknown>>)[model];
      const fake = make();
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
// Fake network: the mercado service and the Keycloak JWKS. BFF -> agro and BFF -> parcelas calls
// go through to the real local services. Anything else fails loudly.
// ---------------------------------------------------------------------------

const originalFetch = globalThis.fetch;
const flags = { agroDown: false, mercadoDown: false };

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

function installFakeFetch(): void {
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input instanceof Request ? input.url : input));
    if (url.origin === process.env.PARCELAS_SERVICE_URL) return originalFetch(input, init);
    if (url.origin === process.env.AGRO_SERVICE_URL) {
      if (flags.agroDown) throw new TypeError('fetch failed');
      return originalFetch(input, init);
    }
    if (url.origin === MERCADO_URL) {
      if (flags.mercadoDown) throw new TypeError('fetch failed');
      if (url.pathname === '/precios/recientes') {
        const catalogo: Record<string, { valor: number; posicion: string }> = {
          'Soja 1ra': { valor: 301.5, posicion: 'DISPONIBLE' },
          'Trigo pan': { valor: 215, posicion: 'JUL25' },
        };
        const precios = url.searchParams
          .getAll('cultivo')
          .filter((c) => catalogo[c])
          .map((c) => ({
            cultivo: c,
            posicion: catalogo[c].posicion,
            valor: catalogo[c].valor,
            fuente: 'Bolsa de Cereales',
            fecha: '2026-12-08T00:00:00.000Z',
          }));
        return json({ precios });
      }
      if (url.pathname === '/parametros-economicos/ultimo') {
        const cultivo = url.searchParams.get('cultivo');
        return json({ parametro: cultivo === 'Soja 1ra' ? { retencionPct: 24, costoPorHa: 410 } : null });
      }
    }
    throw new Error(`Unexpected network call in contract test: ${url.href}`);
  }) as typeof fetch;
}

// ---------------------------------------------------------------------------
// Apps under test. Auth is the real plugin; Keycloak variants differ only in env, which the
// production code reads at build time (setupAuth) and at request time (auth routes).
// ---------------------------------------------------------------------------

type Variant = 'local' | 'keycloak' | 'keycloak-local';

const VARIANT_ENV: Record<Variant, Record<string, string>> = {
  local: {},
  keycloak: { KEYCLOAK_URL, KEYCLOAK_REALM: 'dacs' },
  'keycloak-local': { KEYCLOAK_URL, KEYCLOAK_REALM: 'dacs', AUTH_ALLOW_LOCAL_JWT: 'true' },
};
const ENV_KEYS = ['JWT_SECRET', 'KEYCLOAK_URL', 'KEYCLOAK_REALM', 'AUTH_ALLOW_LOCAL_JWT', 'KEYCLOAK_CLIENT_ID', 'KEYCLOAK_INTERNAL_URL'];
const originalEnv: Record<string, string | undefined> = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
const originalAgroUrl = process.env.AGRO_SERVICE_URL;
const originalParcelasUrl = process.env.PARCELAS_SERVICE_URL;
const originalMercadoUrl = process.env.MERCADO_SERVICE_URL;

function setVariantEnv(variant: Variant): void {
  for (const k of ENV_KEYS) delete process.env[k];
  process.env.JWT_SECRET = JWT_SECRET;
  Object.assign(process.env, VARIANT_ENV[variant]);
}

async function buildApp(variant: Variant): Promise<FastifyInstance> {
  setVariantEnv(variant);
  const app = Fastify({ logger: false });
  await setupAuth(app);
  await app.register(authRoutes, { prefix: '/api/auth' });
  await app.register(parcelasRoutes, { prefix: '/api/parcelas' });
  await app.register(reportesRoutes, { prefix: '/api' });
  await app.ready();
  return app;
}

/** HS256 token signed by hand, to forge bad-signature and expired tokens. */
function hs256(payload: Record<string, unknown>, secret: string): string {
  const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const data = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64(payload)}`;
  return `${data}.${createHmac('sha256', secret).update(data).digest('base64url')}`;
}

// ---------------------------------------------------------------------------
// Cases
// ---------------------------------------------------------------------------

type TokenName = 'productor' | 'otro' | 'tecnico' | 'tecnico2' | 'fantasma' | 'expirado' | 'firma-ajena' | 'basura';
type Method = 'GET' | 'POST' | 'PUT' | 'DELETE';

interface Ctx {
  app: FastifyInstance;
  status: number;
  body: unknown;
  raw: Buffer;
  headers: Record<string, unknown>;
}

interface Case {
  name: string;
  method: Method;
  url: string;
  body?: unknown;
  /** Default 'productor'. `null` sends no Authorization header. */
  token?: TokenName | null;
  variant?: Variant;
  /** Tables whose rows are snapshotted after the request (every write case, to pin persistence). */
  tables?: Array<'usuario' | 'parcela' | 'campaniaCultivo' | 'asociacionProductor'>;
  flags?: Partial<typeof flags>;
  /** Asserts volatile values; whatever it returns is snapshotted and may rewrite `body`. */
  check?: (ctx: Ctx) => Promise<Record<string, unknown> | void> | Record<string, unknown> | void;
}

const poly = {
  ok: square(-60.5, -33.2),
  point: { type: 'Point', coordinates: [-60.5, -33.2] },
  abierto: { type: 'Polygon', coordinates: [[[-60.5, -33.2], [-60.49, -33.2], [-60.49, -33.19], [-60.5, -33.19]]] },
  corto: { type: 'Polygon', coordinates: [[[-60.5, -33.2], [-60.49, -33.2], [-60.5, -33.2]]] },
  corbata: { type: 'Polygon', coordinates: [[[-60.5, -33.2], [-60.49, -33.19], [-60.49, -33.2], [-60.5, -33.19], [-60.5, -33.2]]] },
  repetido: { type: 'Polygon', coordinates: [[[-60.5, -33.2], [-60.5, -33.2], [-60.5, -33.2], [-60.5, -33.2]]] },
  gigante: square(-62, -35, 1),
};

const loginOk = (email: string): Case['check'] => async ({ app, body }) => {
  const { token, user } = body as { token: string; user: Row };
  const claims = app.jwt.verify<{ id: string; email: string; rol: string; iat: number; exp: number }>(token);
  assert.equal(claims.id, user.id);
  assert.equal(claims.email, email);
  assert.equal(claims.rol, user.rol);
  (body as { token: string }).token = '<jwt>';
  return { claims: { id: claims.id, email: claims.email, rol: claims.rol, ttlSeconds: claims.exp - claims.iat } };
};

const cases: Case[] = [
  // ---- /api/parcelas: crear ----
  { name: 'POST /api/parcelas', method: 'POST', url: '/api/parcelas', body: { nombre: 'Lote Nuevo', poligono: poly.ok, hectareas: 1 }, tables: ['parcela'] },
  { name: 'POST /api/parcelas (hectareas from client ignored)', method: 'POST', url: '/api/parcelas', body: { nombre: 'Otro', poligono: poly.ok, hectareas: 99999 }, tables: ['parcela'] },
  { name: 'POST /api/parcelas without token', method: 'POST', url: '/api/parcelas', body: { nombre: 'X', poligono: poly.ok, hectareas: 1 }, token: null, tables: ['parcela'] },
  { name: 'POST /api/parcelas (missing nombre: schema)', method: 'POST', url: '/api/parcelas', body: { poligono: poly.ok, hectareas: 1 }, tables: ['parcela'] },
  { name: 'POST /api/parcelas (empty nombre: schema)', method: 'POST', url: '/api/parcelas', body: { nombre: '', poligono: poly.ok, hectareas: 1 }, tables: ['parcela'] },
  { name: 'POST /api/parcelas (missing hectareas: schema)', method: 'POST', url: '/api/parcelas', body: { nombre: 'X', poligono: poly.ok }, tables: ['parcela'] },
  { name: 'POST /api/parcelas (negative hectareas: schema)', method: 'POST', url: '/api/parcelas', body: { nombre: 'X', poligono: poly.ok, hectareas: -1 }, tables: ['parcela'] },
  { name: 'POST /api/parcelas (not a Polygon)', method: 'POST', url: '/api/parcelas', body: { nombre: 'X', poligono: poly.point, hectareas: 1 }, tables: ['parcela'] },
  { name: 'POST /api/parcelas (unclosed ring)', method: 'POST', url: '/api/parcelas', body: { nombre: 'X', poligono: poly.abierto, hectareas: 1 }, tables: ['parcela'] },
  { name: 'POST /api/parcelas (ring too short)', method: 'POST', url: '/api/parcelas', body: { nombre: 'X', poligono: poly.corto, hectareas: 1 }, tables: ['parcela'] },
  { name: 'POST /api/parcelas (self-intersecting)', method: 'POST', url: '/api/parcelas', body: { nombre: 'X', poligono: poly.corbata, hectareas: 1 }, tables: ['parcela'] },
  { name: 'POST /api/parcelas (repeated points)', method: 'POST', url: '/api/parcelas', body: { nombre: 'X', poligono: poly.repetido, hectareas: 1 }, tables: ['parcela'] },
  { name: 'POST /api/parcelas (over max area)', method: 'POST', url: '/api/parcelas', body: { nombre: 'X', poligono: poly.gigante, hectareas: 1 }, tables: ['parcela'] },

  // ---- /api/parcelas: listar y detalle ----
  { name: 'GET /api/parcelas', method: 'GET', url: '/api/parcelas' },
  { name: 'GET /api/parcelas (other user)', method: 'GET', url: '/api/parcelas', token: 'otro' },
  { name: 'GET /api/parcelas (tecnico lists only its own)', method: 'GET', url: '/api/parcelas', token: 'tecnico' },
  { name: 'GET /api/parcelas without token', method: 'GET', url: '/api/parcelas', token: null },
  { name: 'GET /api/parcelas/:id', method: 'GET', url: '/api/parcelas/parcela-1' },
  { name: 'GET /api/parcelas/:id (associated tecnico)', method: 'GET', url: '/api/parcelas/parcela-1', token: 'tecnico' },
  { name: 'GET /api/parcelas/:id (not associated tecnico)', method: 'GET', url: '/api/parcelas/parcela-1', token: 'tecnico2' },
  { name: 'GET /api/parcelas/:id (other owner)', method: 'GET', url: '/api/parcelas/parcela-ajena' },
  { name: 'GET /api/parcelas/:id (unknown)', method: 'GET', url: '/api/parcelas/no-existe' },
  { name: 'GET /api/parcelas/:id without token', method: 'GET', url: '/api/parcelas/parcela-1', token: null },

  // ---- /api/parcelas: renombrar ----
  { name: 'PUT /api/parcelas/:id', method: 'PUT', url: '/api/parcelas/parcela-1', body: { nombre: '  Lote Renombrado  ' }, tables: ['parcela'] },
  { name: 'PUT /api/parcelas/:id (blank nombre)', method: 'PUT', url: '/api/parcelas/parcela-1', body: { nombre: '   ' }, tables: ['parcela'] },
  { name: 'PUT /api/parcelas/:id (empty nombre: schema)', method: 'PUT', url: '/api/parcelas/parcela-1', body: { nombre: '' }, tables: ['parcela'] },
  { name: 'PUT /api/parcelas/:id (nombre too long: schema)', method: 'PUT', url: '/api/parcelas/parcela-1', body: { nombre: 'x'.repeat(121) }, tables: ['parcela'] },
  { name: 'PUT /api/parcelas/:id (missing nombre: schema)', method: 'PUT', url: '/api/parcelas/parcela-1', body: {}, tables: ['parcela'] },
  { name: 'PUT /api/parcelas/:id (other owner)', method: 'PUT', url: '/api/parcelas/parcela-ajena', body: { nombre: 'Robada' }, tables: ['parcela'] },
  { name: 'PUT /api/parcelas/:id (associated tecnico is not owner)', method: 'PUT', url: '/api/parcelas/parcela-1', body: { nombre: 'Tecnico' }, token: 'tecnico', tables: ['parcela'] },
  { name: 'PUT /api/parcelas/:id (unknown)', method: 'PUT', url: '/api/parcelas/no-existe', body: { nombre: 'X' }, tables: ['parcela'] },
  { name: 'PUT /api/parcelas/:id without token', method: 'PUT', url: '/api/parcelas/parcela-1', body: { nombre: 'X' }, token: null, tables: ['parcela'] },

  // ---- /api/parcelas: eliminar ----
  { name: 'DELETE /api/parcelas/:id (cascades campañas)', method: 'DELETE', url: '/api/parcelas/parcela-1', tables: ['parcela', 'campaniaCultivo'] },
  { name: 'DELETE /api/parcelas/:id (other owner)', method: 'DELETE', url: '/api/parcelas/parcela-ajena', tables: ['parcela', 'campaniaCultivo'] },
  { name: 'DELETE /api/parcelas/:id (associated tecnico is not owner)', method: 'DELETE', url: '/api/parcelas/parcela-1', token: 'tecnico', tables: ['parcela', 'campaniaCultivo'] },
  { name: 'DELETE /api/parcelas/:id (unknown)', method: 'DELETE', url: '/api/parcelas/no-existe', tables: ['parcela'] },
  { name: 'DELETE /api/parcelas/:id without token', method: 'DELETE', url: '/api/parcelas/parcela-1', token: null, tables: ['parcela'] },

  // ---- /api/parcelas/:id/campanias ----
  { name: 'GET /api/parcelas/:id/campanias', method: 'GET', url: '/api/parcelas/parcela-1/campanias' },
  { name: 'GET /api/parcelas/:id/campanias (no history)', method: 'GET', url: '/api/parcelas/parcela-2/campanias' },
  { name: 'GET /api/parcelas/:id/campanias (associated tecnico)', method: 'GET', url: '/api/parcelas/parcela-1/campanias', token: 'tecnico' },
  { name: 'GET /api/parcelas/:id/campanias (not associated tecnico)', method: 'GET', url: '/api/parcelas/parcela-1/campanias', token: 'tecnico2' },
  { name: 'GET /api/parcelas/:id/campanias (other owner)', method: 'GET', url: '/api/parcelas/parcela-ajena/campanias' },
  { name: 'GET /api/parcelas/:id/campanias without token', method: 'GET', url: '/api/parcelas/parcela-1/campanias', token: null },
  { name: 'POST /api/parcelas/:id/campanias', method: 'POST', url: '/api/parcelas/parcela-2/campanias', body: { cultivo: '  Trigo ', campania: ' 2026/27 ', rindeReal: 3.8, observaciones: '  Buena napa ' }, tables: ['campaniaCultivo'] },
  { name: 'POST /api/parcelas/:id/campanias (optional fields omitted)', method: 'POST', url: '/api/parcelas/parcela-2/campanias', body: { cultivo: 'Girasol', campania: '2026' }, tables: ['campaniaCultivo'] },
  { name: 'POST /api/parcelas/:id/campanias (blank observaciones becomes null)', method: 'POST', url: '/api/parcelas/parcela-2/campanias', body: { cultivo: 'Soja', campania: '2026/27', observaciones: '   ' }, tables: ['campaniaCultivo'] },
  { name: 'POST /api/parcelas/:id/campanias (missing cultivo: schema)', method: 'POST', url: '/api/parcelas/parcela-2/campanias', body: { campania: '2026/27' }, tables: ['campaniaCultivo'] },
  { name: 'POST /api/parcelas/:id/campanias (campania too short: schema)', method: 'POST', url: '/api/parcelas/parcela-2/campanias', body: { cultivo: 'Soja', campania: '26' }, tables: ['campaniaCultivo'] },
  { name: 'POST /api/parcelas/:id/campanias (other owner)', method: 'POST', url: '/api/parcelas/parcela-ajena/campanias', body: { cultivo: 'Soja', campania: '2026/27' }, tables: ['campaniaCultivo'] },
  { name: 'POST /api/parcelas/:id/campanias (associated tecnico is not owner)', method: 'POST', url: '/api/parcelas/parcela-1/campanias', body: { cultivo: 'Soja', campania: '2026/27' }, token: 'tecnico', tables: ['campaniaCultivo'] },
  { name: 'POST /api/parcelas/:id/campanias without token', method: 'POST', url: '/api/parcelas/parcela-2/campanias', body: { cultivo: 'Soja', campania: '2026/27' }, token: null, tables: ['campaniaCultivo'] },
  { name: 'PUT /api/parcelas/:id/campanias/:campaniaId', method: 'PUT', url: '/api/parcelas/parcela-1/campanias/cc-2', body: { cultivo: ' Maíz ', campania: ' 2024/25 ', rindeReal: 0, observaciones: '  Corregido ' }, tables: ['campaniaCultivo'] },
  { name: 'PUT /api/parcelas/:id/campanias/:campaniaId (partial, observaciones cleared)', method: 'PUT', url: '/api/parcelas/parcela-1/campanias/cc-2', body: { observaciones: '  ' }, tables: ['campaniaCultivo'] },
  { name: 'PUT /api/parcelas/:id/campanias/:campaniaId (empty body keeps the row)', method: 'PUT', url: '/api/parcelas/parcela-1/campanias/cc-3', body: {}, tables: ['campaniaCultivo'] },
  { name: 'PUT /api/parcelas/:id/campanias/:campaniaId (campaña of another parcela)', method: 'PUT', url: '/api/parcelas/parcela-1/campanias/cc-ajena', body: { cultivo: 'Soja' }, tables: ['campaniaCultivo'] },
  { name: 'PUT /api/parcelas/:id/campanias/:campaniaId (unknown campaña)', method: 'PUT', url: '/api/parcelas/parcela-1/campanias/no-existe', body: { cultivo: 'Soja' }, tables: ['campaniaCultivo'] },
  { name: 'PUT /api/parcelas/:id/campanias/:campaniaId (other owner)', method: 'PUT', url: '/api/parcelas/parcela-ajena/campanias/cc-ajena', body: { cultivo: 'Soja' }, tables: ['campaniaCultivo'] },
  { name: 'PUT /api/parcelas/:id/campanias/:campaniaId (associated tecnico is not owner)', method: 'PUT', url: '/api/parcelas/parcela-1/campanias/cc-2', body: { cultivo: 'Soja' }, token: 'tecnico', tables: ['campaniaCultivo'] },
  { name: 'PUT /api/parcelas/:id/campanias/:campaniaId without token', method: 'PUT', url: '/api/parcelas/parcela-1/campanias/cc-2', body: { cultivo: 'Soja' }, token: null, tables: ['campaniaCultivo'] },
  { name: 'DELETE /api/parcelas/:id/campanias/:campaniaId', method: 'DELETE', url: '/api/parcelas/parcela-1/campanias/cc-1', tables: ['campaniaCultivo'] },
  { name: 'DELETE /api/parcelas/:id/campanias/:campaniaId (campaña of another parcela)', method: 'DELETE', url: '/api/parcelas/parcela-1/campanias/cc-ajena', tables: ['campaniaCultivo'] },
  { name: 'DELETE /api/parcelas/:id/campanias/:campaniaId (other owner)', method: 'DELETE', url: '/api/parcelas/parcela-ajena/campanias/cc-ajena', tables: ['campaniaCultivo'] },
  { name: 'DELETE /api/parcelas/:id/campanias/:campaniaId (associated tecnico is not owner)', method: 'DELETE', url: '/api/parcelas/parcela-1/campanias/cc-1', token: 'tecnico', tables: ['campaniaCultivo'] },
  { name: 'DELETE /api/parcelas/:id/campanias/:campaniaId without token', method: 'DELETE', url: '/api/parcelas/parcela-1/campanias/cc-1', token: null, tables: ['campaniaCultivo'] },

  // ---- /api/auth ----
  { name: 'GET /api/auth/config (local)', method: 'GET', url: '/api/auth/config', token: null },
  {
    name: 'POST /api/auth/register',
    method: 'POST',
    url: '/api/auth/register',
    token: null,
    body: { email: 'nuevo@example.com', password: PASSWORD },
    tables: ['usuario'],
  },
  {
    name: 'POST /api/auth/register (email normalized, COOPERATIVA, nombre trimmed)',
    method: 'POST',
    url: '/api/auth/register',
    token: null,
    body: { email: '  Nueva.Coop@Example.COM ', password: PASSWORD, nombre: '  Coop Norte ', rol: 'COOPERATIVA' },
    tables: ['usuario'],
  },
  {
    name: 'POST /api/auth/register (rol TECNICO is rejected by the schema)',
    method: 'POST',
    url: '/api/auth/register',
    token: null,
    body: { email: 'intruso@example.com', password: PASSWORD, rol: 'TECNICO' },
    tables: ['usuario'],
  },
  {
    name: 'POST /api/auth/register (duplicate email)',
    method: 'POST',
    url: '/api/auth/register',
    token: null,
    body: { email: 'productor@example.com', password: PASSWORD },
    tables: ['usuario'],
  },
  {
    name: 'POST /api/auth/register (duplicate email, different case)',
    method: 'POST',
    url: '/api/auth/register',
    token: null,
    body: { email: 'PRODUCTOR@Example.com', password: PASSWORD },
    tables: ['usuario'],
  },
  { name: 'POST /api/auth/register (short password)', method: 'POST', url: '/api/auth/register', token: null, body: { email: 'a@example.com', password: '1234567' }, tables: ['usuario'] },
  { name: 'POST /api/auth/register (invalid email)', method: 'POST', url: '/api/auth/register', token: null, body: { email: 'no-es-email', password: PASSWORD }, tables: ['usuario'] },
  { name: 'POST /api/auth/register (missing password)', method: 'POST', url: '/api/auth/register', token: null, body: { email: 'a@example.com' }, tables: ['usuario'] },
  { name: 'POST /api/auth/login', method: 'POST', url: '/api/auth/login', token: null, body: { email: 'productor@example.com', password: PASSWORD }, check: loginOk('productor@example.com') },
  { name: 'POST /api/auth/login (tecnico, email normalized)', method: 'POST', url: '/api/auth/login', token: null, body: { email: 'TECNICO@Example.com', password: PASSWORD }, check: loginOk('tecnico@example.com') },
  { name: 'POST /api/auth/login (padded email)', method: 'POST', url: '/api/auth/login', token: null, body: { email: ' tecnico@example.com ', password: PASSWORD } },
  { name: 'POST /api/auth/login (wrong password)', method: 'POST', url: '/api/auth/login', token: null, body: { email: 'productor@example.com', password: 'otra-clave-123' } },
  { name: 'POST /api/auth/login (unknown user)', method: 'POST', url: '/api/auth/login', token: null, body: { email: 'nadie@example.com', password: PASSWORD } },
  { name: 'POST /api/auth/login (invalid email: schema)', method: 'POST', url: '/api/auth/login', token: null, body: { email: 'no-es-email', password: PASSWORD } },
  { name: 'POST /api/auth/login (missing password: schema)', method: 'POST', url: '/api/auth/login', token: null, body: { email: 'productor@example.com' } },
  { name: 'GET /api/auth/me', method: 'GET', url: '/api/auth/me' },
  { name: 'GET /api/auth/me (tecnico)', method: 'GET', url: '/api/auth/me', token: 'tecnico' },
  { name: 'GET /api/auth/me (valid token of a deleted user)', method: 'GET', url: '/api/auth/me', token: 'fantasma' },
  { name: 'GET /api/auth/me without token', method: 'GET', url: '/api/auth/me', token: null },
  { name: 'GET /api/auth/me (expired token)', method: 'GET', url: '/api/auth/me', token: 'expirado' },
  { name: 'GET /api/auth/me (token signed with another secret)', method: 'GET', url: '/api/auth/me', token: 'firma-ajena' },
  { name: 'GET /api/auth/me (malformed token)', method: 'GET', url: '/api/auth/me', token: 'basura' },

  // ---- /api/auth with Keycloak active ----
  { name: 'GET /api/auth/config (keycloak)', method: 'GET', url: '/api/auth/config', token: null, variant: 'keycloak' },
  { name: 'POST /api/auth/register (keycloak: disabled)', method: 'POST', url: '/api/auth/register', token: null, variant: 'keycloak', body: { email: 'nuevo@example.com', password: PASSWORD }, tables: ['usuario'] },
  { name: 'POST /api/auth/login (keycloak: disabled)', method: 'POST', url: '/api/auth/login', token: null, variant: 'keycloak', body: { email: 'productor@example.com', password: PASSWORD } },
  { name: 'GET /api/auth/me (keycloak: local token rejected)', method: 'GET', url: '/api/auth/me', variant: 'keycloak' },
  { name: 'GET /api/auth/me (keycloak: without token)', method: 'GET', url: '/api/auth/me', token: null, variant: 'keycloak' },
  { name: 'GET /api/parcelas (keycloak: local token rejected)', method: 'GET', url: '/api/parcelas', variant: 'keycloak' },
  { name: 'GET /api/auth/config (keycloak + local JWT window)', method: 'GET', url: '/api/auth/config', token: null, variant: 'keycloak-local' },
  { name: 'POST /api/auth/register (keycloak + local JWT window)', method: 'POST', url: '/api/auth/register', token: null, variant: 'keycloak-local', body: { email: 'nuevo@example.com', password: PASSWORD }, tables: ['usuario'] },
  { name: 'POST /api/auth/login (keycloak + local JWT window)', method: 'POST', url: '/api/auth/login', token: null, variant: 'keycloak-local', body: { email: 'productor@example.com', password: PASSWORD }, check: loginOk('productor@example.com') },
  { name: 'GET /api/auth/me (keycloak + local JWT window: local token accepted)', method: 'GET', url: '/api/auth/me', variant: 'keycloak-local' },

  // ---- /api/reportes: informe PDF ----
  { name: 'GET /api/parcelas/:id/informe-pdf', method: 'GET', url: '/api/parcelas/parcela-1/informe-pdf' },
  { name: 'GET /api/parcelas/:id/informe-pdf (no history, no cached forecast)', method: 'GET', url: '/api/parcelas/parcela-2/informe-pdf' },
  { name: 'GET /api/parcelas/:id/informe-pdf (associated tecnico)', method: 'GET', url: '/api/parcelas/parcela-1/informe-pdf', token: 'tecnico' },
  { name: 'GET /api/parcelas/:id/informe-pdf (not associated tecnico)', method: 'GET', url: '/api/parcelas/parcela-1/informe-pdf', token: 'tecnico2' },
  { name: 'GET /api/parcelas/:id/informe-pdf (other owner)', method: 'GET', url: '/api/parcelas/parcela-ajena/informe-pdf' },
  { name: 'GET /api/parcelas/:id/informe-pdf (unknown)', method: 'GET', url: '/api/parcelas/no-existe/informe-pdf' },
  { name: 'GET /api/parcelas/:id/informe-pdf without token', method: 'GET', url: '/api/parcelas/parcela-1/informe-pdf', token: null },
  { name: 'GET /api/parcelas/:id/informe-pdf (agro service down)', method: 'GET', url: '/api/parcelas/parcela-1/informe-pdf', flags: { agroDown: true } },
  { name: 'GET /api/parcelas/:id/informe-pdf (mercado service down)', method: 'GET', url: '/api/parcelas/parcela-1/informe-pdf', flags: { mercadoDown: true } },

  // ---- /api/reportes: informe JSON ----
  { name: 'GET /api/parcelas/:id/informe', method: 'GET', url: '/api/parcelas/parcela-1/informe' },
  { name: 'GET /api/parcelas/:id/informe (no history, no cached forecast)', method: 'GET', url: '/api/parcelas/parcela-2/informe' },
  { name: 'GET /api/parcelas/:id/informe (associated tecnico)', method: 'GET', url: '/api/parcelas/parcela-1/informe', token: 'tecnico' },
  { name: 'GET /api/parcelas/:id/informe (not associated tecnico)', method: 'GET', url: '/api/parcelas/parcela-1/informe', token: 'tecnico2' },
  { name: 'GET /api/parcelas/:id/informe (other owner)', method: 'GET', url: '/api/parcelas/parcela-ajena/informe' },
  { name: 'GET /api/parcelas/:id/informe (unknown)', method: 'GET', url: '/api/parcelas/no-existe/informe' },
  { name: 'GET /api/parcelas/:id/informe without token', method: 'GET', url: '/api/parcelas/parcela-1/informe', token: null },
  { name: 'GET /api/parcelas/:id/informe (agro service down)', method: 'GET', url: '/api/parcelas/parcela-1/informe', flags: { agroDown: true } },
  { name: 'GET /api/parcelas/:id/informe (mercado service down)', method: 'GET', url: '/api/parcelas/parcela-1/informe', flags: { mercadoDown: true } },

  // ---- /api/reportes: vinculación productor-técnico ----
  { name: 'POST /api/productor/tecnicos', method: 'POST', url: '/api/productor/tecnicos', body: { email: 'tecnico2@example.com' }, tables: ['asociacionProductor'] },
  { name: 'POST /api/productor/tecnicos (email normalized)', method: 'POST', url: '/api/productor/tecnicos', body: { email: '  TECNICO2@Example.com ' }, tables: ['asociacionProductor'] },
  { name: 'POST /api/productor/tecnicos (already linked)', method: 'POST', url: '/api/productor/tecnicos', body: { email: 'tecnico@example.com' }, tables: ['asociacionProductor'] },
  { name: 'POST /api/productor/tecnicos (unknown email)', method: 'POST', url: '/api/productor/tecnicos', body: { email: 'nadie@example.com' }, tables: ['asociacionProductor'] },
  { name: 'POST /api/productor/tecnicos (email of a non-tecnico)', method: 'POST', url: '/api/productor/tecnicos', body: { email: 'otro@example.com' }, tables: ['asociacionProductor'] },
  { name: 'POST /api/productor/tecnicos (tecnico links itself)', method: 'POST', url: '/api/productor/tecnicos', body: { email: 'tecnico@example.com' }, token: 'tecnico', tables: ['asociacionProductor'] },
  { name: 'POST /api/productor/tecnicos (invalid email: schema)', method: 'POST', url: '/api/productor/tecnicos', body: { email: 'no-es-email' }, tables: ['asociacionProductor'] },
  { name: 'POST /api/productor/tecnicos (missing email: schema)', method: 'POST', url: '/api/productor/tecnicos', body: {}, tables: ['asociacionProductor'] },
  { name: 'POST /api/productor/tecnicos without token', method: 'POST', url: '/api/productor/tecnicos', body: { email: 'tecnico2@example.com' }, token: null, tables: ['asociacionProductor'] },
  { name: 'GET /api/productor/tecnicos', method: 'GET', url: '/api/productor/tecnicos' },
  { name: 'GET /api/productor/tecnicos (no tecnicos)', method: 'GET', url: '/api/productor/tecnicos', token: 'tecnico2' },
  { name: 'GET /api/productor/tecnicos without token', method: 'GET', url: '/api/productor/tecnicos', token: null },
  { name: 'DELETE /api/productor/tecnicos/:tecnicoId', method: 'DELETE', url: '/api/productor/tecnicos/tecnico-1', tables: ['asociacionProductor'] },
  { name: 'DELETE /api/productor/tecnicos/:tecnicoId (not linked)', method: 'DELETE', url: '/api/productor/tecnicos/tecnico-2', tables: ['asociacionProductor'] },
  { name: 'DELETE /api/productor/tecnicos/:tecnicoId without token', method: 'DELETE', url: '/api/productor/tecnicos/tecnico-1', token: null, tables: ['asociacionProductor'] },
  { name: 'GET /api/tecnico/productores', method: 'GET', url: '/api/tecnico/productores', token: 'tecnico' },
  { name: 'GET /api/tecnico/productores (tecnico without productores)', method: 'GET', url: '/api/tecnico/productores', token: 'tecnico2' },
  { name: 'GET /api/tecnico/productores (not a tecnico)', method: 'GET', url: '/api/tecnico/productores' },
  { name: 'GET /api/tecnico/productores without token', method: 'GET', url: '/api/tecnico/productores', token: null },
  { name: 'DELETE /api/tecnico/productores/:productorId', method: 'DELETE', url: '/api/tecnico/productores/user-1', token: 'tecnico', tables: ['asociacionProductor'] },
  { name: 'DELETE /api/tecnico/productores/:productorId (not linked)', method: 'DELETE', url: '/api/tecnico/productores/user-1', token: 'tecnico2', tables: ['asociacionProductor'] },
  { name: 'DELETE /api/tecnico/productores/:productorId (not a tecnico)', method: 'DELETE', url: '/api/tecnico/productores/user-1', tables: ['asociacionProductor'] },
  { name: 'DELETE /api/tecnico/productores/:productorId without token', method: 'DELETE', url: '/api/tecnico/productores/user-1', token: null, tables: ['asociacionProductor'] },
];

/** Every bcrypt hash in a snapshot is volatile (random salt): assert it and replace it. */
async function normalizeUsuarios(rows: Row[]): Promise<Row[]> {
  const out: Row[] = [];
  for (const row of rows) {
    const copy = { ...row };
    if (typeof copy.passwordHash === 'string') {
      assert.match(copy.passwordHash, /^\$2[aby]\$/);
      assert.equal(await bcrypt.compare(PASSWORD, copy.passwordHash), true);
      copy.passwordHash = '<bcrypt>';
    }
    out.push(copy);
  }
  return out;
}

/** Visible text drawn on the PDF pages (the builder writes uncompressed `(text) Tj` operators). */
function pdfTexts(raw: Buffer): string[] {
  return [...raw.toString('latin1').matchAll(/\(((?:\\.|[^\\)])*)\) Tj/g)].map((m) => m[1]);
}

describe('Contract: parcelas, auth and reportes routes', () => {
  const apps = {} as Record<Variant, FastifyInstance>;
  let serviceApp: FastifyInstance;
  let parcelasApp: FastifyInstance;
  let service: ServiceModules;
  let tokens: Record<TokenName, string>;

  before(async () => {
    const [app, db, parcelasApi, parcelasDb] = await Promise.all([
      loadFrom<Pick<ServiceModules, 'buildApp'>>('agro', 'app.ts'),
      loadFrom<Pick<ServiceModules, 'prisma'>>('agro', 'db.ts'),
      loadFrom<Pick<ServiceModules, 'buildApp'>>('parcelas', 'app.ts'),
      loadFrom<Pick<ServiceModules, 'prisma'>>('parcelas', 'db.ts'),
    ]);
    service = { buildApp: app.buildApp, prisma: db.prisma };
    parcelasService = { buildApp: parcelasApi.buildApp, prisma: parcelasDb.prisma };
    passwordHash = await bcrypt.hash(PASSWORD, 4);
    mock.timers.enable({ apis: ['Date'], now: NOW });
    process.env.MERCADO_SERVICE_URL = MERCADO_URL;
    installFakePrisma(parcelasService.prisma, service.prisma);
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
    for (const variant of Object.keys(VARIANT_ENV) as Variant[]) apps[variant] = await buildApp(variant);

    const sign = (id: string, email: string, rol: string) => apps.local.jwt.sign({ id, email, rol });
    const nowSec = Math.floor(NOW.getTime() / 1000);
    tokens = {
      productor: sign(USER_ID, 'productor@example.com', 'AGRICULTOR'),
      otro: sign(OTHER_USER_ID, 'otro@example.com', 'AGRICULTOR'),
      tecnico: sign(TECNICO_ID, 'tecnico@example.com', 'TECNICO'),
      tecnico2: sign(TECNICO2_ID, 'tecnico2@example.com', 'TECNICO'),
      fantasma: sign('user-borrado', 'fantasma@example.com', 'AGRICULTOR'),
      expirado: hs256({ id: USER_ID, email: 'productor@example.com', rol: 'AGRICULTOR', iat: nowSec - 7200, exp: nowSec - 3600 }, JWT_SECRET),
      'firma-ajena': hs256({ id: USER_ID, email: 'productor@example.com', rol: 'AGRICULTOR', iat: nowSec, exp: nowSec + 3600 }, 'otro-secreto-que-no-es-el-del-bff'),
      basura: 'esto-no-es-un-jwt',
    };
  });

  after(async () => {
    for (const app of Object.values(apps)) await app.close();
    await serviceApp.close();
    await parcelasApp.close();
    restorePrisma();
    globalThis.fetch = originalFetch;
    for (const [k, v] of Object.entries(originalEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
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
    flags.agroDown = false;
    flags.mercadoDown = false;
  });

  for (const c of cases) {
    it(c.name, async (t) => {
      const variant = c.variant ?? 'local';
      const token = c.token === undefined ? 'productor' : c.token;
      Object.assign(flags, c.flags);
      // Auth routes read the Keycloak env at request time, so it must match the app's variant.
      setVariantEnv(variant);
      const app = apps[variant];
      const res = await app.inject({
        method: c.method,
        url: c.url,
        headers: token ? { authorization: `Bearer ${tokens[token]}` } : {},
        ...(c.body !== undefined ? { payload: c.body as object } : {}),
      });

      const isPdf = String(res.headers['content-type']).startsWith('application/pdf');
      const snapshot: Record<string, unknown> = { status: res.statusCode };
      if (isPdf) {
        const raw = res.rawPayload;
        snapshot.headers = {
          'content-type': res.headers['content-type'],
          'content-disposition': res.headers['content-disposition'],
        };
        snapshot.startsWithPdfMagic = raw.subarray(0, 5).toString('latin1') === '%PDF-';
        snapshot.contentLengthMatchesBody = Number(res.headers['content-length']) === raw.length;
        snapshot.texts = pdfTexts(raw);
      } else if (res.payload === '') {
        snapshot.body = null;
      } else {
        snapshot.body = res.json();
      }

      if (c.check) {
        const extra = await c.check({
          app,
          status: res.statusCode,
          body: snapshot.body,
          raw: res.rawPayload,
          headers: res.headers,
        });
        if (extra) Object.assign(snapshot, extra);
      }

      if (c.tables) {
        const rows: Record<string, Row[]> = {};
        for (const table of c.tables) {
          rows[table] = table === 'usuario' ? await normalizeUsuarios(store.usuario) : store[table];
        }
        snapshot.store = rows;
      }
      t.assert.snapshot(snapshot);
    });
  }
});
