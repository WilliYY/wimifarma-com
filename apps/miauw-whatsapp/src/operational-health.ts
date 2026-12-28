import type { Pool } from 'pg';

export function openErrorHealth(total: number, recent: number, recentErrors: number) {
  const historical = Math.max(0, total - recent);
  const status = recentErrors ? 'fail' as const : total ? 'warn' as const : 'ok' as const;
  return {
    status,
    detail: total
      ? `Em 24h: ${recentErrors} erro(s) e ${Math.max(0, recent - recentErrors)} aviso(s). Anteriores ainda abertos: ${historical}.`
      : 'Sem ocorrências abertas.',
  };
}

// A delivery in doubt must never be resent by a health check.
export async function pontoIssues(pool: Pool) {
  const { rows } = await pool.query<{ status: string; count: string }>(`
    SELECT status, COUNT(*)::text AS count
      FROM miauw_whatsapp_ponto_deliveries
     WHERE (status IN ('sending','retry') AND updated_at < now() - interval '10 minutes')
        OR (status IN ('failed','uncertain','blocked') AND updated_at >= now() - interval '24 hours')
     GROUP BY status ORDER BY status`);
  const labels: Record<string, string> = {
    failed: 'com falha', uncertain: 'sem confirmação de entrega', blocked: 'bloqueado(s)',
    sending: 'em envio há mais de 10 min', retry: 'aguardando nova tentativa há mais de 10 min',
  };
  return rows.map(({ status, count }) => ({
    type: `ponto_${status}`,
    severity: status === 'failed' ? 'error' as const : 'warn' as const,
    count: Number(count),
    detail: `${Number(count)} aviso(s) de ponto ${labels[status]}`,
  }));
}

export function uncertainAudio(value: string): boolean {
  return /\b(?:inaudivel|ininteligivel|incompreensivel|inaudible|unintelligible)\b/u
    .test(value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase());
}
