import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync(new URL('./app.js', import.meta.url), 'utf8');
function definition(name) {
  const start = source.search(new RegExp(`^  (?:async )?function ${name}\\(`, 'm'));
  const next = source.slice(start + 3).search(/^  (?:async )?function \w+\(/m);
  return source.slice(start, start + 3 + next);
}

function fixture(method, reply) {
  const calls = [];
  const applied = [];
  const history = [];
  let active = 0;
  let maxActive = 0;
  const sandbox = vm.createContext({
    state: { pendingBatchSaves: 0 }, clientId: 'local',
    normalizeColorValue: color => /^#[0-9a-f]{6}$/.test(color || '') ? color : '',
    historyStylesForTargets: targets => targets.map(target => ({ ...target, background: '#111111' })),
    styleHistoryAction: (before, after) => ({ before, after }),
    pushHistory: action => history.push(action),
    updatePendingSaveStatus() {}, status() {}, rememberEventId() {},
    applyRemoteStylesUpdated: styles => applied.push(...styles),
    applyRemoteStylesDeleted: keys => applied.push(...keys),
    async api(_path, options) {
      active += 1;
      maxActive = Math.max(maxActive, active);
      const body = JSON.parse(options.body);
      calls.push(body);
      await Promise.resolve();
      try {
        if (reply) return reply(body, calls.length);
        return method === 'PUT' ? { styles: body.styles, eventId: calls.length } : { styleKeys: body.targets.map(item => item.styleKey), eventId: calls.length };
      } finally { active -= 1; }
    }
  });
  for (const name of ['styleKeyForTarget', 'normalizeStyleRequest', 'saveStylesBatch', 'deleteStylesBatch']) vm.runInContext(definition(name), sandbox);
  const targets = Array.from({ length: 2501 }, (_, index) => ({ scope: 'cell', rowId: `row-${index}`, columnKey: 'produto', background: '#abcdef' }));
  return { calls, applied, history, state: sandbox.state, maxActive: () => maxActive, run: () => sandbox[method === 'PUT' ? 'saveStylesBatch' : 'deleteStylesBatch'](targets) };
}

for (const method of ['PUT', 'DELETE']) {
  test(`${method}: 2501 styles split into sequential complete batches, single undo history`, async () => {
    const f = fixture(method);
    const result = await f.run();
    assert.deepEqual(f.calls.map(body => (body.styles || body.targets).length), [1000, 1000, 501]);
    assert.equal(f.maxActive(), 1);
    assert.equal(result.length, 2501);
    assert.equal(f.applied.length, 2501);
    assert.equal(f.history.length, 1);
    assert.equal(f.history[0].before.length, 2501);
    assert.equal(f.state.pendingBatchSaves, 0);
  });

  for (const corrupt of ['missing', 'duplicate', 'wrong-key']) {
    test(`${method}: ${corrupt} ACK stops later batches and never marks targets applied`, async () => {
      const f = fixture(method, body => {
        const items = method === 'PUT' ? body.styles : body.targets.map(item => item.styleKey);
        const modified = items.slice();
        if (corrupt === 'missing') modified.pop();
        if (corrupt === 'duplicate') modified[1] = modified[0];
        if (corrupt === 'wrong-key') modified[1] = method === 'PUT' ? { ...modified[1], styleKey: 'unknown' } : 'unknown';
        return method === 'PUT' ? { styles: modified } : { styleKeys: modified };
      });
      await assert.rejects(f.run, /Confirmacao incompleta/);
      assert.equal(f.calls.length, 1);
      assert.equal(f.applied.length, 0);
      assert.equal(f.history.length, 0);
      assert.equal(f.state.pendingBatchSaves, 0);
    });
  }

  test(`${method}: later HTTP failure preserves acknowledged batch and its undo history`, async () => {
    const f = fixture(method, (body, index) => {
      if (index === 2) throw new Error('network unavailable');
      return method === 'PUT' ? { styles: body.styles } : { styleKeys: body.targets.map(item => item.styleKey) };
    });
    await assert.rejects(f.run, /network unavailable/);
    assert.equal(f.calls.length, 2);
    assert.equal(f.applied.length, 1000);
    assert.equal(f.history.length, 1);
    assert.equal(f.history[0].before.length, 1000);
    assert.equal(f.state.pendingBatchSaves, 0);
  });
}

test('PUT rejects ACK with altered style values', async () => {
  const f = fixture('PUT', body => ({ styles: body.styles.map(style => ({ ...style, background: '#000000' })) }));
  await assert.rejects(f.run, /Confirmacao incompleta/);
  assert.equal(f.applied.length, 0);
});
