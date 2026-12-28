import assert from 'node:assert/strict';
import test from 'node:test';

import { resolveCotacaoLookup } from './cotacao-lookup.js';

const lookup = { status: 'resolved' as const, intent: 'consultar_cotacao', module: 'cotacao', message: 'cotacao vitamina C' };
const options = { allowed: true, forbiddenText: 'Sem permissão.', baseUrl: 'http://cotacao.test/cotacao/', token: 'test', timeoutMs: 500 };
const row = { produto: 'Vitamina C 1g', quantidade: '2', ean: '0000000012345', ganhador: 'Fornecedor A' };

test('consulta o nome completo na API interna e retorna apenas dados relevantes da apresentação certa', async () => {
  const requests: string[] = [];
  const result = await resolveCotacaoLookup(lookup, {
    ...options,
    fetchImpl: async (input, init) => {
      const url = new URL(String(input));
      requests.push(url.pathname, url.searchParams.get('q') || '', url.searchParams.get('limit') || '',
        init?.method || '', new Headers(init?.headers).get('X-Internal-Token') || '', init?.redirect || '');
      return Response.json({ ok: true, items: [
        { ...row, produto: 'Vitamina D c/30', ganhador: 'Fornecedor B' },
        { ...row, produto: 'Vitamina Cálcio', ganhador: 'Fornecedor C' },
        { ...row, categoria: 'Anotação interna' },
      ] });
    },
  });
  assert.deepEqual(requests, ['/cotacao/api/internal/search', 'vitamina C', '20', 'GET', 'test', 'error']);
  assert.equal(result?.reason, 'cotacao_lookup');
  assert.match(result.text, /Vitamina C 1g\nEAN 0000000012345 · Qtd\. 2\nGanhador · Fornecedor A/);
  assert.doesNotMatch(result.text, /Vitamina D|Cálcio|Fornecedor B|Fornecedor C|Anotação/);
});

test('só consulta após resolução explícita e com o acesso à Cotação liberado', async () => {
  let calls = 0;
  const fetchImpl = async () => { calls++; return Response.json({ ok: true, items: [] }); };
  for (const status of ['ambiguous', 'blocked', 'none', 'fallback'] as const) {
    assert.equal(await resolveCotacaoLookup({ ...lookup, status }, { ...options, fetchImpl }), null);
  }
  assert.equal(await resolveCotacaoLookup({ ...lookup, intent: 'criar_cotacao_rapida' }, { ...options, fetchImpl }), null);
  assert.equal((await resolveCotacaoLookup(lookup, { ...options, allowed: false, fetchImpl }))?.text, options.forbiddenText);
  assert.equal((await resolveCotacaoLookup({ ...lookup, module: 'financeiro' }, { ...options, fetchImpl }))?.engine, 'blocked');
  assert.equal((await resolveCotacaoLookup(lookup, { ...options, token: '', fetchImpl }))?.reason, 'cotacao_lookup_unavailable');
  for (const message of ['cotacao', 'cotacao C', 'cotacao ' + 'a'.repeat(141)]) {
    assert.equal((await resolveCotacaoLookup({ ...lookup, message }, { ...options, fetchImpl }))?.reason, 'cotacao_lookup_query');
  }
  assert.equal(calls, 0);
});

test('confere EAN, preserva empate e sem vencedor e limita a resposta', async () => {
  const rows = [
    { ...row, ean: '0000000012346', ganhador: 'Outro' },
    { ...row, ganhador: 'Empate: A, B' },
    { ...row, ganhador: 'Sem vencedor' },
    ...Array.from({ length: 5 }, () => row),
  ];
  const result = await resolveCotacaoLookup({ ...lookup, message: 'cotacao EAN 0000000012345' }, {
    ...options, fetchImpl: async () => Response.json({ ok: true, items: rows }),
  });
  assert.equal(result?.reason, 'cotacao_lookup');
  assert.match(result.text, /Empate: A, B/);
  assert.match(result.text, /Sem vencedor/);
  assert.doesNotMatch(result.text, /Outro/);
  assert.equal(result.text.match(/Ganhador/gu)?.length, 5);
  assert.match(result.text, /refinar/);
});

test('ausência de correspondência e falha do serviço não inventam ganhador', async () => {
  for (const items of [[], [{ ...row, produto: 'Vitamina D' }]]) {
    const reply = await resolveCotacaoLookup(lookup, { ...options, fetchImpl: async () => Response.json({ ok: true, items }) });
    assert.equal(reply?.reason, 'cotacao_lookup_empty');
  }
  for (const response of [new Response('offline', { status: 503 }), new Response('invalid'), Response.json({ ok: true, items: [{ produto: 'Vitamina C' }] })]) {
    const reply = await resolveCotacaoLookup(lookup, { ...options, fetchImpl: async () => response });
    assert.equal(reply?.reason, 'cotacao_lookup_unavailable');
    assert.doesNotMatch(reply.text, /offline|invalid|Sem vencedor/);
  }
  let aborted = false;
  const timedOut = await resolveCotacaoLookup(lookup, {
    ...options, timeoutMs: 100,
    fetchImpl: async (_input, init) => new Promise((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => { aborted = true; reject(new Error('timeout')); });
    }),
  });
  assert.equal(aborted, true);
  assert.equal(timedOut?.reason, 'cotacao_lookup_unavailable');
});
