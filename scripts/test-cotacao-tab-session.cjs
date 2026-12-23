const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const root = path.resolve(__dirname, '..');
const ts = require(path.join(root, 'apps/cotacao/node_modules/typescript'));
const source = fs.readFileSync(path.join(root, 'apps/cotacao/public/app.js'), 'utf8');
const ast = ts.createSourceFile('app.js', source, ts.ScriptTarget.Latest, true);
const declarations = new Map();
function visit(node) {
  if (ts.isFunctionDeclaration(node)) declarations.set(node.name?.text, node.getText(ast));
  ts.forEachChild(node, visit);
}
visit(ast);

function fixture() {
  const events = {};
  const intervals = [];
  const statuses = [];
  const state = { quote: { id: 'quote' }, unsavedCellDrafts: new Map() };
  const body = { children: [], appendChild(child) { this.children.push(child); } };
  const socket = { on() {}, removeAllListeners() {}, disconnect() { this.disconnected = true; } };
  let calls = 0;
  let code = 200;
  let data = { ok: true, userId: 1, csrfValid: true };
  let fetchFailure = false;
  function element(tag) {
    return { tag, children: [], appendChild(child) { this.children.push(child); },
      addEventListener() {}, showModal() { this.open = true; } };
  }
  const context = {
    state, config: { user: { id: 1 } }, basePath: '/cotacao', csrf: 'original-token', AbortController, FormData,
    async fetch(_url, options) {
      calls++;
      assert.equal(options.headers['X-CSRF-Token'], 'original-token');
      if (fetchFailure) throw new Error('network unavailable');
      return { status: code, ok: code === 200, json: async () => data };
    },
    window: { setTimeout, clearTimeout, setInterval(callback, delay) { intervals.push({ callback, delay }); return intervals.length; },
      clearInterval() {}, addEventListener(name, callback) { events['window:' + name] = callback; }, io: () => socket },
    document: { body, createElement: element, getElementById: () => null, visibilityState: 'visible',
      addEventListener(name, callback) { events[name] = callback; } },
    clearEditAutosaveTimer(editing) { editing.autosaveTimer = null; },
    hasDirtyActiveEdit: () => true,
    rememberUnsavedDraft(rowId, columnKey, value) { state.unsavedCellDrafts.set(rowId, { rowId, columnKey, value }); },
    updateDraftRecoveryPanel() {}, status: message => statuses.push(message),
    updatePresence() {}, hasPendingSaves: () => false, syncEvents: async () => {}, console,
  };
  vm.createContext(context);
  vm.runInContext(['api', 'invalidateTabSession', 'checkTabSession', 'socketConnect'].map(name => declarations.get(name)).join('\n'), context);
  return { context, state, socket, events, intervals, statuses, body,
    get calls() { return calls; }, response(status, body) { code = status; data = body; fetchFailure = false; }, fail() { fetchFailure = true; } };
}

test('Cotacao: heartbeat usa HTTP com cookie atual, agrupa chamadas e nao altera o token da aba', async () => {
  const h = fixture();
  const results = await Promise.all(Array.from({ length: 20 }, () => h.context.checkTabSession()));
  assert.equal(results.every(Boolean), true);
  assert.equal(h.calls, 1);
  assert.equal(h.state.sessionInvalid, undefined);
  assert.equal(h.context.csrf, 'original-token');
});

test('Cotacao: troca/expiracao bloqueia API e socket; editor e rascunhos ficam disponiveis para copia', async () => {
  for (const [code, data] of [[401, {}], [200, { ok: true, userId: 2, csrfValid: true }],
    [200, { ok: true, userId: 1, csrfValid: false }]]) {
    const h = fixture();
    h.state.socket = h.socket;
    const input = { value: 'Rascunho sem gravar', readOnly: false };
    h.state.editing = { input, rowId: 'row', columnKey: 'produto', originalValue: 'Original', autosaveTimer: 9 };
    h.response(code, data);
    assert.equal(await h.context.checkTabSession(), false);
    assert.equal(h.state.sessionInvalid, true);
    assert.equal(h.socket.disconnected, true);
    assert.equal(h.state.socket, null);
    assert.equal(input.value, 'Rascunho sem gravar');
    assert.equal(input.readOnly, true);
    assert.equal(h.state.unsavedCellDrafts.get('row').value, 'Rascunho sem gravar');
    assert.equal(h.body.children[0].open, true);
    assert.equal(h.body.children[0].children.some(child => child.id === 'draftRecoveryPanel'), true);
    await assert.rejects(h.context.api('/api/cells', { method: 'PATCH', body: '{}' }), /sessao mudou/);
    assert.equal(h.calls, 1);
    h.context.socketConnect();
    assert.equal(h.state.socket, null);
  }
});

test('Cotacao: falhas transitorias nao afirmam troca de usuario nem apagam rascunhos', async () => {
  const h = fixture();
  h.fail();
  assert.equal(await h.context.checkTabSession(), false);
  assert.equal(h.state.sessionInvalid, undefined);
  h.response(503, {});
  assert.equal(await h.context.checkTabSession(), false);
  assert.equal(h.state.sessionInvalid, undefined);
});

test('Cotacao: conexão interrompida só é retomada após confirmar a mesma sessão', async () => {
  const h = fixture();
  let connections = 0;
  Object.assign(h.socket, { disconnected: true, active: false, connect() { connections++; } });
  h.context.socketConnect();
  h.response(503, {});
  await h.events['window:online']();
  assert.equal(connections, 0);
  h.response(200, { ok: true, userId: 1, csrfValid: true });
  await h.intervals[0].callback();
  assert.equal(connections, 1);
  h.socket.active = true;
  await h.events['window:focus']();
  assert.equal(connections, 1);
  h.socket.active = false;
  h.response(401, {});
  await h.events.visibilitychange();
  assert.equal(connections, 1);
  assert.equal(h.state.sessionInvalid, true);
  assert.equal(h.body.children[0].children.at(-1).target, '_blank');
});

test('Cotacao: foco e retorno a aba verificam identidade; heartbeat de 30s so opera visivel', async () => {
  const h = fixture();
  h.context.socketConnect();
  assert.equal(h.intervals[0].delay, 30000);
  h.context.document.visibilityState = 'hidden';
  h.intervals[0].callback();
  assert.equal(h.calls, 0);
  h.context.document.visibilityState = 'visible';
  h.events.visibilitychange();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(h.calls, 1);
  h.events['window:focus']();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(h.calls, 2);
  h.intervals[0].callback();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(h.calls, 3);
});
