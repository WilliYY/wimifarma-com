import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const source = fs.readFileSync(new URL('./app.js', import.meta.url), 'utf8');
function load(context, names) {
  for (const name of names) {
    const begin = source.search(new RegExp('^  (?:async )?function ' + name + '\\(', 'm'));
    const end = source.slice(begin + 3).search(/^  (?:async )?function \w+\(/m);
    vm.runInContext(source.slice(begin, begin + 3 + end), context);
  }
}

function fixture({ filter = false, reply } = {}) {
  const batches = [];
  const saved = [];
  const state = {
    rows: [{ id: 'previous' }, { id: 'start' }],
    columns: [{ key: 'produto' }, { key: 'quantidade' }],
    activeCell: { rowId: 'start', columnKey: 'produto' },
    pendingBatchSaves: 0
  };
  let serial = 0;
  const context = vm.createContext({
    state, clientId: 'local', gridRows: () => state.rows,
    hasActiveViewFilter: () => filter,
    colByKey: key => state.columns.find(c => c.key === key),
    normalizePastedValue: (_, value) => value,
    status() {}, sortRowsByPosition() {}, updatePendingSaveStatus() {},
    rememberEventId() {}, appendRenderedRows() {}, rememberPasteValuesAction() {},
    async api(path, options) {
      assert.equal(path, '/api/rows');
      const { count } = JSON.parse(options.body);
      batches.push(count);
      const rows = Array.from({ length: Math.min(count, 200) }, () => ({ id: 'new-' + (++serial) }));
      return { rows: reply ? reply(rows, state, batches.length) : rows };
    },
    async saveCellsBatch(cells) { saved.push(...cells); }
  });
  load(context, ['coordsFor', 'parseClipboardMatrix', 'appendRows', 'pasteMatrix']);
  return { state, batches, saved, paste: context.pasteMatrix };
}

test('paste extends the sheet in confirmed batches and keeps the final row', async () => {
  const f = fixture();
  await f.paste(Array.from({ length: 412 }, (_, i) => 'Item ' + i).join('\n'));
  assert.deepEqual(f.batches, [200, 200, 11]);
  assert.equal(new Set(f.saved.map(cell => cell.rowId)).size, 412);
  assert.equal(f.saved.at(-1).value, 'Item 411');
  assert.equal(f.saved.at(-1).rowId, 'new-411');
  assert.equal(f.state.pendingBatchSaves, 0);
});

test('paste never writes into a row added by a different operator during expansion', async () => {
  const f = fixture({ reply(rows, state) {
    state.rows.unshift({ id: 'concurrent' });
    state.rows.push(rows[0]); // Socket can deliver the new row before the HTTP response.
    return rows;
  } });
  await f.paste('A\nB');
  assert.deepEqual(f.saved.map(cell => cell.rowId), ['start', 'new-1']);
  assert.equal(f.state.rows.filter(row => row.id === 'new-1').length, 1);
});

for (const type of ['short', 'duplicate', 'existing', 'removed']) {
  test('paste stops before writing values when rows are ' + type, async () => {
    const f = fixture({ reply(rows, state) {
      if (type === 'short') rows.pop();
      if (type === 'duplicate') rows[1] = rows[0];
      if (type === 'existing') rows[0] = state.rows[0];
      if (type === 'removed') state.rows.pop();
      return rows;
    } });
    await assert.rejects(f.paste('A\nB\nC'), /linhas/i);
    assert.equal(f.saved.length, 0);
    assert.equal(f.state.pendingBatchSaves, 0);
  });
}

test('overflow with a filter or beyond the last column never overwrites the last cell', async () => {
  const f = fixture({ filter: true });
  await assert.rejects(f.paste('A\nB'), /filtro/i);
  await assert.rejects(f.paste('A\tB\tC'), /colunas/i);
  assert.equal(f.saved.length, 0);
  assert.equal(f.batches.length, 0);
  await f.paste('A\tB');
  assert.deepEqual(f.saved.map(cell => cell.value), ['A', 'B']);
});

test('sheet measures a group before setting heights and cancels stale frames', () => {
  const frames = [];
  const calls = [];
  const inputs = Array.from({ length: 610 }, () => ({
    isConnected: true, value: 'item',
    style: { set height(value) { calls.push(value); } },
    get scrollHeight() { calls.push('measure'); return 56; }
  }));
  const context = vm.createContext({ window: { requestAnimationFrame: fn => frames.push(fn) } });
  load(context, ['autosizeInputs', 'autosizeInFrames']);
  const job = {};
  context.autosizeInFrames(inputs, job, () => assert.fail('cancelled job completed'));
  assert.ok(calls.lastIndexOf('auto') < calls.indexOf('measure'));
  assert.ok(calls.lastIndexOf('measure') < calls.indexOf('56px'));
  const firstFrame = calls.length;
  assert.ok(firstFrame > 3 && firstFrame < inputs.length * 3);
  job.cancelled = true;
  frames.shift()();
  assert.equal(calls.length, firstFrame);
  assert.equal(frames.length, 0);
});
