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
            $instant = $at->format(DateTimeInterface::ATOM);
            $day = $at->setTimezone(new DateTimeZone('America/Sao_Paulo'))->format('Y-m-d');
            $check = $db->prepare("SELECT 1 WHERE CAST(? AS timestamptz) <= clock_timestamp()
                AND NOT COALESCE((SELECT day_off FROM core_ponto_days_off
                    WHERE user_id = ? AND day = ? ORDER BY id DESC LIMIT 1), false)
                AND NOT EXISTS (SELECT 1 FROM core_ponto_requests WHERE user_id = ? AND requested_at = ?
                    AND state = 'pending' AND id <> ?)
                AND NOT EXISTS (SELECT 1 FROM core_ponto_effective_punches
                    WHERE user_id = ? AND punched_at >= ? AND punched_at < CAST(? AS timestamptz) + interval '1 minute')");
            $check->execute([$instant, $owner, $day, $owner, $instant, $id ?? 0, $owner, $instant, $instant]);
            if (!$check->fetchColumn()) return false;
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
