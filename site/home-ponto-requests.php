<?php
declare(strict_types=1);

function wf_ponto_requests(PDO $db, int $viewerId): ?array
{
    $viewer = $db->prepare("SELECT username_normalized FROM core_users
        WHERE id = ? AND active AND lower(trim(COALESCE(role, ''))) <> 'farmacia'");
    $viewer->execute([$viewerId]);
    $login = $viewer->fetchColumn();
    if ($login === false) return null;
    $master = $login === 'adm';
    $result = ['master' => $master, 'items' => [],
        'today' => (new DateTimeImmutable('now', new DateTimeZone('America/Sao_Paulo')))->format('Y-m-d')];

    // The master reviews all outstanding requests, even when viewing a different month.
    $scope = $master ? "SELECT * FROM core_ponto_requests WHERE state = 'pending'"
        : "SELECT * FROM core_ponto_requests WHERE user_id = ? AND state = 'pending'
           UNION ALL
           (SELECT * FROM core_ponto_requests WHERE user_id = ? AND reviewed_at IS NOT NULL
            ORDER BY reviewed_at DESC, id DESC LIMIT 5)";
    $query = $db->prepare("SELECT r.id, r.revision, r.user_id, r.kind, r.state,
            COALESCE(NULLIF(trim(u.display_name), ''), u.username_normalized) AS label,
            to_char(r.requested_at AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM-DD') AS day,
            to_char(r.requested_at AT TIME ZONE 'America/Sao_Paulo', 'HH24:MI') AS time
        FROM ($scope) r JOIN core_users u ON u.id = r.user_id
        WHERE u.active AND lower(trim(COALESCE(u.role, ''))) <> 'farmacia'
        ORDER BY r.reviewed_at DESC NULLS FIRST, r.requested_at, r.id");
    $query->execute($master ? [] : [$viewerId, $viewerId]);
    $result['items'] = $query->fetchAll(PDO::FETCH_ASSOC);
    return $result;
}

function wf_ponto_request_pending(PDO $db, int $owner, int $id, int $revision): ?array
{
    $query = $db->prepare("SELECT requested_at, kind FROM core_ponto_requests
        WHERE user_id = ? AND id = ? AND revision = ? AND state = 'pending' FOR UPDATE");
    $query->execute([$owner, $id, $revision]);
    return $query->fetch(PDO::FETCH_ASSOC) ?: null;
}

// A hint uses only confirmed punches. Pending proposals never become worked time.
function wf_ponto_request_hint(PDO $db, int $userId, DateTimeImmutable $at, ?int $ignoreId = null): array
{
    $result = ['kind' => null, 'reason' => 'unavailable', 'previous' => null, 'next' => null];
    if ($userId < 1 || ($ignoreId !== null && $ignoreId < 1) || $at->format('s.u') !== '00.000000') return $result;
    // One statement gives a consistent view of the neighbours, days off and requests.
    $query = $db->prepare("WITH args AS (
            SELECT CAST(? AS bigint) AS user_id, CAST(? AS timestamptz) AS at, CAST(? AS bigint) AS ignore_id
        ), context AS (
            SELECT a.*, p.punched_at AS previous_at, p.is_open AS previous_open, n.punched_at AS next_at
            FROM args a
            JOIN core_users u ON u.id = a.user_id AND u.active AND lower(trim(COALESCE(u.role, ''))) <> 'farmacia'
            LEFT JOIN LATERAL (
                SELECT punched_at, is_open FROM core_ponto_effective_punches
                WHERE user_id = a.user_id AND punched_at < a.at ORDER BY punched_at DESC, id DESC LIMIT 1
            ) p ON true
            LEFT JOIN LATERAL (
                SELECT punched_at FROM core_ponto_effective_punches
                WHERE user_id = a.user_id AND punched_at >= a.at ORDER BY punched_at, id LIMIT 1
            ) n ON true
        )
        SELECT c.previous_open, c.at > clock_timestamp() AS future,
            to_char(c.previous_at AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM-DD HH24:MI:SS') AS previous,
            to_char(c.next_at AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM-DD HH24:MI:SS') AS next,
            EXISTS (SELECT 1 FROM core_ponto_effective_punches p
                WHERE p.user_id = c.user_id AND p.punched_at >= c.at AND p.punched_at < c.at + interval '1 minute')
            OR EXISTS (SELECT 1 FROM core_ponto_requests r
                WHERE r.user_id = c.user_id AND r.state = 'pending' AND r.id <> c.ignore_id
                    AND r.requested_at >= c.at AND r.requested_at < c.at + interval '1 minute') AS duplicate,
            EXISTS (SELECT 1 FROM (
                SELECT DISTINCT ON (day) day, day_off FROM core_ponto_days_off
                WHERE user_id = c.user_id ORDER BY day, id DESC
            ) d WHERE d.day_off
                AND (d.day = (c.at AT TIME ZONE 'America/Sao_Paulo')::date
                    OR (COALESCE(c.previous_open, false)
                        AND c.previous_at < ((d.day + 1)::timestamp AT TIME ZONE 'America/Sao_Paulo')
                        AND c.at >= (d.day::timestamp AT TIME ZONE 'America/Sao_Paulo'))
                    OR (NOT COALESCE(c.previous_open, false) AND c.next_at IS NOT NULL
                        AND c.at < ((d.day + 1)::timestamp AT TIME ZONE 'America/Sao_Paulo')
                        AND c.next_at >= (d.day::timestamp AT TIME ZONE 'America/Sao_Paulo')))) AS off,
            EXISTS (SELECT 1 FROM core_ponto_requests r
                WHERE r.user_id = c.user_id AND r.state = 'pending' AND r.id <> c.ignore_id
                    AND (c.previous_at IS NULL OR r.requested_at > c.previous_at)
                    AND (c.next_at IS NULL OR r.requested_at < c.next_at)) AS pending
        FROM context c");
    $query->execute([$userId, $at->format(DateTimeInterface::ATOM), $ignoreId ?? 0]);
    $row = $query->fetch(PDO::FETCH_ASSOC);
    if (!$row) return $result;
    $truth = static fn(mixed $value): bool => in_array($value, [true, 1, '1', 't'], true);
    $result['previous'] = $row['previous'];
    $result['next'] = $row['next'];
    foreach (['future', 'off', 'duplicate'] as $reason) {
        if ($truth($row[$reason])) return array_replace($result, ['reason' => $reason]);
    }
    $result['kind'] = $truth($row['previous_open']) ? 'saida' : 'entrada';
    $result['reason'] = $truth($row['pending']) ? 'pending' : ($row['next'] !== null ? 'review' : 'ok');
    return $result;
}

// An employee changes only the pending proposal. Punches and XP are untouched here.
function wf_ponto_write_request(PDO $db, int $owner, ?int $id, ?int $revision, ?DateTimeImmutable $at, ?string $kind): bool
{
    $cancel = $at === null && $kind === null;
    if (($id === null) !== ($revision === null) || ($cancel && $id === null)) return false;
    if (!$cancel && (!$at || $at->format('s.u') !== '00.000000' || !in_array($kind, ['entrada', 'saida'], true))) return false;

    $db->beginTransaction();
    try {
        $db->exec('SET TRANSACTION ISOLATION LEVEL READ COMMITTED');
        $lock = $db->prepare("SELECT id FROM core_users WHERE id = ? AND active
            AND username_normalized <> 'adm' AND lower(trim(COALESCE(role, ''))) <> 'farmacia' FOR UPDATE");
        $lock->execute([$owner]);
        if (!$lock->fetchColumn() || ($id !== null && !wf_ponto_request_pending($db, $owner, $id, $revision))) return false;

        if ($cancel) {
            $query = $db->prepare("UPDATE core_ponto_requests SET state = 'cancelled', revision = revision + 1,
                updated_at = clock_timestamp() WHERE id = ?");
            $query->execute([$id]);
        } else {
            $hint = wf_ponto_request_hint($db, $owner, $at, $id);
            if (!in_array($hint['reason'], ['ok', 'review', 'pending'], true)) return false;
            $instant = $at->format(DateTimeInterface::ATOM);
            if ($id === null) {
                $query = $db->prepare('INSERT INTO core_ponto_requests (user_id, requested_at, kind) VALUES (?, ?, ?)');
                $query->execute([$owner, $instant, $kind]);
            } else {
                $query = $db->prepare('UPDATE core_ponto_requests SET requested_at = ?, kind = ?,
                    revision = revision + 1, updated_at = clock_timestamp() WHERE id = ?');
                $query->execute([$instant, $kind, $id]);
            }
        }
        $db->commit();
        return true;
    } finally {
        if ($db->inTransaction()) $db->rollBack();
    }
}

function wf_ponto_decide_request(PDO $db, int $actor, int $owner, int $id, int $revision, ?int $punchId): bool
{
    $query = $db->prepare("UPDATE core_ponto_requests SET state = ?, reviewer_id = ?, reviewed_at = clock_timestamp(),
        punch_id = ?, revision = revision + 1, updated_at = clock_timestamp()
        WHERE user_id = ? AND id = ? AND revision = ? AND state = 'pending'");
    $query->execute([$punchId === null ? 'rejected' : 'approved', $actor, $punchId, $owner, $id, $revision]);
    return $query->rowCount() === 1;
}

function wf_ponto_reject_request(PDO $db, int $actor, int $owner, int $id, int $revision): bool
{
    $db->beginTransaction();
    try {
        if ($actor === $owner || !wf_ponto_lock_admin($db, $actor, $owner)
            || !wf_ponto_decide_request($db, $actor, $owner, $id, $revision, null)) return false;
        $db->commit();
        return true;
    } finally {
        if ($db->inTransaction()) $db->rollBack();
    }
}

function wf_ponto_approve_request(PDO $db, int $actor, int $owner, int $id, int $revision, ?string $token, ?array &$preview): bool
{
    return wf_ponto_edit_sequence($db, $actor, $owner, null, null, null, null, $token, $preview, $id, $revision);
}
