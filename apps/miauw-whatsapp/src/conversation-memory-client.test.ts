import assert from 'node:assert/strict';
import test from 'node:test';

import { applyConversationMemoryEffect, resolveConversationMemory } from './conversation-memory-client.js';

const identity = { channel: 'whatsapp' as const, userId: '42', conversationId: 'phone-hash', sessionId: 'whatsapp' };
const summary = { version: 1, channel: identity.channel, userId: identity.userId, currentTopic: 'encomendas' };
const options = { ...identity, url: 'http://agent.test', token: 'test', timeoutMs: 500, persistentState: null };

test('returns the structured resolver result from the shared agent', async () => {
  const result = await resolveConversationMemory('o segundo', {
    url: 'http://agent.test/miauw/agent/conversation/resolve',
    token: 'secret',
    timeoutMs: 500,
    channel: 'whatsapp',
    userId: '42',
    conversationId: 'phone-hash',
    sessionId: 'whatsapp',
    state: { ...identity, active: true, revision: 3 },
    persistentState: summary,
    fetchImpl: async (_input, init) => {
      const payload = JSON.parse(String(init?.body || '{}'));
      assert.equal(payload.message, 'o segundo');
      assert.equal(payload.user_id, '42');
      assert.equal(payload.state.revision, 3);
      assert.equal(payload.persistent_state.currentTopic, 'encomendas');
      return new Response(JSON.stringify({
        ok: true,
        result: {
          status: 'selected',
          reason: 'recent_entity_selected',
          message: 'Miauby encomendas da Maria',
          reply: '',
          state: { ...identity, active: true, revision: 4 },
          persistentState: summary,
          selectedEntity: { id: 'row-2', type: 'encomenda', label: 'Maria' },
          pendingAction: null,
        },
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    },
  });

  assert.equal(result.ok, true);
  assert.equal(result.result?.status, 'selected');
  assert.equal(result.result?.selectedEntity?.id, 'row-2');
  assert.equal(result.result?.persistentState?.currentTopic, 'encomendas');
});

test('fails closed when the shared resolver is unavailable', async () => {
  const result = await resolveConversationMemory('sim', {
    url: 'http://agent.test/miauw/agent/conversation/resolve',
    token: 'secret',
    timeoutMs: 100,
    channel: 'internal',
    userId: '7',
    conversationId: '12',
    sessionId: 'abc',
    state: null,
    persistentState: null,
    fetchImpl: async () => {
      throw new Error('offline');
    },
  });

  assert.equal(result.ok, false);
  assert.equal(result.error, 'conversation_resolver_unavailable');
  assert.equal(result.result, null);
});

test('applies structured entities through the shared agent', async () => {
  const result = await applyConversationMemoryEffect({
    topic: 'encomendas',
    recentEntities: [{ id: 'row-7', type: 'encomenda', label: 'Maria' }],
  }, {
    url: 'http://agent.test/miauw/agent/conversation/effect',
    token: 'secret',
    timeoutMs: 500,
    channel: 'whatsapp',
    userId: '42',
    conversationId: 'phone-hash',
    sessionId: 'whatsapp',
    state: { ...identity, active: true, revision: 2 },
    persistentState: null,
    fetchImpl: async () => new Response(JSON.stringify({
      ok: true,
      state: { ...identity, active: true, revision: 3, recentEntities: [{ id: 'row-7' }] },
      persistent_state: summary,
    }), { status: 200, headers: { 'Content-Type': 'application/json' } }),
  });

  assert.equal(result.ok, true);
  assert.deepEqual(result.state?.recentEntities, [{ id: 'row-7' }]);
  assert.equal(result.persistentState?.currentTopic, 'encomendas');
});

test('does not forward or accept memory from a different owner, channel, conversation or session', async () => {
  for (const mismatch of [{ userId: '99' }, { channel: 'internal' }, { conversationId: 'other' }, { sessionId: 'other' }]) {
    const state = { ...identity, ...mismatch };
    const forwarded: unknown[] = [];
    const resolution = await resolveConversationMemory('sim', {
      ...options, state, persistentState: { ...summary, userId: '99' },
      fetchImpl: async (_input, init) => {
        const payload = JSON.parse(String(init?.body));
        forwarded.push(payload.state, payload.persistent_state);
        return Response.json({ ok: true, result: { status: 'reply', state, reply: 'outra conversa' } });
      },
    });
    assert.deepEqual(forwarded, [null, null]);
    assert.equal(resolution.result, null);
    let calls = 0;
    const fetchImpl = async () => {
      calls++;
      return Response.json({ ok: true, state, persistent_state: summary });
    };
    assert.equal((await applyConversationMemoryEffect({ topic: 'encomendas' }, { ...options, state, fetchImpl })).ok, false);
    assert.equal(calls, 0);
    assert.equal((await applyConversationMemoryEffect({ topic: 'encomendas' }, { ...options, state: identity, fetchImpl })).ok, false);
    assert.equal(calls, 1);
  }
});

test('rejects a crossed summary and never carries a pending decision across sessions', async () => {
  for (const extra of [{ userId: '99' }, { channel: 'internal' }, { pendingAction: { id: 'old' } }, { pendingSelection: {} }]) {
    const persistentState = { ...summary, ...extra };
    const response = await resolveConversationMemory('oi', {
      ...options, state: identity,
      fetchImpl: async () => Response.json({ ok: true, result: { status: 'reply', state: identity, persistentState } }),
    });
    assert.equal(response.result, null);
    const effect = await applyConversationMemoryEffect({ topic: 'encomendas' }, {
      ...options, state: identity,
      fetchImpl: async () => Response.json({ ok: true, state: identity, persistent_state: persistentState }),
    });
    assert.equal(effect.ok, false);
  }
});
