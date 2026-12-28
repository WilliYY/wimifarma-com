import { createHash } from 'node:crypto';

export type PixReceiptPaymentStatus = 'completed' | 'scheduled' | 'pending' | 'failed' | 'unknown';

export function normalizePixReceiptPaymentStatus(value: unknown): PixReceiptPaymentStatus {
  if (typeof value !== 'string') return 'unknown';
  const status = value.trim().toLowerCase();
  switch (status) {
    case 'completed':
    case 'scheduled':
    case 'pending':
    case 'failed':
      return status;
    default:
      return 'unknown';
  }
}

type ReceiptEvidence = {
  amount: number;
  endToEndId: string;
  autoEvidence: { paidDate: string };
};

function receiptText(raw: string): string {
  return raw.normalize('NFKD').replace(/[\u0300-\u036f\u200b-\u200f\u2060\ufeff]/g, '').toLowerCase();
}

// O texto só complementa a identidade quando há um E2E completo e rotulado.
// Valor, data e nome nunca identificam sozinhos uma transferência.
export function resolveReceiptEndToEndId(structured: string, rawText: string): string | null {
  const pattern = /\b(?:id(?:\s+(?:(?:da\s+)?transacao|(?:do\s+)?pix))?|e2e(?:\s*id)?|end[\s_-]*to[\s_-]*end(?:[\s_-]*id)?)\s*[:#-]?\s*(e\d{20}[a-z0-9]{11})\b/g;
  const ids = new Set(Array.from(receiptText(rawText).matchAll(pattern), match => match[1]));
  if (ids.size > 1) return null;
  const [printed] = ids;
  const recognized = structured.replace(/[^a-zA-Z0-9]+/g, '').toLowerCase();
  if (printed && recognized && printed !== recognized) return null;
  return printed || structured.trim();
}

function contradictsReceipt(text: string, evidence: ReceiptEvidence): boolean {
  // Apenas valores explicitamente rotulados em reais. Ignora saldo, tarifa e limite.
  const amount = /\bvalor(?:\s+(?:pago|enviado|transferido|do\s+pix|do\s+pagamento|da\s+transferencia|da\s+transacao))?\s*[:=-]?\s*r\$\s*(\d{1,3}(?:\.\d{3})+|\d+),(\d{2})(?!\d)/g;
  for (const match of text.matchAll(amount)) {
    const cents = Number(match[1].replace(/\./g, '')) * 100 + Number(match[2]);
    if (cents !== Math.round(evidence.amount * 100)) return true;
  }
  const date = /\bdata(?:\s+e\s+hora)?\s+(?:da\s+transferencia|do\s+pagamento|do\s+pix)\s*:?\s*(\d{2})\/(\d{2})\/(\d{4})\b/g;
  for (const match of text.matchAll(date)) {
    if (evidence.autoEvidence.paidDate && [match[3], match[2], match[1]].join('-') !== evidence.autoEvidence.paidDate) return true;
  }
  return resolveReceiptEndToEndId(evidence.endToEndId, text) === null;
}

export function canAutomaticallyRegisterPixReceipt(status: PixReceiptPaymentStatus, rawText: string, evidence?: ReceiptEvidence): boolean {
  if (status !== 'completed') return false;
  const normalized = receiptText(rawText);
  if (evidence && contradictsReceipt(normalized, evidence)) return false;
  const text = normalized
    // O OCR pode juntar o nome e o resultado do Pix em uma única linha.
    .replace(/^[ \t]*(?:recebedor|favorecido|destinatario|destino|para|pagador|nome(?: do (?:recebedor|favorecido|pagador))?)\s*:[^\r\n]*?(?=\b(?:status|situacao|resultado|transferencia|pagamento|pix|transacao|nao|aguardando)\b|$)/gm, '')
    .replace(/\bsem\s+agendamento\b/g, '')
    .replace(/\bnao\s+agendad[oa]\b/g, '')
    .replace(/\bagendamento\s*:\s*nao\b/g, '');
  const nonCompletedMarkers = [
    /\b(?:agendad[oa]s?|agendamento|pendentes?|estorn\w*|devolvid[oa]s?|cancelad[oa]s?|falh(?:a\w*|ou)|rejeitad[oa]s?|recusad[oa]s?)\b/,
    /\bem\s+(?:processamento|analise|andamento)\b|\bprocessando\b/,
    /\baguardando\s+(?:confirmacao|pagamento|processamento|efetivacao|autorizacao|aprovacao)\b/,
    /\bnao\s+(?:foi\s+possivel|conseguimos)\s+(?:concluir|efetuar|realizar|confirmar|processar|transferir|pagar)\b/,
    /\bnao\s+pode\s+ser\s+(?:efetivad[oa]|realizad[oa]|concluid[oa]|processad[oa])\b/,
    /\b(?:comprovante(?:\s+de)?|pix|pagamento|transferencia)\s+(?:simulacao|simulad[oa]|de\s+teste|fictici[oa])\b/,
    /\b(?:nao\s+(?:vale|serve)\s+como\s+comprovante|sem\s+valor\s+financeiro)\b/,
    /\bnao\s+(?:(?:foi|esta|e|houve)\s+)?(?:efetivad[oa]|efetuad[oa]|realizad[oa]|concluid[oa]|confirmad[oa]|processad[oa]|autorizad[oa]|pag[oa]|efetivacao|conclusao|confirmacao|realizacao|processamento|pagamento)\b/,
  ];
  return !nonCompletedMarkers.some((pattern) => pattern.test(text));
}

export function pixReceiptAutoIdempotencyKey(endToEndId: string, mediaHash: string): string {
  const identifier = endToEndId.trim().slice(0, 160).replace(/[^a-zA-Z0-9]+/g, '').toLowerCase();
  const fileHash = mediaHash.trim().toLowerCase();
  const source = identifier.length >= 16
    ? `e2e:${identifier.slice(0, 140)}`
    : /^[a-f0-9]{64}$/.test(fileHash) ? `file:${fileHash}` : '';
  return source ? `whatsapp:pix-media:${createHash('sha256').update(source).digest('hex')}` : '';
}
