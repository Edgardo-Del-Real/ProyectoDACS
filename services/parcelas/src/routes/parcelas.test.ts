/**
 * Service-side contract of the parcelas service: ownership rules, geometry validation, credential
 * checks and the internal reads. The BFF contract tests (apps/bff/src/contract) cover the public
 * behaviour end to end; these pin what the service itself guarantees with the ids it is given.
 * Data lives in an in-memory store behind patched Prisma delegates: no database.
 */
import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, it } from 'node:test';
import bcrypt from 'bcryptjs';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../app.js';
import { prisma } from '../db.js';

type Row = Record<string, unknown>;
interface Store {
  usuario: Row[];
  parcela: Row[];
  campaniaCultivo: Row[];
  asociacionProductor: Row[];
}

let store: Store;
let seq = 0;
let hash = '';

const square = (lng: number, lat: number, side = 0.01) => ({
  type: 'Polygon',
  coordinates: [[[lng, lat], [lng + side, lat], [lng + side, lat + side], [lng, lat + side], [lng, lat]]],
});

const at = (iso: string) => new Date(iso);

function buildStore(): Store {
  return {
    usuario: [
      { id: 'u1', email: 'productor@example.com', passwordHash: hash, nombre: 'Ana', rol: 'AGRICULTOR', createdAt: at('2026-06-01T00:00:00Z') },
      { id: 'u2', email: 'otro@example.com', passwordHash: hash, nombre: null, rol: 'AGRICULTOR', createdAt: at('2026-06-02T00:00:00Z') },
      { id: 't1', email: 'tecnico@example.com', passwordHash: hash, nombre: 'Tito', rol: 'TECNICO', createdAt: at('2026-06-03T00:00:00Z') },
      { id: 't2', email: 'tecnico2@example.com', passwordHash: hash, nombre: null, rol: 'TECNICO', createdAt: at('2026-06-04T00:00:00Z') },
    ],
    parcela: [
      { id: 'p1', userId: 'u1', nombre: 'Lote Norte', hectareas: 42.5, poligono: square(-60.5, -33.2), createdAt: at('2026-07-01T00:00:00Z'), updatedAt: at('2026-07-01T00:00:00Z') },
      { id: 'p2', userId: 'u2', nombre: 'Ajena', hectareas: 10, poligono: square(-61, -34), createdAt: at('2026-07-02T00:00:00Z'), updatedAt: at('2026-07-02T00:00:00Z') },
    ],
    campaniaCultivo: [
      { id: 'c1', parcelaId: 'p1', campania: '2024/25', cultivo: 'Soja', rindeReal: 3.2, observaciones: null, createdAt: at('2024-10-01T00:00:00Z'), updatedAt: at('2024-10-01T00:00:00Z') },
      { id: 'c2', parcelaId: 'p1', campania: '2025/26', cultivo: 'Maíz', rindeReal: null, observaciones: null, createdAt: at('2025-10-01T00:00:00Z'), updatedAt: at('2025-10-01T00:00:00Z') },
    ],
    asociacionProductor: [{ id: 'a1', tecnicoId: 't1', productorId: 'u1', createdAt: at('2026-09-01T00:00:00Z') }],
  };
}

function matches(row: Row, where: Record<string, unknown> | undefined): boolean {
  if (!where) return true;
  return Object.entries(where).every(([k, v]) => {
    if (k.includes('_') && v && typeof v === 'object') return matches(row, v as Row);
    if (v && typeof v === 'object' && 'in' in v) return (v.in as unknown[]).includes(row[k]);
    if (v && typeof v === 'object' && 'not' in v) return row[k] !== (v as { not: unknown }).not;
    return row[k] === v;
  });
}

function order(rows: Row[], orderBy: unknown): Row[] {
  if (!orderBy) return rows;
  const [key, dir] = Object.entries(orderBy as Record<string, 'asc' | 'desc'>)[0];
  const val = (r: Row) => (r[key] instanceof Date ? (r[key] as Date).getTime() : (r[key] as string | number));
  return [...rows].sort((a, b) => (val(a) < val(b) ? -1 : val(a) > val(b) ? 1 : 0) * (dir === 'desc' ? -1 : 1));
}

function pick(row: Row, select?: Record<string, unknown>): Row {
  if (!select) return { ...row };
  return Object.fromEntries(Object.entries(select).filter(([, v]) => v).map(([k]) => [k, row[k]]));
}

interface Args {
  where?: Row;
  orderBy?: unknown;
  select?: Record<string, unknown>;
  include?: Record<string, { select?: Record<string, unknown>; orderBy?: unknown } | boolean>;
  data?: Row;
}

function withRelations(model: string, row: Row, include: Args['include']): Row {
  const out = pick(row);
  for (const [key, spec] of Object.entries(include ?? {})) {
    const sub = typeof spec === 'object' ? spec : {};
    if (model === 'parcela' && key === 'usuario') {
      out[key] = pick(store.usuario.find((u) => u.id === row.userId) as Row, sub.select);
    } else if (model === 'parcela' && key === 'campanias') {
      out[key] = order(store.campaniaCultivo.filter((c) => c.parcelaId === row.id), sub.orderBy);
    } else if (model === 'asociacionProductor') {
      const target = key === 'tecnico' ? row.tecnicoId : row.productorId;
      const user = pick(store.usuario.find((u) => u.id === target) as Row, sub.select);
      if (key === 'productor') {
        (user as Row).parcelas = order(store.parcela.filter((p) => p.userId === target), { createdAt: 'desc' }).map((p) =>
          pick(p, { id: true, nombre: true, hectareas: true, createdAt: true }),
        );
      }
      out[key] = user;
    }
  }
  return out;
}

function delegate(model: keyof Store) {
  const findMany = async (args: Args = {}) =>
    order(store[model].filter((r) => matches(r, args.where)), args.orderBy).map((r) =>
      args.include ? withRelations(model, r, args.include) : pick(r, args.select),
    );
  const findFirst = async (args: Args = {}) => (await findMany(args))[0] ?? null;
  return {
    findMany,
    findFirst,
    findUnique: findFirst,
    create: async (args: Args) => {
      seq += 1;
      const row = { id: `${model}-new-${seq}`, createdAt: at('2026-12-09T12:00:00Z'), updatedAt: at('2026-12-09T12:00:00Z'), rol: 'AGRICULTOR', ...args.data };
      store[model].push(row);
      return pick(row, args.select);
    },
    update: async (args: Args) => {
      const row = store[model].find((r) => matches(r, args.where));
      if (!row) throw new Error('not found');
      return { ...Object.assign(row, args.data) };
    },
    updateMany: async (args: Args) => {
      const rows = store[model].filter((r) => matches(r, args.where));
      rows.forEach((r) => Object.assign(r, args.data));
      return { count: rows.length };
    },
    delete: async (args: Args) => {
      const row = store[model].find((r) => matches(r, args.where));
      store[model] = store[model].filter((r) => r !== row);
      return row;
    },
    deleteMany: async (args: Args) => {
      const rows = store[model].filter((r) => matches(r, args.where));
      store[model] = store[model].filter((r) => !rows.includes(r));
      if (model === 'parcela') {
        const ids = rows.map((r) => r.id);
        store.campaniaCultivo = store.campaniaCultivo.filter((c) => !ids.includes(c.parcelaId));
      }
      return { count: rows.length };
    },
  };
}

describe('Internal parcelas endpoints', () => {
  let app: FastifyInstance;
  const client = prisma as unknown as Record<string, Record<string, unknown>> & { $queryRaw: unknown };
  const originals: Array<[Record<string, unknown>, Record<string, unknown>]> = [];
  const originalQueryRaw = client.$queryRaw;

  before(async () => {
    hash = await bcrypt.hash('clave-segura-123', 4);
    for (const model of ['usuario', 'parcela', 'campaniaCultivo', 'asociacionProductor'] as const) {
      const fake = delegate(model);
      originals.push([client[model], Object.fromEntries(Object.keys(fake).map((k) => [k, client[model][k]]))]);
      Object.assign(client[model], fake);
    }
    app = await buildApp({ logger: false });
    await app.ready();
  });

  after(async () => {
    for (const [target, orig] of originals) Object.assign(target, orig);
    client.$queryRaw = originalQueryRaw;
    await app.close();
  });

  beforeEach(() => {
    store = buildStore();
    seq = 0;
  });

  const get = (url: string) => app.inject({ method: 'GET', url });

  it('GET /health answers without touching the database and /ready answers 503 when it is down', async () => {
    const health = await get('/health');
    assert.equal(health.statusCode, 200);
    assert.equal(health.json().service, 'parcelas');

    client.$queryRaw = async () => {
      throw new Error('connection refused');
    };
    const ready = await get('/ready');
    assert.equal(ready.statusCode, 503);
    assert.equal(ready.json().db, 'down');
    client.$queryRaw = originalQueryRaw;
  });

  it('POST /parcelas recomputes the hectáreas, stores the owner and rejects bad geometry', async () => {
    const ok = await app.inject({
      method: 'POST',
      url: '/parcelas',
      payload: { userId: 'u1', nombre: 'Nuevo', poligono: square(-60.5, -33.2), hectareas: 99999 },
    });
    assert.equal(ok.statusCode, 201);
    assert.equal(ok.json().userId, 'u1');
    assert.ok(ok.json().hectareas > 0 && ok.json().hectareas < 5000, 'the client value is ignored');

    const abierto = await app.inject({
      method: 'POST',
      url: '/parcelas',
      payload: { userId: 'u1', nombre: 'X', poligono: { type: 'Polygon', coordinates: [[[0, 0], [1, 0], [1, 1], [0, 1]]] } },
    });
    assert.equal(abierto.statusCode, 400);
    assert.equal(abierto.json().error, 'Geometría inválida');

    const gigante = await app.inject({
      method: 'POST',
      url: '/parcelas',
      payload: { userId: 'u1', nombre: 'X', poligono: square(-62, -35, 1) },
    });
    assert.equal(gigante.statusCode, 400);
    assert.equal(gigante.json().error, 'Área excedida');

    const sinUsuario = await app.inject({ method: 'POST', url: '/parcelas', payload: { nombre: 'X', poligono: square(0, 0) } });
    assert.equal(sinUsuario.statusCode, 400);
  });

  it('GET /parcelas/:id lets the owner and an associated técnico in, nobody else', async () => {
    assert.equal((await get('/parcelas/p1?userId=u1&rol=AGRICULTOR')).statusCode, 200);
    assert.equal((await get('/parcelas/p1?userId=t1&rol=TECNICO')).statusCode, 200);

    for (const query of [
      'userId=t2&rol=TECNICO', // técnico not associated
      'userId=u2&rol=AGRICULTOR', // another owner
      'userId=u2&rol=TECNICO', // the rol alone does not grant access
    ]) {
      const res = await get(`/parcelas/p1?${query}`);
      assert.equal(res.statusCode, 404, query);
      assert.deepEqual(res.json(), { error: 'Parcela no encontrada' });
    }
    assert.equal((await get('/parcelas/no-existe?userId=u1&rol=AGRICULTOR')).statusCode, 404);
    assert.equal((await get('/parcelas/p1')).statusCode, 400, 'userId and rol are required');
  });

  it('PUT and DELETE /parcelas/:id only apply to the owner', async () => {
    const blank = await app.inject({ method: 'PUT', url: '/parcelas/p1', payload: { userId: 'u1', nombre: '   ' } });
    assert.equal(blank.statusCode, 400);

    const ajeno = await app.inject({ method: 'PUT', url: '/parcelas/p1', payload: { userId: 't1', nombre: 'Robada' } });
    assert.equal(ajeno.statusCode, 404);
    assert.equal(store.parcela[0].nombre, 'Lote Norte');

    const renombrada = await app.inject({ method: 'PUT', url: '/parcelas/p1', payload: { userId: 'u1', nombre: '  Lote Renombrado ' } });
    assert.equal(renombrada.statusCode, 200);
    assert.equal(renombrada.json().nombre, 'Lote Renombrado');

    assert.equal((await app.inject({ method: 'DELETE', url: '/parcelas/p1?userId=t1' })).statusCode, 404);
    assert.equal(store.parcela.length, 2);
    assert.equal((await app.inject({ method: 'DELETE', url: '/parcelas/p1?userId=u1' })).statusCode, 204);
    assert.equal(store.parcela.length, 1);
    assert.equal(store.campaniaCultivo.length, 0, 'campañas are deleted with the parcela');
  });

  it('campañas: an associated técnico can read them but only the owner can write', async () => {
    const lista = await get('/parcelas/p1/campanias?userId=t1&rol=TECNICO');
    assert.equal(lista.statusCode, 200);
    assert.deepEqual(lista.json().map((c: Row) => c.campania), ['2025/26', '2024/25']);

    const crear = await app.inject({
      method: 'POST',
      url: '/parcelas/p1/campanias',
      payload: { userId: 't1', cultivo: 'Trigo', campania: '2026/27' },
    });
    assert.equal(crear.statusCode, 404);
    const editar = await app.inject({ method: 'PUT', url: '/parcelas/p1/campanias/c1', payload: { userId: 't1', cultivo: 'Trigo' } });
    assert.equal(editar.statusCode, 404);
    const borrar = await app.inject({ method: 'DELETE', url: '/parcelas/p1/campanias/c1?userId=t1' });
    assert.equal(borrar.statusCode, 404);
    assert.equal(store.campaniaCultivo.length, 2);

    const propia = await app.inject({
      method: 'POST',
      url: '/parcelas/p1/campanias',
      payload: { userId: 'u1', cultivo: '  Trigo ', campania: ' 2026/27 ', observaciones: '   ' },
    });
    assert.equal(propia.statusCode, 201);
    assert.equal(propia.json().cultivo, 'Trigo');
    assert.equal(propia.json().observaciones, null);
  });

  it('use-case contexts enforce the same rules: owner only vs owner or associated técnico', async () => {
    assert.equal((await get('/parcelas/p1/propia?userId=t1')).statusCode, 404);
    assert.deepEqual((await get('/parcelas/p1/propia?userId=u1')).json(), { id: 'p1', nombre: 'Lote Norte', hectareas: 42.5 });

    assert.equal((await get('/parcelas/p1/contexto-recomendacion?userId=t1')).statusCode, 404);
    assert.equal((await get('/parcelas/p1/contexto-simulacion?userId=t1')).statusCode, 404);
    assert.equal((await get('/parcelas/p1/contexto-rotacion?userId=t2&rol=TECNICO')).statusCode, 404);
    assert.equal((await get('/parcelas/p1/datos-informe?userId=t2&rol=TECNICO')).statusCode, 404);

    const simulacion = await get('/parcelas/p1/contexto-simulacion?userId=u1');
    assert.deepEqual(simulacion.json().rindesHistoricos, [{ cultivo: 'Soja', rindeReal: 3.2 }]);

    const rotacion = await get('/parcelas/p1/contexto-rotacion?userId=t1&rol=TECNICO');
    assert.equal(rotacion.statusCode, 200);
    assert.deepEqual(rotacion.json().registros[0], {
      campania: '2024/25',
      cultivo: 'Soja',
      createdAt: '2024-10-01T00:00:00.000Z',
    });

    const informe = (await get('/parcelas/p1/datos-informe?userId=t1&rol=TECNICO')).json();
    assert.equal(informe.usuario.email, 'productor@example.com');
    assert.equal(informe.parcela.createdAt, '2026-07-01T00:00:00.000Z');
    assert.deepEqual(informe.campanias.map((c: Row) => c.campania), ['2025/26', '2024/25']);
  });

  it('POST /usuarios hashes the password, never returns it and refuses duplicates and the TECNICO role', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/usuarios',
      payload: { email: '  Nueva.Coop@Example.COM ', password: 'clave-segura-123', nombre: ' Coop ', rol: 'COOPERATIVA' },
    });
    assert.equal(res.statusCode, 201);
    assert.equal(res.json().user.email, 'nueva.coop@example.com');
    assert.equal(res.json().user.rol, 'COOPERATIVA');
    assert.equal('passwordHash' in res.json().user, false);
    const guardado = store.usuario.at(-1) as Row;
    assert.match(String(guardado.passwordHash), /^\$2[aby]\$/);
    assert.equal(await bcrypt.compare('clave-segura-123', String(guardado.passwordHash)), true);

    const dup = await app.inject({ method: 'POST', url: '/usuarios', payload: { email: 'PRODUCTOR@example.com', password: 'clave-segura-123' } });
    assert.equal(dup.statusCode, 409);

    const tecnico = await app.inject({ method: 'POST', url: '/usuarios', payload: { email: 'x@example.com', password: 'clave-segura-123', rol: 'TECNICO' } });
    assert.equal(tecnico.statusCode, 400);
  });

  it('POST /usuarios/verificar-credenciales answers the identity or a uniform 401, never the hash', async () => {
    const ok = await app.inject({ method: 'POST', url: '/usuarios/verificar-credenciales', payload: { email: ' TECNICO@example.com ', password: 'clave-segura-123' } });
    assert.equal(ok.statusCode, 200);
    assert.deepEqual(ok.json(), { user: { id: 't1', email: 'tecnico@example.com', nombre: 'Tito', rol: 'TECNICO' } });

    for (const payload of [
      { email: 'productor@example.com', password: 'otra-clave' },
      { email: 'nadie@example.com', password: 'clave-segura-123' },
    ]) {
      const res = await app.inject({ method: 'POST', url: '/usuarios/verificar-credenciales', payload });
      assert.equal(res.statusCode, 401);
      assert.deepEqual(res.json(), { error: 'Unauthorized', message: 'Credenciales inválidas' });
    }
  });

  it('GET /usuarios/:id and /usuarios/por-email return the user without the hash or 404', async () => {
    const porId = await get('/usuarios/u1');
    assert.equal(porId.statusCode, 200);
    assert.equal('passwordHash' in porId.json().user, false);
    assert.equal((await get('/usuarios/por-email?email=%20OTRO@example.com')).json().user.id, 'u2');
    assert.equal((await get('/usuarios/nadie')).statusCode, 404);
    assert.equal((await get('/usuarios/por-email?email=nadie@example.com')).statusCode, 404);
  });

  it('POST /usuarios/sincronizar-keycloak refuses to link a local account with an unverified email', async () => {
    const rechazado = await app.inject({
      method: 'POST',
      url: '/usuarios/sincronizar-keycloak',
      payload: { email: 'productor@example.com', nombre: null, rol: 'AGRICULTOR', emailVerified: false },
    });
    assert.equal(rechazado.statusCode, 403);
    assert.equal(rechazado.json().error, 'Forbidden');

    const nuevo = await app.inject({
      method: 'POST',
      url: '/usuarios/sincronizar-keycloak',
      payload: { email: 'kc@example.com', nombre: 'KC', rol: 'TECNICO', emailVerified: false },
    });
    assert.equal(nuevo.statusCode, 200);
    assert.equal(nuevo.json().user.rol, 'TECNICO');
    assert.equal('passwordHash' in nuevo.json().user, false);
  });

  it('asociaciones: only a registered TECNICO can be linked, never the productor itself', async () => {
    const post = (productorId: string, email: string) =>
      app.inject({ method: 'POST', url: '/asociaciones', payload: { productorId, email } });

    assert.equal((await post('u1', 'otro@example.com')).statusCode, 404, 'not a técnico');
    assert.equal((await post('u1', 'nadie@example.com')).statusCode, 404);
    assert.equal((await post('t1', 'tecnico@example.com')).statusCode, 400, 'self link');
    assert.equal((await post('u1', 'tecnico@example.com')).statusCode, 200, 'already linked');
    const nueva = await post('u1', ' TECNICO2@example.com');
    assert.equal(nueva.statusCode, 201);
    assert.equal(store.asociacionProductor.length, 2);

    const tecnicos = (await get('/asociaciones/productor/u1/tecnicos')).json();
    assert.equal(tecnicos.length, 2);
    assert.equal('passwordHash' in tecnicos[0].tecnico, false);

    const productores = (await get('/asociaciones/tecnico/t1/productores')).json();
    assert.equal(productores[0].productor.id, 'u1');
    assert.equal(productores[0].productor.parcelas[0].createdAt, '2026-07-01T00:00:00.000Z');

    assert.equal((await app.inject({ method: 'DELETE', url: '/asociaciones/productor/u1/tecnicos/t2' })).statusCode, 200);
    assert.equal((await app.inject({ method: 'DELETE', url: '/asociaciones/productor/u1/tecnicos/t2' })).statusCode, 404);
    assert.equal((await app.inject({ method: 'DELETE', url: '/asociaciones/tecnico/t1/productores/u1' })).statusCode, 200);
    assert.equal(store.asociacionProductor.length, 0);
  });

  it('/internos serve the agro service: parcela with owner, ids and name/surface batches', async () => {
    const detalle = await get('/internos/parcelas/p1');
    assert.equal(detalle.statusCode, 200);
    assert.equal(detalle.json().usuario.email, 'productor@example.com');
    assert.equal('passwordHash' in detalle.json().usuario, false);
    assert.equal(detalle.json().parcela.userId, 'u1');
    assert.equal((await get('/internos/parcelas/no-existe')).statusCode, 404);

    assert.deepEqual((await get('/internos/parcelas')).json(), { parcelas: [{ id: 'p1' }, { id: 'p2' }] });
    assert.deepEqual((await get('/internos/parcelas?userId=u2')).json(), { parcelas: [{ id: 'p2' }] });
    assert.deepEqual((await get('/internos/parcelas?userId=u2&parcelaId=p1')).json(), { parcelas: [] });

    const lote = await app.inject({ method: 'POST', url: '/internos/parcelas/lote', payload: { ids: ['p1', 'p1', 'nada'] } });
    assert.deepEqual(lote.json(), { parcelas: [{ id: 'p1', nombre: 'Lote Norte', hectareas: 42.5 }] });
    const vacio = await app.inject({ method: 'POST', url: '/internos/parcelas/lote', payload: { ids: [] } });
    assert.deepEqual(vacio.json(), { parcelas: [] });
  });
});
