import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import crypto from 'node:crypto';
import { withTransaction } from './db-transaction.js';

const source = fs.readFileSync(new URL('./server.js', import.meta.url), 'utf8');
const anchorRowId = '00000000-0000-4000-8000-000000000001';

for (const [path, input] of [
  ['/api/internal/urgentes', { produto: 'A' }],
  ['/api/internal/cotacoes-rapidas', { fornecedor: 'A', itens: [{ produto: 'A', preco: '12,00' }] }]
]) {
  test(`${path}: retry after post-commit failure returns the original write without side effects`, async () => {
    const body = { ...input, request_id: 'confirmation-test-1', source: 'interno' };
    const f = fixture(path, body, { existingColumn: false });
    let reminders = 0;
    f.sandbox.syncEncomendaRemindersForRows = async () => { reminders += 1; throw new Error('post-commit unavailable'); };
    await assert.rejects(f.run(), /post-commit unavailable/);
    const count = f.committed();
    const eventCount = f.events.length;
    const emittedCount = f.emitted.length;
    const original = f.events.find(event => event.payload?.idempotency);
    assert.ok(original);
    assert.ok(!JSON.stringify(original).includes(body.request_id), 'raw key must never reach event consumers');
    await f.run();
    assert.equal(f.res.body.replayed, true);
    assert.equal(f.res.body.eventId, Number(original.id));
    assert.equal(f.res.body.rows[0].id, original.payload.rows[0].id);
    assert.equal(f.committed(), count);
    assert.equal(f.events.length, eventCount);
    assert.equal(f.emitted.length, emittedCount);
    assert.equal(reminders, 1);
  });

  test(`${path}: changing content under the same key rejects without another write`, async () => {
    const body = { ...input, request_id: 'confirmation-test-2' };
    const f = fixture(path, body);
    await f.run();
    const count = f.committed();
    if (body.itens) body.itens = [{ produto: 'B' }];
    else body.produto = 'B';
    await assert.rejects(f.run(), error => error.status === 409);
    assert.equal(f.committed(), count);
    assert.equal(f.calls.at(-2), 'ROLLBACK');
  });

  test(`${path}: actor, source and new key separate legitimate equal operations`, async () => {
    const body = { ...input, request_id: 'confirmation-test-3', usuario_id: 1 };
    const f = fixture(path, body);
    await f.run();
    body.usuario_id = 2;
    await f.run();
    body.source = 'whatsapp';
    await f.run();
    body.request_id = 'confirmation-test-4';
    await f.run();
    assert.equal(f.committed(), 4);
    assert.equal(f.events.length, 4);
    assert.equal(new Set(f.events.map(event => event.payload.idempotency.key)).size, 4);
  });

  test(`${path}: missing stable key preserves legacy and overlong keys reject`, async () => {
    const body = { ...input };
    const f = fixture(path, body);
    await f.run();
    await f.run();
    assert.equal(f.committed(), 2);
    body.request_id = 'a'.repeat(161);
    await assert.rejects(f.run(), error => error.status === 422);
    assert.equal(f.committed(), 2);
  });

  test(`${path}: idempotency_key alias replays and unidentified actors preserve legacy`, async () => {
    const body = { ...input, idempotency_key: 'confirmation-alias' };
    const f = fixture(path, body);
    await f.run();
    await f.run();
    assert.equal(f.res.body.replayed, true);
    assert.equal(f.committed(), 1);
    body.usuario_id = 0;
    await f.run();
    await f.run();
    assert.equal(f.committed(), 3);
  });
}

test('Miauby write operations never share an idempotency scope', async () => {
  const f = fixture('/api/internal/urgentes', { produto: 'A' });
  const body = { request_id: 'same-confirmation', source: 'interno' };
  const client = { query: async () => ({ rows: [] }) };
  const actor = { id: 1 };
  const urgent = await f.sandbox.internalRowsReplay(client, 'quote', 'miauby_urgente', body, actor, {});
  const quick = await f.sandbox.internalRowsReplay(client, 'quote', 'miauby_cotacao_rapida', body, actor, {});
  assert.notEqual(urgent.idempotency.key, quick.idempotency.key);
});

function fixture(path, body, { failEvent = false, failCommit = false, failAudit = false, failRows = false, failRowsEvent = false, existingColumn = true } = {}) {
  const calls = [];
  const emitted = [];
  const pendingMutations = [];
  const committedMutations = [];
  const events = [];
  const pendingEvents = [];
  const column = { key: 'fornecedor_a', label: 'A' };
  let columnExists = existingColumn;
  let handler;
  let pending = 0;
  let committed = 0;
  let nextId = 0;
  const client = {
    async query(sql, params = []) {
      calls.push(sql);
      if (sql === 'COMMIT') {
        if (failCommit) throw new Error('commit failed');
        committed += pending;
        pending = 0;
        committedMutations.push(...pendingMutations.splice(0));
        events.push(...pendingEvents.splice(0));
      }
      if (sql === 'ROLLBACK') { pending = 0; pendingMutations.length = 0; pendingEvents.length = 0; columnExists = existingColumn; }
      if (sql.includes("payload->'idempotency'->>'key'")) {
        return { rows: events.filter(event => event.payload.source === params[1] && event.payload.idempotency?.key === params[2]) };
      }
      if (sql.includes('MAX(position)')) return { rows: [{ position: 1 }] };
      if (sql.includes('INSERT INTO cotacao_v2_columns')) { pendingMutations.push('column'); columnExists = true; }
      if (sql.includes('INSERT INTO cotacao_v2_column_audit')) {
        if (failAudit) throw new Error('audit failed');
        pendingMutations.push('audit');
      }
      if (sql.includes('INSERT INTO cotacao_v2_rows')) {
        if (failRows) throw new Error('rows failed');
        const rows = [];
        for (let index = 1; index < params.length; index += params.length === 2 ? 1 : 2) {
          rows.push({ id: `row-${++nextId}`, position: params[index], values: params.length === 2 ? {} : JSON.parse(params[index + 1]), version: 1 });
        }
        pending += rows.length;
        return { rows };
      }
      return { rows: [{ id: anchorRowId }] };
    },
    release() { calls.push('RELEASE'); }
  };
  const sandbox = vm.createContext({
    BASE_PATH: '/cotacao', INTERNAL_CLIENT_ID: 'miauby', withTransaction, crypto,
    pgPool: { connect: async () => client },
    requireApiAuth() {}, verifyCsrf() {}, requireInternalToken() {}, asyncRoute: fn => fn,
    app: { post(_path, ...handlers) { handler = handlers.at(-1); } },
    getOrCreateDefaultQuote: async () => { calls.push('QUOTE'); return { id: 'quote' }; },
    internalActor: body => ({ id: body.usuario_id ?? 1, username: 'tester' }),
    normalizeInternalText: value => String(value || '').trim(),
    internalMoneyCell: value => String(value || ''),
    visibleColumns: async (_quoteId, db) => { assert.equal(db, client); return columnExists ? [column] : []; },
    findDistributorColumnByName: columns => columns[0] || null,
    isDistributorColumn: () => true,
    addDistributorColumn: async (_quoteId, _anchor, _placement, _label, db) => {
      assert.equal(db, client);
      await db.query('INSERT INTO cotacao_v2_columns');
      return column;
    },
    logColumnAudit: async ({ db }) => { assert.equal(db, client); await db.query('INSERT INTO cotacao_v2_column_audit'); },
    syncEncomendaRemindersForRows: async () => { calls.push('REMINDERS'); },
    io: { to: () => ({ emit(type, payload) { assert.ok(calls.includes('COMMIT')); assert.equal(pending, 0); calls.push('EMIT'); emitted.push({ type, payload }); } }) },
    appendEvent: async ({ db, type, payload }) => {
      assert.equal(db, client, 'event must share the row transaction');
      calls.push('EVENT');
      if (failEvent) throw new Error('event failed');
      if (failRowsEvent && type === 'rows_added') throw new Error('rows event failed');
      pendingMutations.push(type);
      const event = { id: type === 'column_created' ? '7' : String(8 + events.length), created_at: '2026-12-23', payload };
      pendingEvents.push(event);
      return event;
    }
  });
  for (const name of ['addRowsInTransaction', 'insertRowsAtInTransaction', 'ensureInternalDistributorColumn', 'internalRowsReplay', 'isUuid']) {
    const start = source.search(new RegExp(`(?:async )?function ${name}\\(`));
    const next = source.slice(start + 1).search(/\n(?:(?:async )?function |app\.)/);
    vm.runInContext(source.slice(start, start + 1 + next), sandbox);
  }
  const start = source.indexOf(`app.post(\u0060\u0024{BASE_PATH}${path}\u0060`);
  assert.ok(start >= 0, path);
  vm.runInContext(source.slice(start, source.indexOf('\n}));', start) + 5), sandbox);
  const req = { body, session: { user: { id: 1, username: 'tester' } } };
  const res = { status(code) { this.code = code; return this; }, json(value) { this.body = value; return this; } };
  return { run: () => handler(req, res), res, calls, emitted, events, sandbox, committedMutations, committed: () => committed };
}

for (const [path, maximum] of [['/api/rows', 200], ['/api/rows/insert', 50]]) {
  test(`${path}: invalid counts reject before any database access`, async () => {
    for (const count of [maximum + 1, 0, -1, 1.5, '1.5', 'invalid', '', ' ', null, true, false, [], {}, Infinity, NaN]) {
      const f = fixture(path, { count, anchorRowId });
      await f.run();
      assert.equal(f.res.code, 422, `count=${String(count)}`);
      assert.deepEqual(f.calls, []);
    }
  });

  test(`${path}: default, numeric string and maximum preserve complete ACK`, async () => {
    for (const [count, expected] of [[undefined, 1], ['2', 2], [maximum, maximum]]) {
      const f = fixture(path, { count, anchorRowId });
      await f.run();
      assert.equal(f.res.body.ok, true);
      assert.equal(f.res.body.rows.length, expected);
      assert.equal(f.committed(), expected);
      assert.ok(f.calls.indexOf('EVENT') < f.calls.indexOf('COMMIT'));
      assert.ok(f.calls.indexOf('COMMIT') < f.calls.indexOf('EMIT'));
    }
  });
}

test('/api/rows: excess values and malformed row lists reject without writes', async () => {
  for (const body of [{ count: 1, rows: [{ produto: 'A' }, { produto: 'B' }] }, { rows: Array.from({ length: 201 }, () => ({})) }, { rows: {} }, { rows: null }]) {
    const f = fixture('/api/rows', body);
    await f.run();
    assert.equal(f.res.code, 422);
    assert.deepEqual(f.calls, []);
  }
});

test('/api/rows: count defaults to all submitted rows and preserves values', async () => {
  const rows = [{ produto: 'A' }, { produto: 'B' }];
  const f = fixture('/api/rows', { rows });
  await f.run();
  assert.equal(f.res.body.rows.length, 2);
  assert.deepEqual(Array.from(f.res.body.rows, row => row.values), rows);
});

test('quick quotation rejects more than 30 items before creating its column', async () => {
  const f = fixture('/api/internal/cotacoes-rapidas', { fornecedor: 'A', itens: Array.from({ length: 31 }, () => ({ produto: 'A' })) });
  await f.run();
  assert.equal(f.res.code, 422);
  assert.deepEqual(f.calls, []);
});

test('quick quotation rejects any invalid product before database access', async () => {
  for (const item of [null, {}, { produto: '' }, { produto: '   ' }]) {
    const f = fixture('/api/internal/cotacoes-rapidas', { fornecedor: 'A', itens: [{ produto: 'Valid' }, item] }, { existingColumn: false });
    await f.run();
    assert.equal(f.res.code, 422);
    assert.deepEqual(f.calls, []);
    assert.deepEqual(f.emitted, []);
  }
});

for (const existingColumn of [true, false]) {
  test(`quick quotation commits column and rows atomically (existingColumn=${existingColumn})`, async () => {
    const f = fixture('/api/internal/cotacoes-rapidas', { fornecedor: 'A', itens: [{ produto: 'A', preco: '12,00' }, { produto: 'B' }] }, { existingColumn });
    await f.run();
    assert.equal(f.calls.filter(sql => sql === 'BEGIN').length, 1);
    assert.equal(f.calls.filter(sql => sql === 'COMMIT').length, 1);
    assert.equal(f.res.body.coluna_criada, !existingColumn);
    assert.equal(f.res.body.columnEventId, existingColumn ? null : 7);
    assert.equal(f.res.body.eventId, 8);
    assert.equal(f.res.body.fornecedor_coluna.key, 'fornecedor_a');
    assert.equal(f.res.body.itens.length, 2);
    assert.equal(f.res.body.itens[0].preco, '12,00');
    assert.equal(f.res.body.itens[1].source_index, 1);
    assert.deepEqual(f.committedMutations, existingColumn ? ['rows_added'] : ['column', 'audit', 'column_created', 'rows_added']);
    assert.deepEqual(f.emitted.map(event => event.type), existingColumn ? ['rows:added'] : ['columns:changed', 'rows:added']);
    assert.deepEqual(f.emitted.map(event => event.payload.eventId), existingColumn ? [8] : [7, 8]);
  });

  for (const failure of ['Rows', 'RowsEvent', 'Commit', ...(!existingColumn ? ['Audit', 'Event'] : [])]) {
    test(`quick quotation rolls back every mutation on ${failure} failure (existingColumn=${existingColumn})`, async () => {
      const f = fixture('/api/internal/cotacoes-rapidas', { fornecedor: 'A', itens: [{ produto: 'A' }] }, { existingColumn, [`fail${failure}`]: true });
      await assert.rejects(f.run, /failed/);
      assert.equal(f.calls.filter(sql => sql === 'BEGIN').length, 1);
      assert.ok(f.calls.includes('ROLLBACK'));
      assert.equal(f.committed(), 0);
      assert.deepEqual(f.committedMutations, []);
      assert.deepEqual(f.emitted, []);
      assert.ok(!f.calls.includes('REMINDERS'));
    });
  }
}

const routes = [
  ['/api/rows', { count: 2 }],
  ['/api/rows/insert', { count: 2, anchorRowId }],
  ['/api/internal/urgentes', { produto: 'Urgente' }],
  ['/api/internal/cotacoes-rapidas', { fornecedor: 'A', itens: [{ produto: 'A', preco: '12,00' }, { produto: 'B' }] }]
];

for (const [path, body] of routes) {
  test(`${path}: committed rows and event precede socket emission`, async () => {
    const f = fixture(path, body);
    await f.run();
    assert.equal(f.res.body.ok, true);
    assert.equal(f.committed(), f.res.body.rows.length);
    assert.ok(f.calls.indexOf('EVENT') < f.calls.indexOf('COMMIT'));
    assert.ok(f.calls.indexOf('COMMIT') < f.calls.indexOf('EMIT'));
  });

  for (const failure of ['Event', 'Commit']) {
    test(`${path}: ${failure.toLowerCase()} failure rolls back all rows without socket emission`, async () => {
      const f = fixture(path, body, { [`fail${failure}`]: true });
      await assert.rejects(f.run, new RegExp(`${failure.toLowerCase()} failed`));
      assert.equal(f.committed(), 0);
      assert.ok(f.calls.includes('ROLLBACK'));
      assert.ok(!f.calls.includes('EMIT'));
      assert.ok(!f.calls.includes('REMINDERS'));
    });
  }
}
