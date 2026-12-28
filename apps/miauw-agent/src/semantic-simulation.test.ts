import assert from 'node:assert/strict';
import test from 'node:test';
import { interpretSemanticCommand } from './semantic-command.js';

// Synthetic contracts. No network, phone numbers, credentials or production messages.
for (const channel of ['internal', 'whatsapp'] as const) {
  for (const amount of ['10', '15', '20', '22,30', '28,90', '42', '53,75', '87,10', '125', '350']) {
    test(`${channel} • Pix e caixa • ${amount}`, () => {
      const check = (message: string, status: string, canonical = '') => {
        const result = interpretSemanticCommand(message, { channel });
        assert.equal(result.status, status, message);
        assert.equal(result.canonical_message, canonical, message);
      };
      check(`recebi pix ${amount} na conta da empresa`, 'resolved', `pix cnpj ${amount}`);
      check(`SANGRIA ${amount}`, 'resolved', `sangria ${amount}`);
      check(`como registrar pix cnpj ${amount}?`, 'ambiguous');
      check(`recebi pix ${amount}`, 'ambiguous');
      check(`não faça sangria de ${amount}`, 'blocked');
      check(`não recebi pix cnpj ${amount}`, 'blocked');
      check(`recebi pix cnpj ${amount} na minha conta pessoal`, 'blocked');
      check(`recebi pix ${amount} na conta da farmacia mas estornou`, 'blocked');
      for (const state of ['agendado', 'pendente', 'cancelado', 'devolvido', 'recusado', 'em processamento', 'em análise', 'vai cair amanhã', 'será creditado', 'negado', 'aguardando', 'programado']) {
        check(`Pix ${state} de ${amount} no CNPJ`, 'blocked');
      }
    });
  }
  for (const question of ['quem tem o menor preço de vitamina c na cotação?', 'cotação de vitamina c', 'menor preço de vitamina c na cotação?']) {
    test(`${channel} • ${question}`, () => {
      const result = interpretSemanticCommand(question, { channel });
      assert.equal(result.status, 'resolved');
      assert.equal(result.intent, 'consultar_cotacao');
      assert.equal(result.risk, 'baixo');
      assert.equal(result.canonical_message, 'cotacao vitamina c');
    });
  }
}
