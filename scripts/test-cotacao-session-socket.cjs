const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const root = path.resolve(__dirname, '..');
const ts = require(path.join(root, 'apps/cotacao/node_modules/typescript'));
const source = fs.readFileSync(path.join(root, 'apps/cotacao/src/server.js'), 'utf8');
const ast = ts.createSourceFile('server.js', source, ts.ScriptTarget.Latest, true);

function functions(names, dependencies) {
  const code = ast.statements.filter(node => ts.isFunctionDeclaration(node) && names.includes(node.name?.text))
    .map(node => node.getText(ast)).join('\n');
  return vm.runInNewContext(`${code}\n({${names.join(',')}})`, dependencies);
}

function sessionHarness() {
  let homeUser = null;
  let permitted = true;
  const first = { id: 1, username: 'first', role: 'user' };
  const second = { id: 2, username: 'second', role: 'user' };
  const helpers = functions(['hasHomeSsoCookie', 'regenerateWithUser', 'ensureSessionUser', 'authorizedSocketUser'], {
    crypto, userByHomeSso: async () => homeUser,
    authorizedCoreSessionUser: async user => permitted ? user : null,
  });
  function request(origin = 'home', cookie = false) {
    const req = { headers: { cookie: cookie ? 'WFHOME_SSO=fictitious' : '' }, regenerations: 0, reloads: 0 };
    req.session = {
      user: first, authenticationSource: origin, csrfToken: 'old-token', returnTo: '/cotacao/history',
      regenerate(callback) { req.regenerations++; req.session = {}; callback(); },
      reload(callback) { req.reloads++; callback(); },
    };
    return req;
  }
  return { ...helpers, first, second, request, setHome(user) { homeUser = user; }, deny() { permitted = false; } };
}

test('Cotacao: origem direta preservada; Home, legado e SSO invalido perdem identidade e CSRF', async () => {
  const auth = sessionHarness();
  for (const origin of ['home', undefined]) {
    for (const cookie of [false, true]) {
      const req = auth.request(origin, cookie);
      if (origin === undefined) delete req.session.authenticationSource;
      assert.equal(await auth.ensureSessionUser(req), null);
      assert.equal(req.session.user, undefined);
      assert.equal(req.session.csrfToken, undefined);
    }
  }
  assert.equal((await auth.ensureSessionUser(auth.request('direct'))).id, 1);
  assert.equal(await auth.ensureSessionUser(auth.request('direct', true)), null);
  auth.deny();
  assert.equal(await auth.ensureSessionUser(auth.request('direct')), null);
});

test('Cotacao: Home troca operador, regenera sessao e adota sessao direta do mesmo operador', async () => {
  const auth = sessionHarness();
  auth.setHome(auth.second);
  const req = auth.request('home', true);
  assert.equal((await auth.ensureSessionUser(req)).id, 2);
  assert.equal(req.regenerations, 1);
  assert.notEqual(req.session.csrfToken, 'old-token');
  assert.equal(req.session.authenticationSource, 'home');
  assert.equal(req.session.returnTo, '/cotacao/history');
  auth.setHome(auth.first);
  const direct = auth.request('direct', true);
  await auth.ensureSessionUser(direct);
  assert.equal(direct.session.authenticationSource, 'home');
  direct.headers.cookie = '';
  auth.setHome(null);
  assert.equal(await auth.ensureSessionUser(direct), null);
});

test('Cotacao: socket recarrega sessao, rejeita troca e expiracao sem regenerar identidade', async () => {
  const auth = sessionHarness();
  const req = auth.request('direct');
  const socket = { request: req, user: auth.first };
  assert.equal((await auth.authorizedSocketUser(socket)).id, 1);
  assert.equal(req.reloads, 1);
  req.headers.cookie = 'WFHOME_SSO=fictitious';
  auth.setHome(auth.second);
  assert.equal(await auth.authorizedSocketUser(socket), null);
  assert.equal(req.regenerations, 0);
  auth.setHome(auth.first);
  req.session.reload = callback => { delete req.session.user; callback(); };
  assert.equal(await auth.authorizedSocketUser(socket), null);
  req.session.reload = callback => callback(new Error('expired session'));
  await assert.rejects(auth.authorizedSocketUser(socket), /expired session/);
});

test('Cotacao: endpoint de sessao apenas verifica e CSRF anterior nao autoriza operador novo', async () => {
  const auth = sessionHarness();
  let handler;
  const node = ast.statements.find(node => ts.isExpressionStatement(node) && ts.isCallExpression(node.expression)
    && node.expression.expression.getText(ast) === 'app.get'
    && node.expression.arguments[0]?.getText(ast).includes('/api/session'));
  vm.runInNewContext(node.getText(ast), {
    app: { get(_path, callback) { handler = callback; } }, BASE_PATH: '/cotacao',
    asyncRoute: callback => callback, ensureSessionUser: auth.ensureSessionUser,
  });
  const req = auth.request('direct');
  req.get = name => name.toLowerCase() === 'x-csrf-token' ? 'old-token' : req.headers.cookie;
  const res = { code: 200, setHeader() {}, status(code) { this.code = code; return this; }, json(body) { this.body = body; return this; } };
  await handler(req, res);
  assert.equal(res.body.userId, 1);
  assert.equal(res.body.csrfValid, true);
  assert.equal(req.regenerations, 0);
  req.headers.cookie = 'WFHOME_SSO=fictitious';
  auth.setHome(auth.second);
  await handler(req, res);
  assert.equal(res.code, 401);
  assert.equal(req.regenerations, 0);
  await auth.ensureSessionUser(req);
  assert.equal(req.session.user.id, 2);
  assert.notEqual(req.session.csrfToken, 'old-token');
  const { verifyCsrf } = functions(['verifyCsrf'], {});
  let executed = false;
  req.body = { csrf_token: 'old-token' };
  verifyCsrf(req, res, () => { executed = true; });
  assert.equal(res.code, 403);
  assert.equal(executed, false);
});

test('Cotacao: rotas reais de celula e lote barram escrita da aba anterior apos troca na Home', async () => {
  for (const route of ['/api/cells`', '/api/cells/batch`']) {
    const auth = sessionHarness();
    auth.setHome(auth.second);
    const req = auth.request('home', true);
    req.get = name => name.toLowerCase() === 'x-csrf-token' ? 'old-token' : req.headers.cookie;
    let handlers;
    let writes = 0;
    const guards = functions(['requireApiAuth', 'verifyCsrf'], { ensureSessionUser: auth.ensureSessionUser });
    const node = ast.statements.find(node => ts.isExpressionStatement(node) && ts.isCallExpression(node.expression)
      && node.expression.expression.getText(ast) === 'app.patch'
      && node.expression.arguments[0]?.getText(ast).endsWith(route));
    assert.ok(node, route);
    let finish;
    const done = new Promise(resolve => { finish = resolve; });
    vm.runInNewContext(node.getText(ast), {
      app: { patch(_path, ...callbacks) { handlers = callbacks; } }, BASE_PATH: '/cotacao', ...guards,
      asyncRoute: () => () => { writes++; finish(); },
    });
    const res = { code: 200, status(code) { this.code = code; return this; }, json() { finish(); return this; } };
    let index = 0;
    const next = error => { if (error) throw error; handlers[index++]?.(req, res, next); };
    next();
    await done;
    assert.equal(req.session.user.id, 2);
    assert.equal(res.code, 403);
    assert.equal(writes, 0);
  }
});

function socketHarness() {
  let connect;
  let middleware;
  let interval;
  let cleared = false;
  let now = 0;
  let allowed = true;
  let calls = 0;
  let failPresence = false;
  let failDelete = false;
  const errors = [];
  const writes = [];
  const deleted = [];
  const handlers = {};
  const user = { id: 1, username: 'fictitious' };
  const io = { on(_event, callback) { connect = callback; }, use(callback) { middleware = callback; },
    to() { return { emit() {} }; } };
  const nodes = ast.statements.filter(node => ts.isExpressionStatement(node) && ts.isCallExpression(node.expression)
    && ['io.on', 'io.use'].includes(node.expression.expression.getText(ast)));
  const context = {
    io, Promise, Date: { now: () => now },
    setInterval(callback) { interval = callback; return { unref() {} }; }, clearInterval() { cleared = true; },
    console: { error(...args) { errors.push(args); } },
    async authorizedSocketUser() { calls++; return allowed ? user : null; },
    async updatePresence(socket, payload) {
      if (failPresence) throw new Error('simulated Redis failure');
      writes.push({ quoteId: socket.quoteId, payload });
    },
    redis: { async del(key) { if (failDelete) throw new Error('simulated delete failure'); deleted.push(key); } },
    activePresence: async () => [],
  };
  vm.runInNewContext(nodes.map(node => node.getText(ast)).join('\n'), context);
  const socket = { user, request: {}, disconnected: false, rooms: [],
    on(name, callback) { handlers[name] = callback; },
    join(room) { this.rooms.push(room); }, leave(room) { this.rooms = this.rooms.filter(item => item !== room); },
    disconnect() { this.disconnected = true; handlers.disconnect?.(); },
  };
  connect(socket);
  return { socket, writes, deleted, errors, handlers,
    emit: (event, payload) => handlers[event](payload),
    handshake: () => new Promise(resolve => middleware(socket, resolve)),
    tick() { now += 6000; }, interval: () => interval(), deny() { allowed = false; },
    failPresence() { failPresence = true; }, failDelete() { failDelete = true; },
    get calls() { return calls; }, get cleared() { return cleared; },
  };
}

test('Cotacao: handshake recusa acesso revogado', async () => {
  const h = socketHarness();
  h.deny();
  assert.equal((await h.handshake()).message, 'unauthorized');
});

test('Cotacao: join/presenca ignoram payload invalido; eventos agrupam verificacao', async () => {
  const h = socketHarness();
  for (const payload of [undefined, null, 'invalid', [], {}, { quoteId: {}, clientId: 'tab' },
    { quoteId: 'quote', clientId: {} }, { quoteId: 'bad:room', clientId: 'tab' }]) {
    await h.emit('join', payload);
  }
  assert.equal(h.writes.length, 0);
  await h.emit('join', { quoteId: 'quote-1', clientId: 'tab-1' });
  for (const payload of [null, [], 'invalid', { rowId: {} }, { columnKey: [] }, { filter: 'invalid' }]) {
    await h.emit('presence:update', payload);
  }
  assert.equal(h.writes.length, 1);
  await Promise.all(Array.from({ length: 20 }, () => h.emit('presence:update', { rowId: 'row-1', filter: {} })));
  assert.equal(h.calls, 1);
  assert.equal(h.writes.length, 21);
  await h.emit('join', { quoteId: 'quote-2', clientId: 'tab-1' });
  assert.deepEqual(h.socket.rooms, ['quote:quote-2']);
  assert.equal(h.deleted[0], 'cotacao:presence:quote-1:tab-1');
});

test('Cotacao: falha Redis e disconnect tratados; fila continua sem rejeicao solta', async () => {
  const h = socketHarness();
  h.failPresence();
  await h.emit('join', { quoteId: 'quote-1', clientId: 'tab-1' });
  await h.emit('presence:update', {});
  assert.equal(h.errors.length, 2);
  h.failDelete();
  h.handlers.disconnect();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(h.errors.length, 3);
  assert.equal(h.cleared, true);
});

test('Cotacao: evento apos janela revalida e desconecta sessao revogada; timer tambem', async () => {
  const h = socketHarness();
  await h.emit('join', { quoteId: 'quote-1', clientId: 'tab-1' });
  h.tick();
  h.deny();
  await h.emit('presence:update', {});
  assert.equal(h.calls, 2);
  assert.equal(h.socket.disconnected, true);
  assert.equal(h.writes.length, 1);
  const idle = socketHarness();
  idle.deny();
  idle.interval();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(idle.socket.disconnected, true);
});
