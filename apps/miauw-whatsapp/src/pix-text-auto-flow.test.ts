import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { choosePreSemanticRoute } from './conversation-routing.js';
import { parseActivationPrefix } from './activation-prefix.js';
import { parseWhatsappPixEntry, formatPixCnpjCreateError } from './pix-cnpj-command.js';

const source = ts.createSourceFile('server.ts', readFileSync(new URL('../src/server.ts', import.meta.url), 'utf8'), ts.ScriptTarget.ESNext, true);
const functions = [
  'incomingPixEntry', 'requestWhatsappReply', 'registerWhatsappPixText', 'createPixCnpjFromWhatsapp',
  'formatPixCnpjRegisteredReply', 'pixCnpjFinanceiroObservation', 'moduleAllowed', 'allowedModuleKeys',
].map(name => {
  const fn = source.statements.find(s => ts.isFunctionDeclaration(s) && s.name?.text === name);
  assert.ok(fn, name);
  return fn.getText(source);
});
const compiled = ts.transpileModule(functions.join('\n'), { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
const queue = source.text.slice(source.text.indexOf('const automaticReceiptHandled ='), source.text.indexOf('const replyLatencyMs =', source.text.indexOf('const automaticReceiptHandled =')));
const dispatch = `async function dispatch(row) {
  const audioFailureReply = null, mediaFailureReply = null, incomingPixReceiptMedia = false;
  const senderModuleHashes = [], whatsappUserContext = { linked: true, id: 99, role: 'user' };
  let effectiveBodyText = row.body_text;
  ${queue}
  return reply;
}`;

function fixture(options: { enabled?: boolean; access?: boolean; status?: string; prefix?: boolean; forbidden?: boolean } = {}) {
  const posts: Record<string, unknown>[] = [];
  const saved = new Set<string>();
  const text = (value: unknown) => String(value || '');
  const { dispatch: route, parse, reply } = runInNewContext(compiled + '\n' + dispatch + '\n({ dispatch, parse: incomingPixEntry, reply: requestWhatsappReply })', {
    PIX_RECEIPT_AUTO_WIMIFARMA_ENABLED: true,
    maybeHandleReportDialogReply: () => ({ reason: 'pending_report' }),
    parseWhatsappPixEntry, choosePreSemanticRoute, formatPixCnpjCreateError,
    isAudioMessageType: (type: string) => type === 'audioMessage',
    isMissingPrefixHelpOnly: () => false, isPixReceiptGeneratedCommand: () => false,
    PREFIX: 'miauby', REQUIRE_PREFIX: options.prefix === true, ALLOW_COMMANDS_WITHOUT_PREFIX: true, parseActivationPrefix,
    CONFIRMED_ACTIONS_ENABLED: options.enabled !== false, INTERNAL_TOKEN: 'fixture',
    AGENT_INTERPRET_URL: 'mock', AGENT_INTERPRET_TIMEOUT_MS: 500,
    resolveSemanticMessage: async (message: string) => ({
      message, intent: 'registrar_pix_cnpj', status: options.status || 'resolved', clarification: 'Bloqueado',
    }),
    allowedModuleCardsForHashes: async () => options.access === false ? [] : [{ key: 'financeiro' }],
    forbiddenModuleReply: () => 'Sem acesso', mergeWhatsappEventSummaryByTrace: async () => {},
    FINANCEIRO_INTERNAL_BASE_URL: 'http://financeiro.invalid', internalPhpJsonHeaders: () => ({}),
    saoPauloTodayIso: () => '2026-12-29', saoPauloShortNowLabel: () => '29/12/2026',
    safeText: text, safeOutboundText: text, isRecord: (data: unknown) => Boolean(data), AbortSignal,
    fetch: async (url: string, request: { body: string }) => {
      assert.equal(url, 'http://financeiro.invalid/api/internal/lancamentos');
      if (options.forbidden) return { ok: false, status: 403, json: async () => ({ status: 'forbidden' }) };
      const data = JSON.parse(request.body);
      posts.push(data);
      const idempotent = saved.has(data.idempotency_key);
      saved.add(data.idempotency_key);
      return { ok: true, json: async () => ({ ok: true, id: saved.size, idempotent }) };
    },
  });
  async function run(body: string, trace = 'event-A', type = 'conversation', payload = {}) {
    const row = { message_type: type, payload_summary: payload, body_text: body };
    const entry = parse(row, body);
    return entry && reply(body, trace, '***', [], { linked: true, id: 99, role: 'farmacia' }, row, entry);
  }
  return { run, route, posts, saved };
}

test('a fila prioriza uma entrada recebida mesmo com um relatório pendente', async () => {
  const f = fixture();
  const row = { message_type: 'conversation', trace_id: 'queue-A', sender_phone_mask: '***', payload_summary: { pending_report_reply_context: true } };
  assert.equal((await f.route({ ...row, body_text: 'pix 38,00' })).reason, 'pix_cnpj_created');
  assert.equal((await f.route({ ...row, body_text: 'resumo de hoje' })).reason, 'pending_report');
  assert.equal(f.posts.length, 1);
});

test('Pix curto grava diretamente como Wimifarma, sem pedir nome ou confirmação', async () => {
  const f = fixture();
  for (const [index, [body, cents]] of ([
    ['pix 15,00', 1500], ['pix 38,00', 3800], ['Miauby PIX: R$ 20,50', 2050],
    ['recebi um pix de 30 reais', 3000], ['pix cnpj 28,90 Sueli', 2890],
    ['pix 1.234,56', 123456], ['pix 0,01', 1], ['pix 19.90', 1990],
    ['caiu um pix de 45', 4500], ['PIX 20 Wimifarma', 2000],
  ] as const).entries()) {
    const result = await f.run(body, 'event-' + index);
    assert.equal(result?.reason, 'pix_cnpj_created', body);
    assert.equal(result.confirmation, undefined);
    assert.match(result.text, /Wimifarma/);
    const post = f.posts[index];
    assert.equal(post.categoria, 'Pix CNPJ');
    assert.equal(post.amount_cents, cents, body);
    assert.equal(post.responsavel, 'Wimifarma');
    assert.equal(post.actor_user_id, 99);
    assert.equal(post.idempotency_key, 'whatsapp:pix-cnpj:event-' + index);
    assert.match(String(post.observacao), /Responsavel informado: Wimifarma/);
  }
});

test('áudio autorizado, retry do evento e duas entradas legítimas do mesmo valor', async () => {
  const f = fixture({ status: 'fallback' });
  const audio = () => f.run('Pix trinta e oito reais.', 'voice-A', 'audioMessage', { activation_prefix_from_audio: true });
  assert.equal((await audio()).reason, 'pix_cnpj_created');
  assert.equal(f.posts[0].amount_cents, 3800);
  assert.equal((await audio()).reason, 'pix_cnpj_duplicate');
  assert.equal((await f.run('pix 38,00', 'text-B')).reason, 'pix_cnpj_created');
  assert.equal(f.saved.size, 2);
});

test('recusa mídia, áudio não autorizado, perguntas, números ambíguos e Pix sem entrada efetiva', async () => {
  const f = fixture();
  for (const type of ['imageMessage', 'documentMessage', 'videoMessage', 'audioMessage']) {
    assert.equal(await f.run('pix 15,00', 'media', type), null);
  }
  for (const body of ['pix 0', 'pix 15,0000', 'pix -38', 'pix 15 e 38', 'pix 38?', 'pix 15 amanhã',
    'não recebi pix 15', 'pix cnpj 15 pendente', 'pix pessoal 15', 'paguei pix 15', 'pix 38 para Ana',
    'pix 15 agendado', 'pix 15 cancelado', 'pix estornado 38', 'pix cnpj 38 15', 'pix 14:30',
    'pix cnpj - 15', 'pix cnpj R$ - 15', 'pix cnpj 20 ou trinta reais', 'qual o pix cnpj de 15',
    'pix cnpj −15', 'pix cnpj 15 para pagar amanhã', 'criar tarefa sobre pix cnpj 15',
    'pix 11999999999', 'extrato pix cnpj 38', 'pix cnpj devolver 15', 'pix cnpj -15', 'pix cnpj 0']) {
    assert.notEqual((await f.run(body))?.reason, 'pix_cnpj_created', body);
  }
  assert.equal(f.posts.length, 0);
});

test('mantém permissões, exigência de prefixo e veto semântico antes da escrita', async () => {
  for (const options of [{ access: false }, { enabled: false }, { prefix: true }, { status: 'ambiguous' }, { status: 'blocked' }, { forbidden: true }]) {
    const f = fixture(options);
    const result = await f.run('pix 38,00');
    assert.notEqual(result?.reason, 'pix_cnpj_created');
    assert.equal(result?.confirmation, undefined);
    assert.equal(f.posts.length, 0);
  }
});
