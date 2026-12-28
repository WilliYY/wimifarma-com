import type { Pool } from 'pg';

export type ReceiptRow = { e2e: string; paid: string; cents: string };
export type StatementLine = { line: number; receipt: ReceiptRow | null };
export type StatementResult = { line: number; status: 'inválida' | 'repetida' | 'sem registro' | 'divergente' | 'confere' | 'vários registros' };

export function parseStatement(text: string): StatementLine[] {
  if (!text || text.length > 8000) return [];
  const lines = text.trim().split(/\r?\n/u);
  if (lines.length > 100) return [];
  return lines.map((raw, index) => {
    const line = index + 1;
    const parts = raw.trim().split(/\s*(?:;|\t)\s*/u);
    if (parts.length !== 3) return { line, receipt: null };
    const [date, amount, id] = parts;
    const dateParts = /^(\d\d)\/(\d\d)\/(20\d\d)$/.exec(date);
    const money = /^(?:R\$\s*)?(\d{1,9}|\d{1,3}(?:\.\d{3}){1,2}),(\d\d)$/u.exec(amount);
    if (!dateParts || !money || !/^E\d{20}[a-z0-9]{11}$/i.test(id)) return { line, receipt: null };
    const paid = `${dateParts[3]}-${dateParts[2]}-${dateParts[1]}`;
    const dt = new Date(`${paid}T00:00:00Z`);
    const cents = Number(money[1].replace(/\./g, '')) * 100 + Number(money[2]);
    if (!Number.isFinite(dt.getTime()) || dt.toISOString().slice(0, 10) !== paid || cents <= 0) return { line, receipt: null };
    return { line, receipt: { e2e: id.toLowerCase(), cents: String(cents), paid } };
  });
}

// Check only the submitted credits. A match is evidence in the bridge, never a bank settlement.
export async function compareStatement(pool: Pool, lines: StatementLine[]): Promise<StatementResult[]> {
  const ids = lines.flatMap(l => l.receipt ? [l.receipt.e2e] : []);
  const matches = ids.length ? (await pool.query<ReceiptRow>(`
    SELECT lower(payload_summary->>'pix_receipt_end_to_end_id') AS e2e,
           payload_summary->>'pix_receipt_paid_date' AS paid,
           payload_summary->>'pix_cnpj_manual_amount_cents' AS cents
      FROM miauw_whatsapp_events
     WHERE created_at >= now() - interval '90 days'
       AND direction = 'inbound'
       AND payload_summary->>'pix_cnpj_manual_origin' = 'media_ocr_auto'
       AND payload_summary->>'pix_cnpj_manual_outcome' = 'created'
       AND lower(payload_summary->>'pix_receipt_end_to_end_id') = ANY($1::text[])`, [ids])).rows : [];
  return lines.map(({ line, receipt }) => {
    if (!receipt) return { line, status: 'inválida' };
    if (ids.indexOf(receipt.e2e) !== ids.lastIndexOf(receipt.e2e)) return { line, status: 'repetida' };
    const found = matches.filter(m => m.e2e === receipt.e2e);
    if (!found.length) return { line, status: 'sem registro' };
    if (found.length > 1) return { line, status: 'vários registros' };
    const [match] = found;
    return { line, status: match.cents === receipt.cents && match.paid === receipt.paid ? 'confere' : 'divergente' };
  });
}
