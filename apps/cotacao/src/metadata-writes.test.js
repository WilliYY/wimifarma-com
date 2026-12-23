import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import crypto from 'node:crypto';
import { withTransaction } from './db-transaction.js';

const source = fs.readFileSync(new URL('./server.js', import.meta.url), 'utf8');
const routes = [
  ['post', '/api/columns'], ['post', '/api/columns/:key/rename'],
  ['post', '/api/columns/:key/move'], ['delete', '/api/columns/:key'],
  ['post', '/api/columns/:key/restore'], ['post', '/api/columns/:key/width'],
  ['put', '/api/styles'], ['put', '/api/styles/batch'],
  ['delete', '/api/styles'], ['delete', '/api/styles/batch'],
  ['post', '/api/rules'], ['patch', '/api/rules/:id'], ['delete', '/api/rules/:id']
];

function definition(name) {
  const start = source.indexOf(`async function ${name}(`);
  const next = source.slice(start + 1).search(/\n(?:(?:async )?function |app\.)/);
  return source.slice(start, start + 1 + next);
}

function fixture(method, path, { failEvent = false, failAudit = false } = {}) {
  const calls = [];
  const column = { key: 'fornecedor_a', label: 'Fornecedor', position: 1, options: { kind: 'distributor' } };
  const secondColumn = { ...column, key: 'fornecedor_b', position: 2 };
  let pending = 0;
  let committed = 0;
  let handler;
  const client = {
    async query(sql, params = []) {
      calls.push(sql);
      if (sql === 'COMMIT') { committed += pending; pending = 0; }
      if (sql === 'ROLLBACK') pending = 0;
      if (/^(UPDATE|INSERT|DELETE)/.test(sql.trim())) pending += 1;
      if (sql.includes('INSERT INTO cotacao_v2_column_audit') && failAudit) throw new Error('audit failed');
      if (sql.includes('INSERT INTO cotacao_v2_columns')) return { rows: [{ ...column, key: params[1] }] };
      if (sql.includes('cotacao_v2_columns')) return { rows: [column, secondColumn] };
      if (sql.includes('cotacao_v2_styles') && sql.includes('INSERT')) return { rows: [{ styleKey: params[1], background: params[5], color: params[6] }] };
      if (sql.includes('cotacao_v2_rules')) return { rows: [{ id: 'rule' }] };
      return { rows: [{ id: 'row' }] };
    },
    release() { calls.push('RELEASE'); }
  };
  const pgPool = {
    connect: async () => client,
    query: async (sql, params) => {
      assert.ok(!/^(UPDATE|INSERT|DELETE)/.test(sql.trim()), 'mutation escaped transaction');
      return client.query(sql, params);
    }
  };
  const sandbox = vm.createContext({
    BASE_PATH: '/cotacao', pgPool, withTransaction, crypto,
    requireApiAuth() {}, verifyCsrf() {}, asyncRoute: fn => fn,
    app: { [method](_path, ...handlers) { handler = handlers.at(-1); } },
    getOrCreateDefaultQuote: async () => ({ id: 'quote' }),
    normalizeHexColor: value => value, normalizeBoolean: Boolean,
    normalizeRuleOperator: value => value || 'contains',
    io: { to: () => ({ emit() { assert.equal(calls.at(-2), 'COMMIT'); calls.push('EMIT'); } }) },
    appendEvent: async ({ db }) => {
      assert.equal(db, client, 'event escaped transaction');
      calls.push('EVENT');
      if (failEvent) throw new Error('event failed');
      return { id: '8' };
    }
  });
  for (const name of ['visibleColumns', 'findColumnByKey', 'normalizeColumnOrder', 'visibleColumnKeySet', 'activeRowIdSet', 'activeRowExists', 'addDistributorColumn', 'renameDistributorColumn', 'moveDistributorColumn', 'logColumnAudit']) {
    vm.runInContext(definition(name), sandbox);
  }
  // Synchronous normalization and column predicates are the real implementation too.
  for (const name of ['columnOption', 'isHiddenColumn', 'isComputedColumn', 'isDistributorColumn', 'sanitizeColumnLabel', 'normalizeStyleTarget', 'normalizeStylePayload', 'isUuid']) {
    const start = source.indexOf(`function ${name}(`);
    const next = source.slice(start + 1).search(/\n(?:(?:async )?function |app\.)/);
    vm.runInContext(source.slice(start, start + 1 + next), sandbox);
  }
  const start = source.indexOf(`app.${method}(\u0060\u0024{BASE_PATH}${path}\u0060`);
  assert.ok(start >= 0, path);
  vm.runInContext(source.slice(start, source.indexOf('\n}));', start) + 5), sandbox);
  const style = { scope: 'column', columnKey: column.key, background: '#abcdef' };
  const req = { params: { key: column.key, id: 'rule' }, session: { user: { username: 'tester' } }, body: { ...style, styles: [style], targets: [style], label: 'Novo', direction: 'right', value: 'categoria', width: 180 } };
  const res = { status(code) { this.code = code; return this; }, json(body) { this.body = body; return this; } };
  return { sandbox, run: () => handler(req, res), req, res, calls, committed: () => committed };
}

for (const [method, path] of routes) {
  test(`${method} ${path}: transaction commits mutation and event before socket`, async () => {
    const f = fixture(method, path);
    await f.run();
    assert.equal(f.res.body.ok, true);
    const begin = f.calls.indexOf('BEGIN');
    assert.ok(begin >= 0);
    assert.match(f.calls[begin + 1], /pg_advisory_xact_lock/);
    assert.ok(f.calls.indexOf('EVENT') < f.calls.indexOf('COMMIT'));
    assert.ok(f.committed() > 0);
  });
  test(`${method} ${path}: event failure rolls back and emits nothing`, async () => {
    const f = fixture(method, path, { failEvent: true });
    await assert.rejects(f.run, /event failed/);
    assert.ok(f.calls.includes('ROLLBACK'));
    assert.ok(!f.calls.includes('COMMIT'));
    assert.ok(!f.calls.includes('EMIT'));
    assert.equal(f.committed(), 0);
  });
}

for (const path of ['/api/columns/:key/rename', '/api/columns/:key/move', '/api/columns/:key/restore']) {
  test(`${path}: audit failure rolls back without event or emission`, async () => {
    const f = fixture('post', path, { failAudit: true });
    await assert.rejects(f.run, /audit failed/);
    assert.equal(f.committed(), 0);
    assert.ok(f.calls.includes('ROLLBACK'));
    assert.ok(!f.calls.includes('EVENT'));
    assert.ok(!f.calls.includes('EMIT'));
  });
}

for (const [method, field] of [['put', 'styles'], ['delete', 'targets']]) {
  test(`${method} style batch rejects 1001 inputs before mutation, including duplicates`, async () => {
    const f = fixture(method, '/api/styles/batch');
    f.req.body[field] = Array.from({ length: 1001 }, () => f.req.body[field][0]);
    await f.run();
    assert.equal(f.res.code, 422);
    assert.ok(!f.calls.includes('BEGIN'));
    assert.ok(!f.calls.includes('EVENT'));
    assert.equal(f.committed(), 0);
  });
}


for (const failure of [null, 'event', 'audit']) {
  test(`internal distributor creation is atomic: ${failure || 'success'}`, async () => {
    const f = fixture('post', '/api/columns', { failEvent: failure === 'event', failAudit: failure === 'audit' });
    f.sandbox.INTERNAL_CLIENT_ID = 'internal';
    f.sandbox.findDistributorColumnByName = () => null;
    const ensure = vm.runInContext(`${definition('ensureInternalDistributorColumn')}\nensureInternalDistributorColumn`, f.sandbox);
    if (failure) {
      await assert.rejects(() => withTransaction(f.sandbox.pgPool, client => ensure('quote', 'Supplier', {}, client)), new RegExp(`${failure} failed`));
      assert.ok(f.calls.includes('ROLLBACK'));
      assert.ok(!f.calls.includes('COMMIT'));
      assert.ok(!f.calls.includes('EMIT'));
      assert.equal(f.committed(), 0);
    } else {
      const result = await withTransaction(f.sandbox.pgPool, client => ensure('quote', 'Supplier', {}, client));
      assert.equal(result.created, true);
      assert.equal(result.eventId, 8);
      assert.ok(f.calls.indexOf('EVENT') < f.calls.indexOf('COMMIT'));
      assert.ok(f.calls.some(sql => sql.includes('INSERT INTO cotacao_v2_column_audit')));
      assert.ok(f.committed() > 0);
    }
    assert.equal(f.calls.filter(sql => sql === 'BEGIN').length, 1);
    assert.ok(!f.calls.includes('EMIT'));
    assert.match(f.calls[f.calls.indexOf('BEGIN') + 1], /pg_advisory_xact_lock/);
  });
}

test('internal distributor reuses existing column without event, audit or emission', async () => {
  const f = fixture('post', '/api/columns');
  f.sandbox.INTERNAL_CLIENT_ID = 'internal';
  f.sandbox.findDistributorColumnByName = columns => columns[0];
  const ensure = vm.runInContext(`${definition('ensureInternalDistributorColumn')}\nensureInternalDistributorColumn`, f.sandbox);
  const result = await withTransaction(f.sandbox.pgPool, client => ensure('quote', 'Supplier', {}, client));
  assert.equal(result.created, false);
  assert.equal(result.eventId, null);
  assert.equal(f.committed(), 0);
  assert.ok(!f.calls.includes('EVENT'));
  assert.ok(!f.calls.includes('EMIT'));
});
