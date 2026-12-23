<?php
declare(strict_types=1);

// Enqueue with the original Ponto transaction; never contact XP before COMMIT.
function wf_ponto_xp_enqueue(PDO $core, int $punchId, int $actorId): void
{
    if (!$core->inTransaction()) {
        throw new LogicException('A fila XP exige a transacao da batida.');
    }
    $statement = $core->prepare('INSERT INTO core_ponto_xp_outbox (punch_id, actor_user_id)
        SELECT punch.id, :actor FROM core_ponto_punches punch WHERE punch.id = :punch
          AND NOT EXISTS (SELECT 1 FROM core_ponto_undos undo WHERE undo.punch_id = punch.id)
        ON CONFLICT (punch_id) DO NOTHING');
    $statement->execute(['actor' => $actorId, 'punch' => $punchId]);
    // Undo only reopens an existing reward: historical punches remain untouched.
    $statement = $core->prepare('UPDATE core_ponto_xp_outbox SET actor_user_id = :actor,
        synced_at = NULL, next_attempt_at = clock_timestamp(), last_error = NULL
        WHERE punch_id = :punch AND EXISTS (SELECT 1 FROM core_ponto_undos undo WHERE undo.punch_id = :undone)');
    $statement->execute(['actor' => $actorId, 'punch' => $punchId, 'undone' => $punchId]);
}

function wf_ponto_xp_connection(): PDO
{
    $host = getenv('PONTO_XP_PG_HOST') ?: 'wimifarma-xp-db';
    $port = getenv('PONTO_XP_PG_PORT') ?: '5432';
    $database = getenv('PONTO_XP_PG_DATABASE') ?: 'wimifarma_xp';
    return new PDO("pgsql:host={$host};port={$port};dbname={$database};connect_timeout=2",
        getenv('PONTO_XP_PG_USER') ?: 'wimifarma_xp', getenv('PONTO_XP_PG_PASSWORD') ?: '',
        [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION, PDO::ATTR_EMULATE_PREPARES => false]);
}

// A failed remote COMMIT is safe to retry: source + punch ID is permanently unique.
function wf_ponto_xp_apply(PDO $xp, array $event): void
{
    $xp->beginTransaction();
    try {
        $xp->exec("SET LOCAL statement_timeout = '2000ms'");
        $lock = $xp->prepare('SELECT pg_advisory_xact_lock(hashtextextended(:key, 0))');
        $lock->execute(['key' => 'ponto_punch:' . $event['punch_id']]);
        $query = $xp->prepare("SELECT id, deleted_at FROM xp_sales WHERE source = 'ponto_punch' AND source_entity_id = :punch FOR UPDATE");
        $query->execute(['punch' => $event['punch_id']]);
        $sale = $query->fetch(PDO::FETCH_ASSOC);
        $undone = in_array($event['undone'], [true, 1, '1', 't'], true);
        $action = null;
        if ($undone && $sale && $sale['deleted_at'] === null) {
            $update = $xp->prepare('UPDATE xp_sales SET deleted_at = clock_timestamp(), deleted_by = :actor WHERE id = :sale');
            $update->execute(['actor' => $event['actor_user_id'], 'sale' => $sale['id']]);
            $action = 'xp_ponto_estornado';
        } elseif (!$undone && !$sale) {
            $employee = $xp->prepare("SELECT id FROM xp_employees WHERE id = :employee AND status = 'ativo' AND deleted_at IS NULL FOR SHARE");
            $employee->execute(['employee' => $event['xp_employee_id'] ?: 0]);
            if (!$employee->fetchColumn()) {
                throw new RuntimeException('xp_link_not_active');
            }
            $insert = $xp->prepare("INSERT INTO xp_sales (employee_id, sale_date, amount_cents, xp_points, note, created_by, source, source_entity_id)
                VALUES (:employee, :day, 0, 200, :note, :actor, 'ponto_punch', :punch) RETURNING id");
            $insert->execute(['employee' => $event['xp_employee_id'], 'day' => $event['sale_date'],
                'note' => 'Batida do Ponto #' . $event['punch_id'] . '.', 'actor' => $event['actor_user_id'], 'punch' => $event['punch_id']]);
            $sale = ['id' => $insert->fetchColumn()];
            $action = 'xp_ponto_lancado';
        }
        if ($action !== null) {
            $audit = $xp->prepare("INSERT INTO xp_audit_events (actor_user_id, action, entity_type, entity_id, summary)
                VALUES (:actor, :action, 'xp_sale', :sale, :summary)");
            $audit->execute(['actor' => $event['actor_user_id'], 'action' => $action, 'sale' => $sale['id'],
                'summary' => ($undone ? '-200' : '+200') . ' XP pela batida do Ponto #' . $event['punch_id'] . '.']);
        }
        $xp->commit();
    } catch (Throwable $error) {
        if ($xp->inTransaction()) $xp->rollBack();
        throw $error;
    }
}

function wf_ponto_xp_sync(PDO $core, ?int $userId = null, ?PDO $xp = null, int $limit = 10): array
{
    $result = ['synced' => 0, 'pending' => 0, 'failed' => false];
    // Reading a calendar may already own a read-only snapshot. Do not alter it.
    if ($core->inTransaction()) return $result;
    try {
        for ($i = 0; $i < max(0, min(50, $limit)); $i++) {
            $core->beginTransaction();
            $core->exec('SET TRANSACTION ISOLATION LEVEL READ COMMITTED');
            $core->exec("SET LOCAL statement_timeout = '2000ms'");
            $query = $core->prepare('SELECT queue.punch_id, queue.actor_user_id, link.xp_employee_id,
                (punch.punched_at AT TIME ZONE \'America/Sao_Paulo\')::date AS sale_date
                FROM core_ponto_xp_outbox queue JOIN core_ponto_punches punch ON punch.id = queue.punch_id
                LEFT JOIN core_user_xp_links link ON link.user_id = punch.user_id
                WHERE queue.synced_at IS NULL AND queue.next_attempt_at <= clock_timestamp()'
                . ($userId === null ? '' : ' AND punch.user_id = :user_id') . '
                ORDER BY queue.next_attempt_at, queue.punch_id LIMIT 1 FOR UPDATE OF queue SKIP LOCKED');
            $query->execute($userId === null ? [] : ['user_id' => $userId]);
            $event = $query->fetch(PDO::FETCH_ASSOC);
            if (!$event) {
                $core->commit();
                break;
            }
            // Read after taking the queue lock: a concurrent undo may have just committed.
            $state = $core->prepare('SELECT EXISTS (SELECT 1 FROM core_ponto_undos WHERE punch_id = :punch)');
            $state->execute(['punch' => $event['punch_id']]);
            $event['undone'] = $state->fetchColumn();
            try {
                $xp ??= wf_ponto_xp_connection();
                wf_ponto_xp_apply($xp, $event);
                $done = $core->prepare('UPDATE core_ponto_xp_outbox SET synced_at = clock_timestamp(), attempts = attempts + 1, last_error = NULL WHERE punch_id = :punch');
                $done->execute(['punch' => $event['punch_id']]);
                $core->commit();
                $result['synced']++;
            } catch (Throwable $error) {
                $pending = $core->prepare("UPDATE core_ponto_xp_outbox SET attempts = attempts + 1,
                    next_attempt_at = clock_timestamp() + interval '30 seconds', last_error = :error WHERE punch_id = :punch");
                $pending->execute(['error' => $error->getMessage() === 'xp_link_not_active' ? 'xp_link_not_active' : 'xp_unavailable', 'punch' => $event['punch_id']]);
                $core->commit();
                $result['pending']++;
                $result['failed'] = true;
                // Stop after a remote failure rather than delay the Ponto request repeatedly.
                break;
            }
        }
    } catch (Throwable $error) {
        if ($core->inTransaction()) $core->rollBack();
        $result['failed'] = true;
    }
    return $result;
}
