<?php
declare(strict_types=1);

require_once __DIR__ . '/home-ponto-xp.php';

final class HomeTaskException extends RuntimeException {}

const WF_HOME_TASK_OWNER_ID = 2;

function wf_home_tasks_allowed(array $user): bool
{
    // Home passes the active core identity, without the active flag.
    if (array_key_exists('active', $user) && !in_array($user['active'], [true, 1, '1', 't'], true)) {
        return false;
    }
    return strtolower(trim((string) ($user['role'] ?? ''))) !== 'farmacia'
        && (($user['username'] ?? '') === 'adm' && (int) ($user['id'] ?? 0) === 1
            || ($user['username'] ?? '') === 'thiago' && (int) ($user['id'] ?? 0) === WF_HOME_TASK_OWNER_ID);
}

function wf_home_tasks_actor(PDO $core, array $user, bool $lock): int
{
    if (wf_home_tasks_allowed($user)) {
        $statement = $core->prepare("SELECT id FROM core_users
            WHERE id = :id AND username = :username AND active AND lower(trim(COALESCE(role, ''))) <> 'farmacia'"
            . ($lock ? ' FOR SHARE' : ''));
        $statement->execute(['id' => $user['id'], 'username' => $user['username']]);
        if ($statement->fetchColumn()) return (int) $user['id'];
    }
    throw new HomeTaskException('Sem acesso às tarefas.', 403);
}

function wf_home_tasks_read(PDO $core, array $user, bool $history, int $offset, ?PDO $xp = null): array
{
    if ($offset < 0) throw new HomeTaskException('Página inválida.', 422);
    $core->beginTransaction();
    try {
        $core->exec('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
        wf_home_tasks_actor($core, $user, false);
        $counts = $core->query('SELECT count(*) FILTER (WHERE completed_at IS NULL) AS active,
            count(completed_at) AS completed, now() AS server_time,
            EXISTS (SELECT 1 FROM core_home_task_xp_outbox WHERE synced_at IS NULL
                AND next_attempt_at <= now()) AS retry FROM core_home_tasks')->fetch(PDO::FETCH_ASSOC);
        $order = $history ? 'IS NOT NULL ORDER BY t.completed_at DESC, t.id DESC' : 'IS NULL ORDER BY t.created_at, t.id';
        $statement = $core->prepare("SELECT t.id, t.revision, t.title, t.note, t.created_at, t.completed_at,
            COALESCE(NULLIF(a.display_name, ''), a.username) AS creator,
            COALESCE(NULLIF(b.display_name, ''), b.username) AS finisher
            FROM core_home_tasks t JOIN core_users a ON a.id = t.created_by
            LEFT JOIN core_users b ON b.id = t.completed_by
            WHERE t.completed_at $order LIMIT 30 OFFSET :offset");
        $statement->execute(['offset' => $offset]);
        $tasks = [];
        foreach ($statement->fetchAll(PDO::FETCH_ASSOC) as $row) {
            $tasks[] = [
                'id' => (int) $row['id'], 'revision' => (int) $row['revision'],
                'title' => $row['title'], 'note' => $row['note'],
                'createdAt' => (new DateTimeImmutable($row['created_at']))->format(DATE_ATOM),
                'createdBy' => $row['creator'], 'completedBy' => $row['finisher'],
                'completedAt' => $row['completed_at'] ? (new DateTimeImmutable($row['completed_at']))->format(DATE_ATOM) : null,
            ];
        }
        $core->commit();
    } catch (Throwable $error) {
        if ($core->inTransaction()) $core->rollBack();
        throw $error;
    }
    if ($counts['retry']) wf_home_tasks_sync_xp($core, null, $xp);
    return ['tasks' => $tasks, 'total' => (int) $counts[$history ? 'completed' : 'active'],
        'activeCount' => (int) $counts['active'], 'now' => (new DateTimeImmutable($counts['server_time']))->format(DATE_ATOM)];
}

function wf_home_tasks_text(mixed $value, int $limit, bool $required): string
{
    if (is_string($value) && strlen($value) <= 4 * $limit && !str_contains($value, "\0")) {
        $text = preg_replace('/^\s+|\s+$/u', '', str_replace(["\r\n", "\r"], "\n", $value));
        if ($text !== null && (!$required || $text !== '') && preg_match_all('/./us', $text) <= $limit) {
            return $text;
        }
    }
    throw new HomeTaskException($required ? 'Escreva uma tarefa de até 240 caracteres.' : 'Use até 2.000 caracteres na observação.', 422);
}

function wf_home_tasks_create(PDO $core, int $actor, mixed $token, string $title, string $note): array
{
    if (!is_string($token) || !preg_match('/\A[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\z/i', $token)) {
        throw new HomeTaskException('Identificador da tarefa inválido.', 422);
    }
    $digest = hash('sha256', json_encode([$title, $note], JSON_THROW_ON_ERROR));
    $insert = $core->prepare('INSERT INTO core_home_tasks (created_by, create_token, create_digest, title, note)
        VALUES (:actor, :token, :digest, :title, :note) ON CONFLICT (created_by, create_token) DO NOTHING RETURNING id');
    $insert->execute(compact('actor', 'token', 'digest', 'title', 'note'));
    $id = (int) $insert->fetchColumn();
    if (!$id) {
        // A retry may come after an edit. Compare to the original submission.
        $previous = $core->prepare('SELECT id FROM core_home_tasks WHERE created_by = :actor
            AND create_token = :token AND create_digest = :digest');
        $previous->execute(compact('actor', 'token', 'digest'));
        $id = (int) $previous->fetchColumn();
        if (!$id) throw new HomeTaskException('Este envio já foi usado para outra tarefa. Atualize a lista.', 409);
        return [$id, false];
    }
    if ($actor !== WF_HOME_TASK_OWNER_ID) {
        $queue = $core->prepare("INSERT INTO core_home_task_xp_outbox (task_id, recipient_user_id, xp_employee_id)
            SELECT :task, u.id, l.xp_employee_id FROM core_users u LEFT JOIN core_user_xp_links l ON l.user_id = u.id
            WHERE u.id = :owner AND u.username = 'thiago' AND u.active AND lower(trim(COALESCE(u.role, ''))) <> 'farmacia'
            FOR SHARE OF u");
        $queue->execute(['task' => $id, 'owner' => WF_HOME_TASK_OWNER_ID]);
        if (!$queue->rowCount()) throw new HomeTaskException('A conta de Thiago está indisponível. Tente mais tarde.', 409);
    }
    return [$id, true];
}

function wf_home_tasks_write(PDO $core, array $user, array $input, ?PDO $xp = null): array
{
    $core->beginTransaction();
    try {
        $core->exec('SET TRANSACTION ISOLATION LEVEL READ COMMITTED');
        $core->exec("SET LOCAL lock_timeout = '2s'");
        $actor = wf_home_tasks_actor($core, $user, true);
        $action = $input['action'] ?? '';
        if (!in_array($action, ['create', 'edit', 'complete'], true)) throw new HomeTaskException('Ação inválida.', 422);
        if ($action !== 'complete') {
            $title = wf_home_tasks_text($input['title'] ?? '', 240, true);
            $note = wf_home_tasks_text($input['note'] ?? '', 2000, false);
        }
        $changed = true;
        if ($action === 'create') {
            [$id, $changed] = wf_home_tasks_create($core, $actor, $input['token'] ?? null, $title, $note);
            $revision = 1;
        } else {
            $id = filter_var($input['id'] ?? '', FILTER_VALIDATE_INT, ['options' => ['min_range' => 1]]);
            $revision = filter_var($input['revision'] ?? '', FILTER_VALIDATE_INT, ['options' => ['min_range' => 1]]);
            if (!$id || !$revision) throw new HomeTaskException('Tarefa ou versão inválida.', 422);
            $edit = $action === 'edit';
            $fields = $edit ? 'title = :title, note = :note' : 'completed_at = clock_timestamp(), completed_by = :actor';
            $update = $core->prepare("UPDATE core_home_tasks SET revision = revision + 1, $fields
                WHERE id = :id AND revision = :revision AND completed_at IS NULL RETURNING revision");
            $update->execute(compact('id', 'revision') + ($edit ? compact('title', 'note') : compact('actor')));
            $revision = (int) $update->fetchColumn();
            if (!$revision) throw new HomeTaskException('A tarefa mudou ou já foi concluída. Atualize a lista.', 409);
        }
        if ($changed) {
            $audit = $core->prepare('INSERT INTO core_home_task_events (task_id, revision, actor_user_id, action)
                VALUES (:id, :revision, :actor, :action)');
            $audit->execute(compact('id', 'revision', 'actor', 'action'));
        }
        $core->commit();
    } catch (Throwable $error) {
        if ($core->inTransaction()) $core->rollBack();
        throw $error;
    }
    $reward = $action === 'create' && $actor !== WF_HOME_TASK_OWNER_ID;
    $pending = $reward && !wf_home_tasks_sync_xp($core, $id, $xp);
    return ['id' => $id, 'xp' => $reward && !$pending ? 200 : 0, 'xpPending' => $pending];
}

// The outbox commits with the task. Remote retries also use the same unique sale origin.
function wf_home_tasks_sync_xp(PDO $core, ?int $taskId, ?PDO $xp = null): bool
{
    $core->beginTransaction();
    try {
        $core->exec("SET LOCAL statement_timeout = '2s'");
        $filter = $taskId === null ? 'q.synced_at IS NULL AND q.next_attempt_at <= now()' : 'q.task_id = :task';
        $query = $core->prepare("SELECT q.*, t.created_by, (t.created_at AT TIME ZONE 'America/Sao_Paulo')::date AS sale_date
            FROM core_home_task_xp_outbox q JOIN core_home_tasks t ON t.id = q.task_id
            WHERE $filter ORDER BY q.next_attempt_at, q.task_id LIMIT 1 FOR UPDATE OF q SKIP LOCKED");
        $query->execute($taskId === null ? [] : ['task' => $taskId]);
        $event = $query->fetch(PDO::FETCH_ASSOC);
        if (!$event || $event['synced_at'] !== null) {
            $core->commit();
            return !empty($event['synced_at']);
        }
        $task = (int) $event['task_id'];
        try {
            $link = $core->prepare("SELECT l.xp_employee_id FROM core_user_xp_links l JOIN core_users u ON u.id = l.user_id
                WHERE u.id = :owner AND u.username = 'thiago' AND u.active AND lower(trim(COALESCE(u.role, ''))) <> 'farmacia'
                FOR SHARE OF u, l");
            $link->execute(['owner' => WF_HOME_TASK_OWNER_ID]);
            $employee = (int) $link->fetchColumn();
            if (!$employee || (int) $event['recipient_user_id'] !== WF_HOME_TASK_OWNER_ID
                || (int) $event['created_by'] !== 1 || (int) ($event['xp_employee_id'] ?? $employee) !== $employee) {
                throw new RuntimeException('xp_link_not_active');
            }
            wf_home_tasks_apply_xp($xp ?? wf_ponto_xp_connection(), $event, $employee);
            $done = $core->prepare('UPDATE core_home_task_xp_outbox SET synced_at = clock_timestamp(),
                xp_employee_id = :employee, attempts = attempts + 1, last_error = NULL WHERE task_id = :task');
            $done->execute(compact('employee', 'task'));
            $core->commit();
            return true;
        } catch (Throwable $error) {
            $failure = $error->getMessage() === 'xp_link_not_active' ? 'xp_link_not_active' : 'xp_unavailable';
            $retry = $core->prepare("UPDATE core_home_task_xp_outbox SET attempts = attempts + 1, last_error = :failure,
                next_attempt_at = clock_timestamp() + interval '30 seconds' WHERE task_id = :task");
            $retry->execute(compact('failure', 'task'));
            $core->commit();
            return false;
        }
    } catch (Throwable $error) {
        if ($core->inTransaction()) $core->rollBack();
        return false;
    }
}

function wf_home_tasks_apply_xp(PDO $xp, array $event, int $employee): void
{
    $task = $event['task_id'];
    $actor = $event['created_by'];
    $xp->beginTransaction();
    try {
        $xp->exec("SET LOCAL statement_timeout = '2s'");
        $active = $xp->prepare("SELECT id FROM xp_employees WHERE id = :employee AND status = 'ativo'
            AND deleted_at IS NULL FOR SHARE");
        $active->execute(compact('employee'));
        if (!$active->fetchColumn()) throw new RuntimeException('xp_link_not_active');
        $insert = $xp->prepare("INSERT INTO xp_sales
            (employee_id, sale_date, amount_cents, xp_points, note, created_by, source, source_entity_id)
            VALUES (:employee, :day, 0, 200, :note, :actor, 'home_task', :task)
            ON CONFLICT (source, source_entity_id) WHERE source IS NOT NULL AND source_entity_id IS NOT NULL
            DO NOTHING RETURNING id");
        $insert->execute(compact('employee', 'actor', 'task') + ['day' => $event['sale_date'], 'note' => "Tarefa da Home #$task."]);
        if ($sale = $insert->fetchColumn()) {
            $audit = $xp->prepare("INSERT INTO xp_audit_events (actor_user_id, action, entity_type, entity_id, summary)
                VALUES (:actor, 'xp_home_task_lancado', 'xp_sale', :sale, :summary)");
            $audit->execute(compact('actor', 'sale') + ['summary' => "+200 XP pela tarefa da Home #$task."]);
        } else {
            $existing = $xp->prepare("SELECT id FROM xp_sales WHERE source = 'home_task' AND source_entity_id = :task
                AND employee_id = :employee AND xp_points = 200 AND deleted_at IS NULL");
            $existing->execute(compact('task', 'employee'));
            if (!$existing->fetchColumn()) throw new RuntimeException('xp_origin_conflict');
        }
        $xp->commit();
    } catch (Throwable $error) {
        if ($xp->inTransaction()) $xp->rollBack();
        throw $error;
    }
}
