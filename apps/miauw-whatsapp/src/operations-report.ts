import type { Pool } from 'pg';
import { pontoIssues } from './operational-health.js';

export const USAGE_SCHEMA = `CREATE TABLE IF NOT EXISTS miauw_whatsapp_daily_usage (
  day date NOT NULL,
  model text NOT NULL,
  operation text NOT NULL,
  calls bigint NOT NULL,
  input_tokens bigint NOT NULL,
  output_tokens bigint NOT NULL,
  PRIMARY KEY(day, model, operation)
)`;

// Aggregate only the counts actually returned by Gemini. Never log prompts or caller identity.
export async function countUsage(pool: Pool, model: string, operation: 'chat'|'audio'|'pix', usage: unknown) {
  if (!usage || typeof usage !== 'object') return;
  const { promptTokenCount: input, totalTokenCount: total } = usage as Record<string, unknown>;
  if (typeof input !== 'number' || typeof total !== 'number' || !Number.isSafeInteger(input) ||
    !Number.isSafeInteger(total) || input < 0 || total < input || total < 1) return;
  await pool.query(`INSERT INTO miauw_whatsapp_daily_usage AS u (day, model, operation, calls, input_tokens, output_tokens)
    VALUES ((now() AT TIME ZONE 'America/Sao_Paulo')::date, $1, $2, 1, $3, $4)
    ON CONFLICT (day, model, operation) DO UPDATE SET calls = u.calls + 1,
      input_tokens = u.input_tokens + excluded.input_tokens, output_tokens = u.output_tokens + excluded.output_tokens`,
    [model, operation, input, total - input]);
}

type Daily = { date: string; received: number; audio: number; pix: number; sent: number; latency: number | null; punches: number };
type Usage = { model: string; operation: string; calls: string; inputs: string; outputs: string };

export async function operationsReport(pool: Pool) {
  const [days, usage, issues] = await Promise.all([
    pool.query<Daily>(`WITH dates AS (
        SELECT ((now() AT TIME ZONE 'America/Sao_Paulo')::date - n) AS day FROM generate_series(0,6) n
      ), bounds AS (
        SELECT day, day::timestamp AT TIME ZONE 'America/Sao_Paulo' AS start_at,
          (day+1)::timestamp AT TIME ZONE 'America/Sao_Paulo' AS end_at FROM dates
      )
      SELECT to_char(b.day,'DD/MM') AS date, e.received, e.audio, e.pix, o.sent, o.latency, p.punches
      FROM bounds b
      CROSS JOIN LATERAL (
        SELECT count(*)::int AS received,
          count(*) FILTER (WHERE payload_summary->>'audio_transcribed' = 'true')::int AS audio,
          count(*) FILTER (WHERE payload_summary->>'pix_cnpj_manual_origin' = 'media_ocr_auto'
            AND payload_summary->>'pix_cnpj_manual_outcome' = 'created')::int AS pix
        FROM miauw_whatsapp_events WHERE created_at >= b.start_at AND created_at < b.end_at
          AND direction = 'inbound' AND status <> 'ignored'
      ) e
      CROSS JOIN LATERAL (
        SELECT count(*)::int AS sent, round(avg(reply_latency_ms))::int AS latency
          FROM miauw_whatsapp_outbox WHERE status='sent' AND sent_at >= b.start_at AND sent_at < b.end_at
      ) o
      CROSS JOIN LATERAL (
        SELECT count(*)::int AS punches FROM miauw_whatsapp_ponto_deliveries
          WHERE status='sent' AND updated_at >= b.start_at AND updated_at < b.end_at
      ) p ORDER BY b.day DESC`),
    pool.query<Usage>(`SELECT model, operation, sum(calls)::text AS calls, sum(input_tokens)::text AS inputs,
      sum(output_tokens)::text AS outputs FROM miauw_whatsapp_daily_usage
      WHERE day >= (now() AT TIME ZONE 'America/Sao_Paulo')::date - 6
      GROUP BY model, operation ORDER BY model, operation`),
    pontoIssues(pool),
  ]);
  return { days: days.rows, usage: usage.rows, issues };
}

export type OperationsReport = Awaited<ReturnType<typeof operationsReport>>;
