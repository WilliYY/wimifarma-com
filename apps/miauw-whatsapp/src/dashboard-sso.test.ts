import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

const source = readFileSync(new URL('../src/server.ts', import.meta.url), 'utf8');
const server = ts.createSourceFile('server.ts', source, ts.ScriptTarget.ESNext, true);
const names = [
  'safeText', 'timingSafeStringEqual', 'cookieValue', 'normalizeCoreUsername',
  'homeSsoUsername', 'dashboardUserByHomeSso', 'dashboardCanManage', 'dashboardUserCanAccess',
  'dashboardCsrfToken', 'dashboardCsrfValid', 'requireDashboardAuth', 'requireDashboardWrite',
  'dashboardFaviconLink', 'dashboardHomeAction', 'dashboardLogoutForm', 'renderDashboardGate',
  'htmlEscape', 'dashboardOverview', 'dashboardHandler',
];
const methods = names.map(name => {
  const fn = server.statements.find(s => ts.isFunctionDeclaration(s) && s.name?.text === name);
  assert.ok(fn, name);
  return fn.getText(server);
});
const routes = source.slice(source.indexOf('app.get(`${BASE_PATH}/login`'), source.indexOf('app.post(`${BASE_PATH}/webhook`'));
const compiled = ts.transpileModule([...methods, routes].join('\n'), {compilerOptions: {target: ts.ScriptTarget.ES2022}}).outputText;

const base = '/miauw/whatsapp';
const manager = 'WFHOME_SSO=manager';
const reader = 'WFHOME_SSO=reader';

function fixture() {
  const registry = new Map<string, Function[]>();
  const register = (method:string) => (path:string, ...handlers:Function[]) => registry.set(method+' '+path, handlers);
  const hooks = { allowed:true, active:true, offline:false, brokenDatabase:false, sessions:0, privateReads:0, writes:0 };
  const ctx = {
    app:{get:register('GET'),post:register('POST')}, BASE_PATH:base, DASHBOARD_CSRF_KEY:crypto.randomBytes(32),
    HOME_SSO_TIMEOUT_MS:1000, HOME_SSO_INTERNAL_URL:'http://home.test/', MODULE_KEY:'miauw_whatsapp',
    crypto, clearTimeout, setTimeout, AbortController, ENABLED:true,
    fetch:async (_url:string, options:{headers:{cookie:string};redirect:string})=>{
      hooks.sessions++;
      assert.equal(options.redirect,'error');
      const cookie = options.headers.cookie;
      assert.match(cookie,/^WFHOME_SSO=[a-z]+$/);
      if (hooks.offline) return {ok:false, status:503};
      if (cookie==='WFHOME_SSO=expired') return {ok:false, status:401};
      const username = cookie===reader ? 'reader' : 'manager';
      return {ok:true,status:200,json:async()=>({ok:true, username})};
    },
    corePgPool:{query:async (sql:string, params:string[])=>{
      if (sql.includes('FROM core_users')) {
        assert.match(sql,/active = true/);
        return {rows: hooks.active ? [{id:'17',username:params[0],role:params[0]==='manager'?'admin':'user'}] : []};
      }
      assert.equal(params[1],'miauw_whatsapp');
      return {rows:[{can_access:hooks.allowed}]};
    }},
    pgPool:{query:async (sql:string)=>{
      if (hooks.brokenDatabase) throw new Error('internal-database-detail');
      assert.doesNotMatch(sql,/body_text|phone|payload_summary/);
      return {rows:[{received:5,sent:3,waiting:1}]};
    }},
    dashboardSummary:async()=>{hooks.privateReads++;return {status:{private:true}};},
    dashboardNotice:()=>'', renderDashboard:(_summary:unknown, csrf:string)=>csrf,
    resolveErrorLog:async()=>{hooks.writes++;},
  };
  runInNewContext(compiled,ctx);
  async function request(method:string,path:string,cookie='',csrf='') {
    const output = {status:200, body:'', cache:'', destination:''};
    const req = {method, query:{}, body:{csrf},get:(name:string)=>name==='cookie'?cookie:''};
    const res = {
      locals:{}, set:(key:string,value:string)=>{if(key==='Cache-Control')output.cache=value;return res;},
      type:()=>res, status:(code:number)=>{output.status=code;return res;},
      send:(text:string)=>{output.body=text;}, json:(data:unknown)=>{output.body=JSON.stringify(data);},
      redirect:(code:number,to:string)=>{output.status=code;output.destination=to;},
    };
    const handlers = registry.get(method+' '+base+path);
    assert.ok(handlers,path);
    for (const handler of handlers) {
      let proceed=false;
      await handler(req,res,()=>{proceed=true;});
      if (!proceed) break;
    }
    return output;
  }
  return {hooks,request};
}

test('credenciais locais e cookie legado não liberam painel ou status sem sessão da Home', async()=>{
  const {request,hooks}=fixture();
  for (const path of ['/','/status']) {
    const result=await request('GET',path,'MIAUW_WHATSAPP_DASH=old');
    assert.equal(result.status,401);
    assert.doesNotMatch(result.body,/password|internal-database-detail/);
    assert.match(result.cache,/no-store/);
  }
  assert.equal(hooks.sessions,0);
  assert.equal((await request('GET','/login')).destination,'/');
  assert.equal((await request('POST','/login')).destination,'/');
  assert.equal((await request('GET','/login',manager)).destination,base);
  assert.equal((await request('GET','/status','WFHOME_SSO=expired')).status,401);
  hooks.offline=true;
  assert.equal((await request('GET','/',manager)).status,503);
  assert.equal(hooks.privateReads,0);
});

test('colaborador autorizado só recebe contagens e a permissão é revalidada a cada acesso', async()=>{
  const {request,hooks}=fixture();
  const page=await request('GET','/',reader+'; MIAUW_WHATSAPP_DASH=old');
  assert.equal(page.status,200);
  assert.match(page.body,/5 recebidas/);
  const csrf=page.body.match(/name="csrf" value="([^"]+)"/)?.[1];
  assert.ok(csrf);
  const status=await request('GET','/status',reader);
  assert.deepEqual(JSON.parse(status.body),{ok:true,enabled:true,received_24h:5,sent_24h:3,waiting:1});
  for (const path of ['/allowlist','/allowlist/allow','/allowlist/block','/allowlist/update','/automations/toggle','/errors/resolve','/pix/conferir']) {
    assert.equal((await request('POST',path,reader,csrf)).status,403,path);
  }
  assert.equal(hooks.writes,0);
  assert.equal(hooks.privateReads,0);
  hooks.allowed=false;
  assert.equal((await request('GET','/status',reader)).status,403);
  hooks.active=false;
  assert.equal((await request('GET','/',manager)).status,401);
});

test('CSRF assina a sessão atual da Home e conta revalidada, inclusive ao sair', async()=>{
  const {request,hooks}=fixture();
  const {body:csrf}=await request('GET','/',manager);
  assert.ok(csrf);
  assert.equal((await request('POST','/errors/resolve','WFHOME_SSO=renewed',csrf)).status,303);
  assert.equal(hooks.writes,0);
  assert.equal((await request('POST','/errors/resolve',manager,csrf)).status,303);
  assert.equal(hooks.writes,1);
  assert.equal((await request('POST','/logout',manager)).status,403);
  assert.equal((await request('POST','/logout',manager,csrf)).destination,'/?sair=1');
  assert.equal((await request('POST','/pix/conferir',manager,csrf)).status,403);
  assert.equal(hooks.privateReads,1);
});

test('health público só mostra disponibilidade, inclusive na falha de banco', async()=>{
  const {request,hooks}=fixture();
  const up=await request('GET','/health');
  assert.deepEqual(JSON.parse(up.body),{ok:true});
  hooks.brokenDatabase=true;
  const down=await request('GET','/health');
  assert.equal(down.status,503);
  assert.deepEqual(JSON.parse(down.body),{ok:false});
  assert.equal(hooks.sessions,0);
});
