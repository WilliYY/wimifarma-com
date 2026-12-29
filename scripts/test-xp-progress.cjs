const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.resolve(__dirname, '..');
const ts = require(path.join(root, 'apps/xp/node_modules/typescript'));

// Load the actual functions without opening listeners or connecting to production databases.
function harness(service) {
  const source = fs.readFileSync(path.join(root, 'apps', service, 'src/server.ts'), 'utf8');
  const ast = ts.createSourceFile('server.ts', source, ts.ScriptTarget.Latest, true);
  const names = new Set(['requiredForNextLevel', 'progressFromTotal', 'linkedXpProfile', 'currentMonthBounds',
    'xpLinkForUser', 'linkedXpEmployeeId', 'listEmployees', 'monthContext', 'todayDate', 'levelTrackBounds',
    'numeric', 'cleanText', 'renderTrail', 'renderAvatar', 'employeeInitials', 'formatNumber', 'formatPercent',
    'summary', 'e', 'renderMain']);
  const code = ast.statements.filter(node => {
    if (ts.isFunctionDeclaration(node)) return names.has(node.name?.text);
    return ts.isVariableStatement(node) && /^const XP_(FIRST_LEVEL_REQUIREMENT|MAX_LEVEL|TRACK_\w+|ADMIN_SYSTEM_KEY) =/.test(node.getText(ast));
  }).map(node => node.getText(ast)).join('\n');
  const calls = [];
  const state = { link: '23', rows: [] };
  const xp = { async query(sql, args) { calls.push({ sql, args }); return { rows: state.rows }; } };
  const context = vm.createContext({
    Date: class extends Date {
      constructor(...args) { super(...(args.length ? args : ['2027-01-01T01:30:00Z'])); }
    },
    corePgPool: { async query(sql, args) {
      assert.match(sql, /FROM core_user_xp_links\s+WHERE user_id = \$1/);
      assert.deepEqual(Array.from(args), [7]);
      return { rows: state.link ? [{ xp_employee_id: state.link, xp_employee_name: 'Perfil' }] : [] };
    } },
    pgPool: xp, xpPgPool: xp, xpPhotoUrl: () => '', photoUrl: () => '',
    BASE_PATH: '/xp', managerCanManage: () => false,
  });
  vm.runInContext(ts.transpileModule(code, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText, context);
  return { context, state, calls };
}

const xp = harness('xp');
const users = harness('usuarios');
const asPlain = value => JSON.parse(JSON.stringify(value));

async function queries() {
  const trail = harness('xp');
  const fallback = harness('usuarios');
  await trail.context.listEmployees(trail.context.monthContext(null));
  await trail.context.linkedXpProfile(7);
  await fallback.context.linkedXpProfile(7);
  assert.deepEqual(asPlain(trail.calls[1]), asPlain(fallback.calls[0]));
  return trail.calls;
}

function previewTrail(first = 0, total = 243484) {
  const api = xp.context;
  const employees = [total, 4550].map((points, i) => ({
    id: i + 1, rank: i + 1, name: i ? 'Alex Teste' : 'Rafa Silva', month_amount_cents: 0,
    total_xp: points, month_xp: i ? 0 : 2600, progress: api.progressFromTotal(points),
  }));
  const [start, end] = api.levelTrackBounds([employees[0]], first);
  const trail = api.renderTrail(employees, '2026-12', 1, 1, start, end, 'preview');
  return api.renderMain({}, {}, { employees, context: { month: '2026-12' }, activeTab: 'trilha', trail });
}

if (process.argv.includes('--html')) {
  process.stdout.write(previewTrail(Number(process.argv[process.argv.indexOf('--html') + 1])));
} else if (process.argv.includes('--sql')) {
  // Pipe to psql -X -v ON_ERROR_STOP=1 on a disposable PostgreSQL database.
  queries().then(([list, card]) => {
    const bind = (query, id) => query.sql.replace(/\$(\d+)/g, (_, n) => {
      const value = n === '4' ? id : query.args[Number(n) - 1];
      assert.match(String(value), /^(?:adm|\d{4}-\d{2}-\d{2}|\d+)$/);
      return typeof value === 'number' ? String(value) : "'" + value + "'";
    });
    console.log(`BEGIN;
SET LOCAL search_path = pg_temp;
CREATE TEMP TABLE xp_employees (id bigint PRIMARY KEY, name text, status text,
  system_key text, deleted_at timestamptz, photo_path text, updated_at timestamptz);
CREATE TEMP TABLE xp_sales (employee_id bigint, amount_cents bigint, xp_points bigint,
  sale_date date, deleted_at timestamptz);
INSERT INTO xp_employees (id,name,status,system_key,deleted_at) VALUES
  (24,'Mesmo','ativo',NULL,NULL), (23,'Mesmo','ativo',NULL,NULL),
  (1,'ADM','ativo','adm',NULL), (25,'Inativo','inativo',NULL,NULL),
  (26,'Removido','ativo',NULL,now()), (27,'Sem XP','ativo',NULL,NULL);
INSERT INTO xp_sales VALUES
  (23,700,100,'2026-11-30',NULL), (23,0,200,'2026-12-31',NULL),
  (23,800,500,'2026-12-01',now()), (24,0,300,'2026-12-01',NULL),
  (1,0,300,'2026-12-03',NULL), (25,1000,900,'2026-12-01',NULL), (26,0,700,'2026-12-01',NULL);
CREATE TEMP TABLE trail AS ${bind(list)};
CREATE TEMP TABLE cards AS ${[1,23,24,25,26,27].map(id => '(' + bind(card, id) + ')').join(' UNION ALL ')};
DO $$
BEGIN
  IF (SELECT array_agg(id) FROM trail) IS DISTINCT FROM ARRAY[23,24,1,27]::bigint[]
    OR (SELECT array_agg(id ORDER BY rank::int) FROM cards) IS DISTINCT FROM ARRAY['23','24','1','27']
    OR NOT EXISTS (SELECT FROM trail WHERE id = 23 AND total_amount_cents = 700 AND month_amount_cents = 0 AND total_xp = 300 AND month_xp = 200)
    OR NOT EXISTS (SELECT FROM cards WHERE id = '23' AND total_xp = 300 AND month_xp = 200)
    OR NOT EXISTS (SELECT FROM cards WHERE id = '27' AND total_xp = 0 AND month_xp = 0)
  THEN RAISE EXCEPTION 'Divergência de posição, período ou XP entre trilha e cartão';
  END IF;
END $$;
ROLLBACK;`);
  });
} else {
  const { test } = require('node:test');
  test('the continuous map has 100 ordered goals, 5 regions and 20 distinct landmarks', () => {
    const html = previewTrail();
    const stops = [...html.matchAll(/data-xp-level="(\d+)" data-threshold="(\d+)"/g)];
    assert.equal(stops.length, 100);
    assert.equal((html.match(/data-xp-track/g) || []).length, 5);
    let threshold = 0;
    const marks = new Set();
    for (const [i, [, level, value]] of stops.entries()) {
      assert.equal(Number(level), i + 1);
      assert.equal(Number(value), threshold);
      assert.equal(xp.context.progressFromTotal(threshold).level, i + 1);
      threshold += xp.context.requiredForNextLevel(i + 1);
      const stop = html.slice(stops[i].index, html.indexOf('</button>', stops[i].index));
      const name = stop.match(/data-landmark="([^"]+)"/)?.[1];
      assert.equal(Boolean(name), (i + 1) % 5 === 0);
      if (name) {
        assert.ok(stop.includes('#m' + level + '"'));
        marks.add(name);
      }
    }
    assert.equal(marks.size, 20);
    assert.equal((html.match(/data-xp-motion/g) || []).length, 1);
    assert.equal((html.match(/class="xp-traveler"/g) || []).length, 5);
    for (const sprite of ['tesouros', 'marcos', 'viajantes']) {
      const svg = fs.readFileSync(path.join(root, 'site/xp/assets', sprite + '.svg'), 'utf8');
      const ids = new Set([...svg.matchAll(/<symbol id="([^"]+)"/g)].map(match => match[1]));
      const refs = [...html.matchAll(/assets\/(\w+)\.svg\?v=\d+#([\w-]+)/g)].filter(match => match[1] === sprite);
      assert.ok(refs.length > 0);
      if (sprite === 'viajantes') assert.equal(new Set(refs.map(ref => ref[2])).size, 5);
      for (const ref of refs) assert.ok(ids.has(ref[2]), 'Missing symbol ' + ref[2]);
    }
    assert.ok(html.includes('Coroa de campeão'));
    assert.ok(previewTrail(41).includes('data-xp-level="1"'));
    assert.ok(previewTrail(0, threshold - 1).includes('data-xp-level="100"'));
    assert.ok(previewTrail(0, threshold).includes('data-xp-level="101"'));
    assert.equal((previewTrail(101).match(/data-xp-level=/g) || []).length, 20);
    assert.equal((previewTrail(10000).match(/data-xp-level=/g) || []).length, 20);
  });

  test('thresholds reset the bar and never show 100% early on either profile route', () => {
    let start = 0;
    for (const [i, required] of [30000, 44000, 70994, 106854].entries()) {
      for (const { context } of [xp, users]) {
        const fresh = context.progressFromTotal(start);
        assert.equal(fresh.level, i + 1);
        assert.equal(fresh.percent, 0);
        assert.equal(fresh.required_xp, required);
        const almost = context.progressFromTotal(start + required - 1);
        assert.equal(almost.remaining_xp, 1);
        assert.equal(almost.percent, 99.99);
        assert.equal(context.progressFromTotal(start + required).level, i + 2);
      }
      start += required;
    }
    for (const { context } of [xp, users]) {
      assert.deepEqual(asPlain(context.progressFromTotal(243484)), {
        level: 4, next_level: 5, level_start_xp: 144994, next_level_total_xp: 251848, progress_xp: 98490,
        required_xp: 106854, percent: 92.17, remaining_xp: 8364, is_max: false,
      });
      for (const invalid of [-10, NaN, Infinity]) assert.equal(context.progressFromTotal(invalid).progress_xp, 0);
    }
  });

  test('maximum level is closed and the map stops at the last playable level', () => {
    const last = xp.context.progressFromTotal(Number.MAX_SAFE_INTEGER);
    assert.equal(last.is_max, true);
    assert.equal(last.level, 10000);
    assert.equal(last.next_level, last.level);
    assert.equal(last.remaining_xp, 0);
    assert.equal(last.percent, 100);
    assert.deepEqual(Array.from(xp.context.levelTrackBounds([{ progress: last }])), [9981, 10000]);
    assert.deepEqual(asPlain(users.context.progressFromTotal(last.level_start_xp)), asPlain(last));
    assert.equal(xp.context.progressFromTotal(last.level_start_xp - 1).level, 9999);
  });

  test('the card and trail share the São Paulo month, tie-breaker, and one aggregation each', async () => {
    assert.equal(xp.context.monthContext('invalid').month, '2026-12');
    assert.equal(xp.context.monthContext('2028-02').end, '2028-02-29');
    for (const { sql, args } of await queries()) {
      assert.deepEqual(Array.from(args).slice(0, 3), ['2026-12-01', '2026-12-31', 'adm']);
      assert.equal(sql.match(/FROM xp_sales/g).length, 1);
      assert.match(sql, /IS NOT DISTINCT FROM \$3\) ASC, e.name ASC, e.id ASC/);
      assert.match(sql, /WHERE e.status = 'ativo' AND e.deleted_at IS NULL/);
    }
  });

  test('profile follows the operator link only and an inactive or missing match stays empty', async () => {
    assert.equal(await xp.context.linkedXpEmployeeId(7), 23);
    for (const service of ['xp', 'usuarios']) {
      const { context, calls, state } = harness(service);
      for (const link of [null, '0', '-1', 'invalid']) {
        state.link = link;
        assert.equal(await context.linkedXpProfile(7), null);
      }
      assert.equal(calls.length, 0);
      state.link = '23';
      assert.equal(await context.linkedXpProfile(7), null);
      assert.equal(calls[0].args[3], 23);
      state.rows = [{ id: '23', name: 'Perfil', month_xp: '200', total_xp: '30000', rank: '1' }];
      const profile = await context.linkedXpProfile(7);
      assert.equal(profile.id, 23);
      assert.equal(profile.rank, 1);
      assert.equal(profile.month_xp, 200);
      assert.equal(profile.progress.level, 2);
    }
  });
}
