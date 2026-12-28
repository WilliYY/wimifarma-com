import assert from 'node:assert/strict';
import test from 'node:test';
import type { Pool } from 'pg';
import { countUsage, operationsReport } from './operations-report.js';

test('métricas excluem conteúdo e identidade, descartam contagens inconclusivas', async () => {
  const writes: unknown[] = [];
  const pool = { query: async (_q: string, params: unknown[]) => { writes.push(params); } } as unknown as Pool;
  for (const usage of [null, {}, {totalTokenCount: 1, promptTokenCount: 5}, {promptTokenCount: '6', totalTokenCount: 7}]) {
    await countUsage(pool, 'modelo', 'pix', usage);
  }
  await countUsage(pool, 'modelo', 'audio', { promptTokenCount: 20, totalTokenCount: 31, text: 'conteúdo privado' });
  assert.deepEqual(writes, [['modelo', 'audio', 20, 11]]);
});
test('painel de sete dias só lê agregados, sem remetente ou comprovante bruto', async () => {
  const pool = { query: async (q: string) => {
    assert.doesNotMatch(q, /\b(?:DELETE|INSERT|UPDATE|sender_phone_mask|body_text|raw_text)\b/i);
    return { rows: [] };
  } } as unknown as Pool;
  assert.deepEqual(await operationsReport(pool), { days: [], usage: [], issues: [] });
});
