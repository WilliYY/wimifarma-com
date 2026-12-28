import assert from 'node:assert/strict';
import test from 'node:test';
import type { Pool } from 'pg';
import { openErrorHealth, pontoIssues, uncertainAudio } from './operational-health.js';

test('erros antigos continuam visíveis, erros recentes falham e alertas continuam destacados', () => {
  assert.equal(openErrorHealth(0, 0, 0).status, 'ok');
  assert.equal(openErrorHealth(2, 0, 0).status, 'warn');
  assert.match(openErrorHealth(5, 2, 0).detail, /Anteriores ainda abertos: 3/);
  assert.equal(openErrorHealth(5, 2, 1).status, 'fail');
});
test('diagnóstico das entregas do ponto apenas consulta e não retorna identidade', async () => {
  const pool = { query: async (sql: string) => {
    assert.match(sql.trim(), /^SELECT status/);
    assert.doesNotMatch(sql, /UPDATE |INSERT |DELETE |employee_id|recipient_id/);
    return { rows: [{ status: 'failed', count: '2' }, { status: 'uncertain', count: '1' }] };
  } } as unknown as Pool;
  const issues = await pontoIssues(pool);
  assert.deepEqual(issues.map(i => [i.type, i.severity, i.count]), [['ponto_failed', 'error', 2], ['ponto_uncertain', 'warn', 1]]);
});
test('transcrição parcial não autoriza ações mesmo sem duração conhecida', () => {
  for (const text of ['pix 30 [inaudível]', '[INAUDIBLE] confirmo', 'sangria [ininteligível] 50']) assert.ok(uncertainAudio(text));
  assert.equal(uncertainAudio('recebi pix de trinta reais na empresa'), false);
});
