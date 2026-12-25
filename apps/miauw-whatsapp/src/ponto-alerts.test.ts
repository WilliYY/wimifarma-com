import assert from 'node:assert/strict';
import test from 'node:test';
import type { Pool } from 'pg';
import { pontoMessage, processPontoAlerts, type PontoOutcome } from './ponto-alerts.js';

const subscription = {
  employee_id: '22',
  recipient_id: '11',
  contact_id: '00000000-0000-4000-8000-000000000011',
  enabled_at: '2026-12-25T10:00:00.000Z',
  last_id: '0',
};
const punch = {
  id: '31',
  is_open: true,
  local_time: '25/12/2026 às 08:04:09',
  employee: 'Colaborador Exemplo',
  authorized: true,
};

type Options = {
  subscriptions?: typeof subscription[];
  nextPunch?: typeof punch | null;
  claimAttempts?: number | null;
  initialStatus?: PontoOutcome | 'sending';
  coreError?: Error;
  claimError?: Error;
};

function doubles(options: Options = {}) {
  const queries: { text: string; values: unknown[] }[] = [];
  const coreQueries: { text: string; values: unknown[] }[] = [];
  const outcomes: PontoOutcome[] = [];
  let status: PontoOutcome | 'sending' | undefined = options.initialStatus;
  let claims = 0;
  const bridge = {
    async query(text: string, values: unknown[] = []) {
      queries.push({ text, values });
      if (/SELECT s\.employee_id/.test(text)) {
        const rows = options.subscriptions ?? [subscription];
        return { rows, rowCount: rows.length };
      }
      if (/INSERT INTO miauw_whatsapp_ponto_deliveries/.test(text)) {
        if (options.claimError) throw options.claimError;
        assert.deepEqual(values, [punch.id, subscription.employee_id, subscription.recipient_id,
          subscription.contact_id, subscription.enabled_at]);
        if (options.claimAttempts === null || (status !== undefined && status !== 'retry')) {
          return { rows: [], rowCount: 0 };
        }
        status = 'sending';
        claims++;
        return { rows: [{ attempts: options.claimAttempts ?? 1 }], rowCount: 1 };
      }
      if (/UPDATE miauw_whatsapp_ponto_deliveries/.test(text) && values.length === 2) {
        assert.equal(values[0], punch.id);
        assert.equal(status, 'sending');
        assert.ok(['sent', 'blocked', 'retry', 'failed', 'uncertain'].includes(String(values[1])));
        status = values[1] as PontoOutcome;
        outcomes.push(status);
        return { rows: [], rowCount: 1 };
      }
      // A recovery sweep may mark interrupted reservations without attempting delivery.
      if (/UPDATE miauw_whatsapp_ponto_deliveries/.test(text)
          && /uncertain/.test(text) && /sending/.test(text)) {
        if (status === 'sending') status = 'uncertain';
        return { rows: [], rowCount: 0 };
      }
      assert.fail(`Unexpected bridge query: ${text}`);
    },
  } as unknown as Pool;
  const core = {
    async query(text: string, values: unknown[] = []) {
      coreQueries.push({ text, values });
      if (options.coreError) throw options.coreError;
      assert.match(text, /FROM core_ponto_punches p/);
      const row = options.nextPunch === undefined ? punch : options.nextPunch;
      return { rows: row === null ? [] : [row], rowCount: row === null ? 0 : 1 };
    },
  } as unknown as Pool;
  return { bridge, core, queries, coreQueries, outcomes, claims: () => claims, status: () => status };
}

test('mensagem identifica entrada e saída com o horário local fornecido pelo core', () => {
  assert.equal(pontoMessage({ ...punch, employee: '  Colaborador   Exemplo ' }),
    '🕒 Ponto · Colaborador\nEntrada em 25/12/2026 às 08:04:09');
  assert.equal(pontoMessage({ ...punch, is_open: false }),
    '🕒 Ponto · Colaborador\nSaída em 25/12/2026 às 08:04:09');
});

test('envia somente ao usuário e contato da assinatura e confirma a mesma batida', async () => {
  const state = doubles();
  const deliveries: unknown[][] = [];
  await processPontoAlerts(state.bridge, state.core, async (...args) => {
    assert.equal(state.status(), 'sending', 'a reserva precisa existir antes do transporte');
    deliveries.push(args);
    return 'sent';
  });
  assert.deepEqual(deliveries, [[11, subscription.contact_id, pontoMessage(punch)]]);
  assert.deepEqual(state.coreQueries[0].values, ['22', '0', subscription.enabled_at, '11', subscription.contact_id]);
  assert.deepEqual(state.outcomes, ['sent']);
  assert.equal(state.claims(), 1);
});

test('sem assinatura ou sem nova batida não chama o transporte nem cria reserva', async () => {
  for (const options of [{ subscriptions: [] }, { nextPunch: null }]) {
    const state = doubles(options);
    await processPontoAlerts(state.bridge, state.core, async () => assert.fail('não há aviso a enviar'));
    assert.equal(state.claims(), 0);
    assert.deepEqual(state.outcomes, []);
    if ('subscriptions' in options) assert.equal(state.coreQueries.length, 0);
  }
});

test('permissão revogada bloqueia a batida sem tentar outro destinatário', async () => {
  const state = doubles({ nextPunch: { ...punch, authorized: false } });
  await processPontoAlerts(state.bridge, state.core, async () => assert.fail('destinatário não autorizado'));
  assert.deepEqual(state.outcomes, ['blocked']);
  assert.equal(state.claims(), 1);
});

test('ID de destinatário inválido não chega ao transporte', async () => {
  for (const recipient_id of ['0', '-1', '1.5', 'NaN', '9007199254740992']) {
    const state = doubles({ subscriptions: [{ ...subscription, recipient_id }], claimAttempts: null });
    // The SQL claim must bind the actual subscription, even when a corrupt ID cannot be claimed.
    const bridge = {
      query: async (text: string, values: unknown[] = []) => {
        if (/INSERT INTO miauw_whatsapp_ponto_deliveries/.test(text)) {
          assert.equal(values[2], recipient_id);
          return { rows: [{ attempts: 1 }], rowCount: 1 };
        }
        if (/UPDATE miauw_whatsapp_ponto_deliveries/.test(text) && values.length === 2) {
          assert.deepEqual(values, [punch.id, 'blocked']);
          return { rows: [], rowCount: 1 };
        }
        return state.bridge.query(text, values);
      },
    } as unknown as Pool;
    await processPontoAlerts(bridge, state.core, async () => assert.fail(`ID inválido ${recipient_id}`));
  }
});

test('reserva concorrente recusada nunca chama o transporte', async () => {
  const state = doubles({ claimAttempts: null });
  await processPontoAlerts(state.bridge, state.core, async () => assert.fail('outro worker reservou a batida'));
  assert.equal(state.claims(), 0);
  assert.deepEqual(state.outcomes, []);
});

test('batida já enviada, bloqueada ou com entrega ambígua não é repetida', async () => {
  for (const initialStatus of ['sent', 'blocked', 'failed', 'uncertain', 'sending'] as const) {
    const state = doubles({ initialStatus });
    await processPontoAlerts(state.bridge, state.core, async () => assert.fail(`não repetir ${initialStatus}`));
    assert.equal(state.claims(), 0);
    assert.deepEqual(state.outcomes, []);
  }
  const state = doubles();
  let calls = 0;
  const deliver = async (): Promise<PontoOutcome> => { calls++; return 'sent'; };
  await processPontoAlerts(state.bridge, state.core, deliver);
  await processPontoAlerts(state.bridge, state.core, deliver);
  assert.equal(calls, 1);
});

test('erro ambíguo do transporte é terminal e não provoca reenvio automático', async () => {
  const state = doubles();
  let calls = 0;
  const deliver = async (): Promise<PontoOutcome> => { calls++; throw new Error('transport_timeout'); };
  await processPontoAlerts(state.bridge, state.core, deliver);
  await processPontoAlerts(state.bridge, state.core, deliver);
  assert.equal(calls, 1);
  assert.deepEqual(state.outcomes, ['uncertain']);
});

test('retry permitido termina em failed na quinta tentativa', async () => {
  for (const attempts of [1, 4, 5, 6]) {
    const state = doubles({ initialStatus: 'retry', claimAttempts: attempts });
    await processPontoAlerts(state.bridge, state.core, async () => 'retry');
    assert.deepEqual(state.outcomes, [attempts < 5 ? 'retry' : 'failed']);
    assert.equal(state.claims(), 1);
  }
});

test('falha de consulta ou reserva impede qualquer chamada ao transporte', async () => {
  for (const options of [{ coreError: new Error('core_unavailable') }, { claimError: new Error('bridge_unavailable') }]) {
    const state = doubles(options);
    await assert.rejects(processPontoAlerts(state.bridge, state.core, async () => assert.fail('falha antes da entrega')), /unavailable/);
    assert.deepEqual(state.outcomes, []);
  }
});
