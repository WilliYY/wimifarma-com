import assert from 'node:assert/strict';
import test from 'node:test';
import type { Pool } from 'pg';
import { parseStatement, compareStatement, type ReceiptRow } from './pix-statement.js';

const id = 'E00000000202611241500000000TST02';
const line = `24/11/2026;1.234,56;${id}`;
const receipt = {paid: '2026-11-24', cents: '123456', e2e: id.toLowerCase()};
function mockPool(rows: ReceiptRow[]) {
  return {query: async (sql: string, params: unknown[]) => {
    assert.match(sql.trim(), /^SELECT/);
    assert.match(sql, /media_ocr_auto/);
    assert.match(sql, /'created'/);
    assert.ok(!sql.includes(id));
    assert.ok(Array.isArray(params[0]));
    return {rows};
  }} as unknown as Pool;
}

test('conferência exige data válida, valor exato e identificador completo', () => {
  assert.deepEqual(parseStatement(line)[0].receipt, receipt);
  assert.deepEqual(parseStatement(line.replaceAll(';', '\t'))[0].receipt, receipt);
  for (const entry of [line.slice(0,-1), line.replace('24/', '31/'), line.replace('1.234,56','12.34'), line.replace('1.234,56','0,00'), line + ';extra']) {
    assert.equal(parseStatement(entry)[0].receipt, null);
  }
  assert.deepEqual(parseStatement((line + '\n').repeat(101)), []);
});
test('não reconcilia por coincidência de valor, não devolve o extrato nem duplica linhas', async () => {
  const lines = parseStatement([line, line.replace('TST02','TST03'), 'inválida'].join('\n'));
  assert.deepEqual(await compareStatement(mockPool([receipt]), lines), [
    {line: 1, status: 'confere'}, {line: 2, status: 'sem registro'}, {line: 3, status: 'inválida'},
  ]);
  for (const changed of [{cents:'123455'}, {paid:'2026-11-25'}]) {
    assert.equal((await compareStatement(mockPool([{...receipt,...changed}]), lines))[0].status, 'divergente');
  }
  assert.equal((await compareStatement(mockPool([receipt,receipt]), lines))[0].status, 'vários registros');
  assert.deepEqual((await compareStatement(mockPool([receipt]), parseStatement(line+'\n'+line))).map(r => r.status), ['repetida','repetida']);
});
