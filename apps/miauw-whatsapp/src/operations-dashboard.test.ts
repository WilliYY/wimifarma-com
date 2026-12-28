import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

const source = readFileSync(new URL('../src/server.ts', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const handler = source.slice(source.indexOf("app.post(`${BASE_PATH}/pix/conferir`"), source.indexOf("app.post(`${BASE_PATH}/allowlist`"));
const functions = ['dashboardHandler','renderOperationsReport','htmlEscape','panelSummary'].map(name => {
  const start = source.search(new RegExp(`^(?:async )?function ${name}\\(`, 'm'));
  assert.ok(start >= 0, name);
  return source.slice(start, source.indexOf('\n}\n',start) + 2);
});
const compiled = ts.transpileModule([...functions,handler].join('\n'), {compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText;

function fixture(username: string | null, csrfValid = true) {
  const output = {status:200, body:'', queries:0, cache:''};
  const response = {
    status: (status:number) => { output.status=status; return response; },
    type: () => response, locals:{dashboardUser: username ? { username } : null}, send: (text:string) => { output.body=text; },
    set: (_key:string, value:string) => {output.cache=value; return response;},
  };
  const request = {query:{}, body:{statement:'private-input'}};
  const requireDashboardAuth = () => {};
  let submit: () => Promise<void> = async () => assert.fail('route missing');
  const ctx = {
    app:{post: (_path:string, auth:unknown, fn:Function) => {
      assert.equal(auth,requireDashboardAuth);
      submit = () => fn(request,response);
    }},
    BASE_PATH:'/miauw/whatsapp', pgPool:{}, requireDashboardAuth, dashboardCsrfValid: () => csrfValid,
    dashboardSummary: async () => ({}), dashboardCanManage: (user: {username:string} | null) =>
      user?.username === 'adm' || user?.username === 'admin',
    dashboardOverview: async () => ({}), renderDashboardGate: () => '',
    dashboardNotice: () => '', dashboardCsrfToken: () => 'token', renderDashboard: (...args: string[]) => args[3],
    operationsReport: async () => {
      output.queries++;
      return {days:[{received:3, sent:2, pix:1, latency:null, punches:0, audio:0}], issues:[],
        usage:[{model:'<tag>',operation:'chat',inputs:3,outputs:1,calls:1}]};
    },
    parseStatement: () => [], compareStatement: async () => {output.queries++; return [{line:1,status:'confere'}];},
  };
  const get = runInNewContext(compiled+'\ndashboardHandler',ctx);
  return { get: () => get(request,response), submit, output };
}
test('conferência e indicadores exigem adm da Home, sem aceitar perfil admin ou cookie isolado', async () => {
  for (const user of ['admin','ADM','colaborador',null]) {
    const f = fixture(user);
    await f.get();
    assert.equal(f.output.body, '');
    await f.submit();
    assert.equal(f.output.status,403);
    assert.equal(f.output.queries,0);
  }
  const bad = fixture('adm',false);
  await bad.submit();
  assert.equal(bad.output.status,403);
  assert.equal(bad.output.queries,0);
});
test('administrador recebe resultados sem divulgar entrada, sem HTML externo e sem cache', async () => {
  const f = fixture('adm');
  await f.submit();
  assert.equal(f.output.status,200);
  assert.equal(f.output.queries,2);
  assert.match(f.output.body,/1 de 1 conferem/);
  assert.match(f.output.body,/name="csrf" value="token"/);
  assert.doesNotMatch(f.output.body, /private-input|<tag>/);
  assert.equal(f.output.cache,'private, no-store');
});
