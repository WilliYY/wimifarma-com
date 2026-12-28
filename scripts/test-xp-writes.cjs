const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { randomUUID } = require('node:crypto');
const { test } = require('node:test');
const root = path.resolve(__dirname, '..');
const ts = require(path.join(root, 'apps/xp/node_modules/typescript'));
const source = fs.readFileSync(path.join(root, 'apps/xp/src/server.ts'), 'utf8');
const ast = ts.createSourceFile('server.ts', source, ts.ScriptTarget.Latest, true);
const names = ['auditPg', 'createSale', 'deleteSale', 'deactivateEmployee', 'syncCoreUsersFromXpEmployee', 'renderRecent'];
const functions = ast.statements.filter(node => ts.isFunctionDeclaration(node) && names.includes(node.name?.text));
assert.equal(functions.length, names.length);
const compiled = ts.transpileModule(functions.map(node => node.getText(ast)).join('\n'), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
}).outputText;

function harness(options = {}) {
  const calls = [];
  const state = { sales: [], audits: [], active: true };
  let before;
  const client = {
    async query(sql, args = []) {
      calls.push(sql);
      if (sql === 'BEGIN') before = structuredClone(state);
      if (sql === 'ROLLBACK') Object.assign(state, before);
      if (sql.includes('INSERT INTO xp_audit_events')) {
        if (options.auditFails) throw new Error('audit unavailable');
        state.audits.push(args);
      }
      if (sql.includes("WHERE source = 'manual_sale'")) {
        return { rows: state.sales.filter(sale => sale.token === args[0]) };
      }
      if (sql.includes('SELECT * FROM xp_employees')) {
        return { rows: state.active ? [{ id: '7', name: 'Employee', system_key: null }] : [] };
      }
      if (sql.includes('INSERT INTO xp_sales')) {
        const sale = { id: String(state.sales.length + 1), employee_id: args[0], sale_date: args[1],
          amount_cents: args[2], xp_points: args[3], note: args[4], created_by: args[5], token: args[6], deleted_at: null };
        state.sales.push(sale);
        return { rows: [sale] };
      }
      if (sql.includes('UPDATE xp_sales')) {
        const sale = state.sales.find(row => Number(row.id) === args[1] && !row.deleted_at
          && !sql.includes(`source IS DISTINCT FROM '${row.source}'`));
        if (sale) sale.deleted_at = 'cancelled';
        return { rows: sale ? [sale] : [] };
      }
      if (sql.includes('UPDATE xp_employees SET status')) state.active = false;
      if (sql.includes('UPDATE core_users u')) return { rows: [{ id: '7' }] };
      if (sql.includes('INSERT INTO core_user_audit_events') && options.coreAuditFails) throw new Error('core audit unavailable');
      return { rows: [] };
    },
    release() { calls.push('RELEASE'); },
  };
  const pool = {
    async connect() {
      if (options.connectFails) throw new Error('core unavailable');
      return client;
    },
    async query() { throw new Error('Write escaped transaction'); },
  };
  const context = vm.createContext({
    pgPool: pool, corePgPool: pool, SERVICE_NAME: 'xp', XP_ADMIN_SYSTEM_KEY: 'adm',
    cleanText: (value, length) => String(value ?? '').trim().slice(0, length),
    validateSaleDate: value => String(value), moneyToCents: value => Math.round(Number(value) * 100),
    salesToPoints: value => value / 100, centsToMoney: String, formatNumber: String,
    brDate: String, e: String, csrfField: () => '',
    console: { warn() {} },
  });
  vm.runInContext(compiled, context);
  return { context, calls, state };
}

test('task and punch rewards have an origin and cannot be cancelled as sales', async () => {
  for (const [origin, label] of [['home_task', 'Tarefa da Home'], ['ponto_punch', 'Ponto']]) {
    const { context, state } = harness();
    state.sales.push({ id: '1', source: origin, xp_points: 200 });
    const html = context.renderRecent({}, state.sales);
    assert.ok(html.includes(label));
    assert.doesNotMatch(html, /delete_sale/);
    await assert.rejects(context.deleteSale(1, 3), /nao encontrado/);
    assert.equal(state.sales[0].deleted_at, undefined);
    assert.equal(state.audits.length, 0);
  }
});

test('manual sale replay returns original sale and audit; changed payload is rejected', async () => {
  const { context, calls, state } = harness();
  const token = randomUUID();
  assert.equal(await context.createSale(7, '2026-12-23', '10', '', 3, token), 1);
  state.active = false;
  assert.equal(await context.createSale(7, '2026-12-23', '10', '', 3, token), 1);
  assert.equal(state.sales.length, 1);
  assert.equal(state.audits.length, 1);
  await assert.rejects(context.createSale(7, '2026-12-23', '11', '', 3, token), /outro lancamento/);
  assert.equal(calls.filter(sql => sql.includes('pg_advisory_xact_lock')).length, 3);
});

test('missing token and inactive employee never create sales', async () => {
  const { context, state } = harness();
  await assert.rejects(context.createSale(7, '2026-12-23', '10', '', 3, ''), /Formulario/);
  state.active = false;
  await assert.rejects(context.createSale(7, '2026-12-23', '10', '', 3, randomUUID()), /funcionario ativo/);
  assert.equal(state.sales.length, 0);
});

test('sale audit failure rolls back sale; retry succeeds once', async () => {
  const options = { auditFails: true };
  const { context, state, calls } = harness(options);
  const token = randomUUID();
  await assert.rejects(context.createSale(7, '2026-12-23', '10', '', 3, token), /audit unavailable/);
  assert.equal(state.sales.length, 0);
  assert.ok(calls.includes('ROLLBACK'));
  options.auditFails = false;
  await context.createSale(7, '2026-12-23', '10', '', 3, token);
  assert.equal(state.sales.length, 1);
});

test('cancel and deactivate audit failures roll back their changes', async () => {
  const { context, state } = harness({ auditFails: true });
  state.sales.push({ id: '1', deleted_at: null });
  await assert.rejects(context.deleteSale(1, 3), /audit unavailable/);
  assert.equal(state.sales[0].deleted_at, null);
  await assert.rejects(context.deactivateEmployee(7, 3), /audit unavailable/);
  assert.equal(state.active, true);
});

test('replay of cancelled manual sale cannot report a new successful launch', async () => {
  const { context, state } = harness();
  const token = randomUUID();
  await context.createSale(7, '2026-12-23', '10', '', 3, token);
  await context.deleteSale(1, 3);
  await assert.rejects(context.createSale(7, '2026-12-23', '10', '', 3, token), /ja foi cancelado/);
  assert.equal(state.sales.length, 1);
});

test('core synchronization audit failure rolls back and reports partial save', async () => {
  const { context, calls } = harness({ coreAuditFails: true });
  await assert.rejects(context.syncCoreUsersFromXpEmployee(7, 'Employee', 3), /Dados salvos no XP.*sincronizacao.*falhou/);
  assert.ok(calls.includes('ROLLBACK'));
  assert.ok(!calls.includes('COMMIT'));
  assert.equal(calls.at(-1), 'RELEASE');
});

test('core connection failure reports partial save', async () => {
  const { context } = harness({ connectFails: true });
  await assert.rejects(context.syncCoreUsersFromXpEmployee(7, 'Employee', 3), /Dados salvos no XP/);
});
