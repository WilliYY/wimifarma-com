import type { Pool } from 'pg';

// Only an explicit subscription enables delivery. Keep phone numbers and message text out of this log.
export const PONTO_ALERT_SCHEMA = `
  CREATE TABLE IF NOT EXISTS miauw_whatsapp_ponto_subscriptions (
    employee_id BIGINT PRIMARY KEY CHECK (employee_id > 0),
    recipient_id BIGINT NOT NULL CHECK (recipient_id > 0 AND recipient_id <> employee_id),
    contact_id UUID NOT NULL,
    enabled_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    enabled BOOLEAN NOT NULL DEFAULT TRUE
  );
  CREATE TABLE IF NOT EXISTS miauw_whatsapp_ponto_deliveries (
    punch_id BIGINT PRIMARY KEY,
    employee_id BIGINT NOT NULL,
    recipient_id BIGINT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('sending','sent','blocked','retry','failed','uncertain')),
    attempts SMALLINT NOT NULL DEFAULT 1,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
  );
  CREATE INDEX IF NOT EXISTS miauw_whatsapp_ponto_employee_idx
    ON miauw_whatsapp_ponto_deliveries (employee_id, punch_id DESC);
`;

type Subscription = {
  employee_id: string;
  recipient_id: string;
  contact_id: string;
  enabled_at: string;
  last_id: string;
};

type Punch = {
  id: string;
  is_open: boolean;
  local_time: string;
  employee: string;
  authorized: boolean;
};

export type PontoOutcome = 'sent' | 'blocked' | 'retry' | 'failed' | 'uncertain';
type Delivery = (recipientId: number, contactId: string, message: string) => Promise<PontoOutcome>;

export function pontoMessage(punch: Pick<Punch, 'employee' | 'is_open' | 'local_time'>): string {
  const name = punch.employee.trim().split(/\s+/)[0];
  return `🕒 Ponto · ${name}\n${punch.is_open ? 'Entrada' : 'Saída'} em ${punch.local_time}`;
}

// Real punches are already an append-only, per-user serialized log. Reading after commit
// keeps bridge outages out of the clock-in transaction and does not depend on the XP link.
export async function processPontoAlerts(bridge: Pool, core: Pool, deliver: Delivery): Promise<void> {
  // A crash after the provider accepted a message must not result in a duplicate.
  await bridge.query(`UPDATE miauw_whatsapp_ponto_deliveries SET status = 'uncertain', updated_at = clock_timestamp()
                       WHERE status = 'sending' AND updated_at < now() - interval '10 minutes'`);
  const subscriptions = await bridge.query<Subscription>(`
    SELECT s.employee_id::text, s.recipient_id::text, s.contact_id::text, s.enabled_at::text,
           COALESCE(last_done.punch_id, 0)::text AS last_id
      FROM miauw_whatsapp_ponto_subscriptions s
      LEFT JOIN LATERAL (
        SELECT punch_id FROM miauw_whatsapp_ponto_deliveries
         WHERE employee_id = s.employee_id AND status NOT IN ('retry','sending')
         ORDER BY punch_id DESC LIMIT 1
      ) last_done ON TRUE
     WHERE s.enabled`);
  for (const sub of subscriptions.rows) {
    const next = await core.query<Punch>(`
      SELECT p.id::text, p.is_open,
             to_char(p.punched_at AT TIME ZONE 'America/Sao_Paulo', 'DD/MM/YYYY "às" HH24:MI:SS') AS local_time,
             COALESCE(NULLIF(trim(u.display_name), ''), u.username) AS employee,
             u.active AND lower(trim(COALESCE(u.role, ''))) <> 'farmacia' AND EXISTS (
               SELECT 1 FROM core_users a JOIN core_user_whatsapp_links l ON l.user_id = a.id
                WHERE a.id = $4 AND a.active AND a.username_normalized = 'adm'
                  AND l.contact_id::text = $5 AND l.status = 'allowed' AND 'miauw' = ANY(l.module_keys)
             ) AS authorized
        FROM core_ponto_punches p JOIN core_users u ON u.id = p.user_id
       WHERE p.user_id = $1 AND p.id > $2 AND p.recorded_at >= $3::timestamptz
         AND p.actor_user_id IS NULL
         AND NOT EXISTS (SELECT 1 FROM core_ponto_undos undo WHERE undo.punch_id = p.id)
       ORDER BY p.id LIMIT 1`, [sub.employee_id, sub.last_id, sub.enabled_at, sub.recipient_id, sub.contact_id]);
    const punch = next.rows[0];
    if (!punch) continue;

    // Claim before calling the provider. Never automatically replay an ambiguous delivery.
    const claim = await bridge.query<{ attempts: number }>(`
      INSERT INTO miauw_whatsapp_ponto_deliveries AS d (punch_id, employee_id, recipient_id, status)
      SELECT $1, employee_id, recipient_id, 'sending'
        FROM miauw_whatsapp_ponto_subscriptions
       WHERE enabled AND employee_id = $2 AND recipient_id = $3 AND contact_id = $4 AND enabled_at = $5
      ON CONFLICT (punch_id) DO UPDATE SET status = 'sending', attempts = d.attempts + 1, updated_at = clock_timestamp()
       WHERE d.status = 'retry' AND d.recipient_id = EXCLUDED.recipient_id
         AND d.updated_at < now() - d.attempts * interval '30 seconds'
      RETURNING attempts`, [punch.id, sub.employee_id, sub.recipient_id, sub.contact_id, sub.enabled_at]);
    if (!claim.rowCount) continue;

    let outcome: PontoOutcome = 'blocked';
    const recipient = Number(sub.recipient_id);
    if (punch.authorized && Number.isSafeInteger(recipient) && recipient > 0) {
      try {
        outcome = await deliver(recipient, sub.contact_id, pontoMessage(punch));
      } catch {
        outcome = 'uncertain';
      }
    }
    if (outcome === 'retry' && claim.rows[0].attempts >= 5) outcome = 'failed';
    await bridge.query(`UPDATE miauw_whatsapp_ponto_deliveries SET status = $2, updated_at = clock_timestamp()
                         WHERE punch_id = $1 AND status IN ('sending','uncertain')`, [punch.id, outcome]);
  }
}
