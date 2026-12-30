<?php
declare(strict_types=1);

require_once __DIR__ . '/home-auth-security.php';
require_once __DIR__ . '/home-ponto-xp.php';
require_once __DIR__ . '/home-ponto-requests.php';

function wf_ponto_origin(array $server, string $proxyIp): array
{
    $peer = wf_home_login_normalize_ip((string) ($server['REMOTE_ADDR'] ?? ''));
    // Nginx Proxy Manager overwrites X-Real-IP. Only its Docker peer may provide it.
    $ip = $peer !== 'unknown' && $peer === $proxyIp
        ? wf_home_login_normalize_ip((string) ($server['HTTP_X_REAL_IP'] ?? ''))
        : $peer;
    $agent = strtolower(substr((string) ($server['HTTP_USER_AGENT'] ?? ''), 0, 1024));
    $device = match (true) {
        preg_match('/ipad|tablet|kindle|silk\//', $agent) === 1 => 'tablet',
        ($server['HTTP_SEC_CH_UA_MOBILE'] ?? '') === '?1',
        preg_match('/iphone|ipod|mobile|windows phone/', $agent) === 1 => 'mobile',
        str_contains($agent, 'android') => 'tablet',
        preg_match('/windows nt|macintosh|x11|cros/', $agent) === 1 => 'desktop',
        default => 'unknown',
    };
    return ['ip' => $ip === 'unknown' ? null : $ip, 'device' => $device];
}

function wf_ponto_notes(PDO $pdo, int $userId, string $start, string $end): array
{
    $query = $pdo->prepare('SELECT DISTINCT ON (day) day, id, note FROM core_ponto_notes
        WHERE user_id = :user_id AND day >= :start_day AND day < :end_day ORDER BY day, id DESC');
    $query->execute(['user_id' => $userId, 'start_day' => $start, 'end_day' => $end]);
    return $query->fetchAll(PDO::FETCH_GROUP | PDO::FETCH_UNIQUE | PDO::FETCH_ASSOC);
}

function wf_ponto_save_note(PDO $pdo, int $userId, string $day, string $revision, string $note): bool
{
    $date = DateTimeImmutable::createFromFormat('!Y-m-d', $day, new DateTimeZone('America/Sao_Paulo'));
    $note = trim($note);
    if (!$date || $date->format('Y-m-d') !== $day || !preg_match('/^(0|[1-9]\d{0,18})$/D', $revision)
        || !mb_check_encoding($note, 'UTF-8') || mb_strlen($note, 'UTF-8') > 300 || str_contains($note, "\0")) {
        return false;
    }
    $pdo->beginTransaction();
    try {
        $pdo->exec('SET TRANSACTION ISOLATION LEVEL READ COMMITTED');
        $lock = $pdo->prepare("SELECT id FROM core_users WHERE id = :user_id AND active AND lower(trim(COALESCE(role, ''))) <> 'farmacia' FOR UPDATE");
        $lock->execute(['user_id' => $userId]);
        if (!$lock->fetchColumn()) {
            $pdo->rollBack();
            return false;
        }
        $latest = wf_ponto_notes($pdo, $userId, $day, $date->modify('+1 day')->format('Y-m-d'))[$day] ?? null;
        if ((string) ($latest['id'] ?? 0) !== $revision) {
            $pdo->rollBack();
            return false;
        }
        if (($latest['note'] ?? '') !== $note) {
            $save = $pdo->prepare('INSERT INTO core_ponto_notes (user_id, day, note) VALUES (:user_id, :day, :note)');
            $save->execute(['user_id' => $userId, 'day' => $day, 'note' => $note]);
        }
        $pdo->commit();
        return true;
    } catch (Throwable $error) {
        if ($pdo->inTransaction()) $pdo->rollBack();
        throw $error;
    }
}

function wf_ponto_status(PDO $pdo, int $userId): array
{
    $statement = $pdo->prepare('SELECT latest.*,
        (SELECT max(change.id) FROM core_ponto_reclassifications change JOIN core_ponto_punches original ON original.id = change.punch_id WHERE original.user_id = account.id) AS revision,
        (SELECT max(undo.id) FROM core_ponto_undos undo JOIN core_ponto_punches original ON original.id = undo.punch_id WHERE original.user_id = account.id) AS undo_revision,
        account.id AS account_id
        FROM (SELECT CAST(:user_id AS bigint) AS id) account LEFT JOIN LATERAL (
            SELECT effective.id, effective.is_open, effective.punched_at, effective.origin_ip, effective.origin_device, effective.manual
            FROM core_ponto_effective_punches effective WHERE effective.user_id = account.id
            ORDER BY effective.punched_at DESC, effective.id DESC LIMIT 1
        ) latest ON true');
    $statement->execute(['user_id' => $userId]);
    $row = $statement->fetch(PDO::FETCH_ASSOC);
    $timezone = new DateTimeZone('America/Sao_Paulo');
    $status = [
        'id' => ($row['id'] !== null ? (string) $row['id'] . ($row['revision'] !== null ? ':' . $row['revision'] : '') : '0')
            . ($row['undo_revision'] !== null ? ':u' . $row['undo_revision'] : ''),
        'is_open' => $row['id'] !== null && in_array($row['is_open'], [true, 1, '1', 't'], true),
        'at' => $row['id'] !== null ? (new DateTimeImmutable($row['punched_at']))->setTimezone($timezone) : null,
    ];
    if ($row['id'] !== null) {
        $status['origin_ip'] = $row['origin_ip'];
        $status['origin_device'] = $row['origin_device'];
        $status['manual'] = in_array($row['manual'], [true, 1, '1', 't'], true);
    }
    return $status;
}

function wf_ponto_punch(PDO $pdo, int $userId, string $expectedId): ?array
{
    if (!preg_match('/^(0|[1-9][0-9]*(?::[1-9][0-9]*)?)(?::u[1-9][0-9]*)?$/D', $expectedId)) {
        return null;
    }
    $origin = wf_ponto_origin($_SERVER, gethostbyname('nginx-proxy-manager-app-1'));
    $pdo->beginTransaction();
    try {
        $pdo->exec('SET TRANSACTION ISOLATION LEVEL READ COMMITTED');
        // The core row serializes every punch and protects eligibility until COMMIT.
        $statement = $pdo->prepare("SELECT id FROM core_users WHERE id = :user_id AND active = true AND lower(trim(COALESCE(role, ''))) <> 'farmacia' FOR UPDATE");
        $statement->execute(['user_id' => $userId]);
        if (!$statement->fetchColumn()) {
            throw new DomainException('Conta sem acesso ao Ponto.');
        }
        $status = wf_ponto_status($pdo, $userId);
        if ($status['id'] !== $expectedId) {
            $pdo->rollBack();
            return null;
        }
        $statement = $pdo->prepare('INSERT INTO core_ponto_punches (user_id, is_open, origin_ip, origin_device) VALUES (:user_id, :is_open, :ip, :device) RETURNING id, punched_at');
        $statement->bindValue(':ip', $origin['ip'], $origin['ip'] === null ? PDO::PARAM_NULL : PDO::PARAM_STR);
        $statement->bindValue(':device', $origin['device']);
        $statement->bindValue(':user_id', $userId, PDO::PARAM_INT);
        $statement->bindValue(':is_open', !$status['is_open'], PDO::PARAM_BOOL);
        $statement->execute();
        $punch = $statement->fetch(PDO::FETCH_ASSOC);
        if ($status['at'] !== null && (new DateTimeImmutable($punch['punched_at']))->getTimestamp() <= $status['at']->getTimestamp()) {
            $pdo->rollBack();
            return null;
        }
        wf_ponto_xp_enqueue($pdo, (int) $punch['id'], $userId);
        $status = wf_ponto_status($pdo, $userId);
        $pdo->commit();
        return $status;
    } catch (Throwable $error) {
        if ($pdo->inTransaction()) {
            $pdo->rollBack();
        }
        throw $error;
    }
}

// The same time and direction can recur after later corrections. Compare both audit IDs too.
const WF_PONTO_EDIT_REVISION_SQL = "concat(CASE WHEN p.is_open THEN 'entrada:' ELSE 'saida:' END,
    COALESCE((SELECT max(a.id) FROM core_ponto_adjustments a WHERE a.punch_id = p.id), 0), ':',
    COALESCE((SELECT max(r.id) FROM core_ponto_reclassifications r WHERE r.punch_id = p.id), 0))";

function wf_ponto_adjust(PDO $pdo, int $actorId, int $userId, string $punchId, string $expectedAt, DateTimeImmutable $newAt, string $expectedRevision, ?string &$reason = null): bool
{
    $reason = null;
    if (!preg_match('/^[1-9][0-9]*$/D', $punchId)) {
        return false;
    }
    $pdo->beginTransaction();
    try {
        if (!wf_ponto_lock_admin($pdo, $actorId, $userId)) {
            $pdo->rollBack();
            return false;
        }
        $statement = $pdo->prepare('SELECT p.id, p.is_open, p.punched_at,
            CASE WHEN p.id = :punch_id THEN ' . WF_PONTO_EDIT_REVISION_SQL . ' END AS edit_revision
            FROM core_ponto_effective_punches p WHERE p.user_id = :user_id ORDER BY p.punched_at, p.id');
        $statement->execute(['user_id' => $userId, 'punch_id' => $punchId]);
        $rows = $statement->fetchAll(PDO::FETCH_ASSOC);
        $serverNow = new DateTimeImmutable((string) $pdo->query('SELECT clock_timestamp()')->fetchColumn());
        foreach ($rows as $index => $row) {
            if ((string) $row['id'] !== $punchId) {
                continue;
            }
            $previousAt = (new DateTimeImmutable($row['punched_at']))->setTimezone(new DateTimeZone('America/Sao_Paulo'));
            if ($previousAt->format('Y-m-d\TH:i:s.uP') !== $expectedAt || $row['edit_revision'] !== $expectedRevision) {
                $reason = 'stale';
                $pdo->rollBack();
                return false;
            }
            $second = $newAt->getTimestamp();
            if ($newAt > $serverNow
                || ($index > 0 && $second <= (new DateTimeImmutable($rows[$index - 1]['punched_at']))->getTimestamp())
                || (isset($rows[$index + 1]) && $second >= (new DateTimeImmutable($rows[$index + 1]['punched_at']))->getTimestamp())) {
                $reason = 'order';
                $pdo->rollBack();
                return false;
            }
            if ($newAt == $previousAt) {
                $pdo->commit();
                return true;
            }
            $isOpen = in_array($row['is_open'], [true, 1, '1', 't'], true);
            $periodStart = !$isOpen && $index > 0 ? new DateTimeImmutable($rows[$index - 1]['punched_at']) : $newAt;
            $periodEnd = $isOpen && isset($rows[$index + 1]) ? new DateTimeImmutable($rows[$index + 1]['punched_at']) : $newAt;
            $statement = $pdo->prepare('SELECT day FROM (SELECT DISTINCT ON (day) day, day_off FROM core_ponto_days_off WHERE user_id = :user_id ORDER BY day, id DESC) days WHERE day_off');
            $statement->execute(['user_id' => $userId]);
            foreach ($statement->fetchAll(PDO::FETCH_COLUMN) as $offDay) {
                $offStart = new DateTimeImmutable($offDay, new DateTimeZone('America/Sao_Paulo'));
                if ($periodStart < $offStart->modify('+1 day') && $periodEnd >= $offStart) {
                    $pdo->rollBack();
                    return false;
                }
            }
            $statement = $pdo->prepare('INSERT INTO core_ponto_adjustments (punch_id, actor_user_id, previous_at, adjusted_at) VALUES (:punch_id, :actor_id, :previous_at, :adjusted_at)');
            $statement->execute(['punch_id' => $punchId, 'actor_id' => $actorId, 'previous_at' => $previousAt->format('Y-m-d\TH:i:s.uP'), 'adjusted_at' => $newAt->format('Y-m-d\TH:i:s.uP')]);
            $pdo->commit();
            return true;
        }
        $reason = 'stale';
        $pdo->rollBack();
        return false;
    } catch (Throwable $error) {
        if ($pdo->inTransaction()) {
            $pdo->rollBack();
        }
        throw $error;
    }
}

// All administrative writers take the same locks before reading effective marks.
function wf_ponto_lock_admin(PDO $pdo, int $actorId, int $userId): bool
{
    // Refresh reads after a competing writer releases the user lock.
    $pdo->exec('SET TRANSACTION ISOLATION LEVEL READ COMMITTED');
    $statement = $pdo->prepare("SELECT id FROM core_users WHERE id = :id AND active = true AND username_normalized = 'adm' FOR UPDATE");
    $statement->execute(['id' => $actorId]);
    if (!$statement->fetchColumn()) {
        return false;
    }
    $statement = $pdo->prepare("SELECT id FROM core_users WHERE id = :id AND active = true AND lower(trim(COALESCE(role, ''))) <> 'farmacia' FOR UPDATE");
    $statement->execute(['id' => $userId]);
    return (bool) $statement->fetchColumn();
}

function wf_ponto_set_day_off(PDO $pdo, int $actorId, int $userId, string $day, bool $dayOff, bool $paidHoliday = false): bool
{
    $date = DateTimeImmutable::createFromFormat('!Y-m-d', $day, new DateTimeZone('America/Sao_Paulo'));
    if (!$date || $date->format('Y-m-d') !== $day || ($paidHoliday && !$dayOff)) {
        return false;
    }
    $pdo->beginTransaction();
    try {
        if (!wf_ponto_lock_admin($pdo, $actorId, $userId)) {
            $pdo->rollBack();
            return false;
        }
        $statement = $pdo->prepare('SELECT day_off, paid_holiday FROM core_ponto_days_off WHERE user_id = :user_id AND day = :day ORDER BY id DESC LIMIT 1');
        $statement->execute(['user_id' => $userId, 'day' => $day]);
        $current = $statement->fetch(PDO::FETCH_ASSOC);
        if (in_array($current['day_off'] ?? false, [true, 1, '1', 't'], true) === $dayOff
            && in_array($current['paid_holiday'] ?? false, [true, 1, '1', 't'], true) === $paidHoliday) {
            $pdo->commit();
            return true;
        }
        if ($dayOff) {
            // Include overnight and still-open periods, even with no mark inside the day.
            $statement = $pdo->prepare('WITH marks AS (SELECT is_open, punched_at, lead(punched_at) OVER (ORDER BY punched_at, id) AS next_at FROM core_ponto_effective_punches WHERE user_id = :user_id) SELECT 1 FROM marks WHERE (punched_at >= :mark_start AND punched_at < :mark_end) OR (is_open AND punched_at < :period_end AND COALESCE(next_at, clock_timestamp()) > :period_start) LIMIT 1');
            $statement->execute(['user_id' => $userId, 'mark_start' => $date->format(DateTimeInterface::ATOM), 'mark_end' => $date->modify('+1 day')->format(DateTimeInterface::ATOM), 'period_start' => $date->format(DateTimeInterface::ATOM), 'period_end' => $date->modify('+1 day')->format(DateTimeInterface::ATOM)]);
            if ($statement->fetchColumn()) {
                $pdo->rollBack();
                return false;
            }
        }
        $statement = $pdo->prepare('INSERT INTO core_ponto_days_off (user_id, day, day_off, paid_holiday, actor_user_id) VALUES (:user_id, :day, :day_off, :paid_holiday, :actor_id)');
        $statement->bindValue(':user_id', $userId, PDO::PARAM_INT);
        $statement->bindValue(':day', $day);
        $statement->bindValue(':day_off', $dayOff, PDO::PARAM_BOOL);
        $statement->bindValue(':paid_holiday', $paidHoliday, PDO::PARAM_BOOL);
        $statement->bindValue(':actor_id', $actorId, PDO::PARAM_INT);
        $statement->execute();
        $pdo->commit();
        return true;
    } catch (Throwable $error) {
        if ($pdo->inTransaction()) {
            $pdo->rollBack();
        }
        throw $error;
    }
}

function wf_ponto_add_missing(PDO $pdo, int $actorId, int $userId, ?DateTimeImmutable $entry, ?DateTimeImmutable $exit, ?string $confirmation = null, ?array &$preview = null): bool
{
    return wf_ponto_edit_sequence($pdo, $actorId, $userId, $entry, $exit, null, null, $confirmation, $preview);
}

function wf_ponto_remove(PDO $pdo, int $actorId, int $userId, string $punchId, string $expectedAt, ?string $confirmation = null, ?array &$preview = null): bool
{
    return wf_ponto_edit_sequence($pdo, $actorId, $userId, null, null, $punchId, $expectedAt, $confirmation, $preview);
}

// Inclusion and removal must preview the very same sequence that will be committed.
function wf_ponto_edit_sequence(PDO $pdo, int $actorId, int $userId, ?DateTimeImmutable $entry, ?DateTimeImmutable $exit,
    ?string $removeId, ?string $expectedAt, ?string $confirmation, ?array &$preview,
    ?int $requestId = null, ?int $requestRevision = null): bool
{
    $preview = null;
    $removing = $removeId !== null;
    if ($requestId !== null) {
        if ($requestRevision === null || $actorId === $userId || $removing || $entry !== null || $exit !== null) return false;
    } elseif ($removing ? ($entry !== null || $exit !== null || !preg_match('/^[1-9][0-9]*$/D', $removeId))
        : (($entry === null && $exit === null) || ($entry !== null && $exit !== null && $entry >= $exit))) {
        return false;
    }
    $pdo->beginTransaction();
    try {
        if (!wf_ponto_lock_admin($pdo, $actorId, $userId)) {
            $pdo->rollBack();
            return false;
        }
        if ($requestId !== null) {
            // Read exactly what was submitted, under the same locks as the final punch.
            $request = wf_ponto_request_pending($pdo, $userId, $requestId, $requestRevision);
            if (!$request) {
                $pdo->rollBack();
                return false;
            }
            $at = (new DateTimeImmutable($request['requested_at']))->setTimezone(new DateTimeZone('America/Sao_Paulo'));
            if ($request['kind'] === 'entrada') $entry = $at;
            else $exit = $at;
        }
        $now = new DateTimeImmutable((string) $pdo->query('SELECT clock_timestamp()')->fetchColumn());
        if (($entry !== null && $entry > $now) || ($exit !== null && $exit > $now)) {
            $pdo->rollBack();
            return false;
        }
        $statement = $pdo->prepare('SELECT effective.id, effective.is_open, effective.punched_at, original.punched_at AS original_at, original.is_open AS original_open, original.actor_user_id, (SELECT max(id) FROM core_ponto_adjustments WHERE punch_id = original.id) AS adjustment_id, (SELECT max(id) FROM core_ponto_reclassifications WHERE punch_id = original.id) AS reclassification_id FROM core_ponto_effective_punches effective JOIN core_ponto_punches original ON original.id = effective.id WHERE effective.user_id = :user_id ORDER BY effective.punched_at, effective.id');
        $statement->execute(['user_id' => $userId]);
        $rows = $statement->fetchAll(PDO::FETCH_ASSOC);
        $statement = $pdo->prepare('SELECT id, day, day_off FROM core_ponto_days_off WHERE user_id = :user_id ORDER BY id');
        $statement->execute(['user_id' => $userId]);
        $offHistory = $statement->fetchAll(PDO::FETCH_ASSOC);
        $token = hash('sha256', serialize([$actorId, $userId, $entry?->format('U.u'), $exit?->format('U.u'), $removeId, $expectedAt, $rows, $offHistory, $requestId, $requestRevision]));
        // A stale confirmation never falls through to an ordinary insertion or retry.
        if ($confirmation !== null && !hash_equals($token, $confirmation)) {
            $pdo->rollBack();
            return false;
        }
        $removedIndex = null;
        $zone = new DateTimeZone('America/Sao_Paulo');
        if ($removing) {
            foreach ($rows as $index => $row) {
                if ((string) $row['id'] !== $removeId) continue;
                $instant = (new DateTimeImmutable($row['punched_at']))->setTimezone($zone);
                if ($instant->format('Y-m-d\TH:i:s.uP') !== $expectedAt) break;
                $removedIndex = $index;
                $removed = [
                    'remove_id' => $removeId, 'remove_at' => $expectedAt, 'day' => $instant->format('Y-m-d'),
                    'remove_open' => in_array($row['is_open'], [true, 1, '1', 't'], true),
                ];
                array_splice($rows, $index, 1);
                break;
            }
            if ($removedIndex === null) {
                $pdo->rollBack();
                return false;
            }
        }
        $additions = [];
        $matching = 0;
        $matchedIndexes = [];
        foreach ([['at' => $entry, 'open' => true], ['at' => $exit, 'open' => false]] as $mark) {
            if ($mark['at'] === null) {
                continue;
            }
            $found = false;
            foreach ($rows as $index => $row) {
                // Original times remain the retry key after a later adjustment.
                if ($requestId === null && (int) $row['actor_user_id'] === $actorId && new DateTimeImmutable($row['original_at']) == $mark['at']
                    && in_array($row['original_open'], [true, 1, '1', 't'], true) === $mark['open']) {
                    $found = true;
                    $matchedIndexes[] = $index;
                    continue;
                }
                $existing = new DateTimeImmutable($row['punched_at']);
                if ($requestId !== null ? $existing->setTimezone($zone)->format('Y-m-d H:i') !== $mark['at']->format('Y-m-d H:i')
                    : $existing->getTimestamp() !== $mark['at']->getTimestamp()) {
                    continue;
                }
                $pdo->rollBack();
                return false;
            }
            if ($found) {
                $matching++;
            }
            $additions[] = $mark;
        }
        if ($matching > 0) {
            $adjacentPair = count($additions) !== 2 || (count($matchedIndexes) === 2
                && $matchedIndexes[1] === $matchedIndexes[0] + 1
                && in_array($rows[$matchedIndexes[0]]['is_open'], [true, 1, '1', 't'], true)
                && !in_array($rows[$matchedIndexes[1]]['is_open'], [true, 1, '1', 't'], true));
            $pdo->rollBack();
            return $matching === count($additions) && $adjacentPair;
        }
        foreach ($additions as $mark) {
            $rows[] = ['id' => PHP_INT_MAX, 'is_open' => $mark['open'], 'punched_at' => $mark['at']->format('Y-m-d\TH:i:s.uP')];
        }
        usort($rows, static function (array $a, array $b): int {
            return (new DateTimeImmutable($a['punched_at']) <=> new DateTimeImmutable($b['punched_at'])) ?: ((int) $a['id'] <=> (int) $b['id']);
        });
        $expectOpen = true;
        $inserted = false;
        $changes = [];
        foreach ($rows as $index => &$row) {
            $isNew = (int) $row['id'] === PHP_INT_MAX;
            $open = in_array($row['is_open'], [true, 1, '1', 't'], true);
            if ($open !== $expectOpen) {
                if ($removing ? $index < $removedIndex : ($isNew || !$inserted || count($additions) !== 1)) {
                    unset($row);
                    $pdo->rollBack();
                    return false;
                }
                $row['previous_open'] = $open;
                $row['is_open'] = $expectOpen;
                $row['reclassify'] = true;
                $changes[] = ['at' => (new DateTimeImmutable($row['punched_at']))->setTimezone(new DateTimeZone('America/Sao_Paulo'))->format('Y-m-d H:i:s'), 'open' => $expectOpen];
            }
            $inserted = $inserted || $isNew;
            $expectOpen = !$expectOpen;
        }
        unset($row);
        // Check complete resulting periods; an isolated exit can cross several days off.
        $statement = $pdo->prepare('SELECT day FROM (SELECT DISTINCT ON (day) day, day_off FROM core_ponto_days_off WHERE user_id = :user_id ORDER BY day, id DESC) days WHERE day_off');
        $statement->execute(['user_id' => $userId]);
        $offDays = $statement->fetchAll(PDO::FETCH_COLUMN);
        foreach ($rows as $index => $row) {
            if ((!$removing || $index !== $removedIndex - 1) && (int) $row['id'] !== PHP_INT_MAX && empty($row['reclassify'])
                && (!isset($rows[$index + 1]) || ((int) $rows[$index + 1]['id'] !== PHP_INT_MAX && empty($rows[$index + 1]['reclassify'])))) {
                continue;
            }
            $start = new DateTimeImmutable($row['punched_at']);
            $end = in_array($row['is_open'], [true, 1, '1', 't'], true)
                ? (isset($rows[$index + 1]) ? new DateTimeImmutable($rows[$index + 1]['punched_at']) : (($removing || !empty($row['reclassify'])) ? $now : $start)) : $start;
            foreach ($offDays as $offDay) {
                $offStart = new DateTimeImmutable($offDay, new DateTimeZone('America/Sao_Paulo'));
                if ($start < $offStart->modify('+1 day') && $end >= $offStart) {
                    $pdo->rollBack();
                    return false;
                }
            }
        }
        if (($removing || $changes !== []) && $confirmation === null) {
            $preview = ['token' => $token, 'changes' => $changes] + ($removed ?? []);
            if ($requestId !== null) {
                $preview += ['action' => 'ponto_aprovar', 'target' => $userId, 'day' => $at->format('Y-m-d'),
                    'entry' => $entry?->format('H:i') ?? '', 'exit' => $exit?->format('H:i') ?? '',
                    'request_id' => $requestId, 'request_revision' => $requestRevision];
            }
            $pdo->rollBack();
            return false;
        }
        if ($removing) {
            $statement = $pdo->prepare('INSERT INTO core_ponto_undos (punch_id, actor_user_id) VALUES (:punch_id, :actor_id)');
            $statement->execute(['punch_id' => $removeId, 'actor_id' => $actorId]);
            wf_ponto_xp_enqueue($pdo, (int) $removeId, $actorId);
        }
        $statement = $pdo->prepare('INSERT INTO core_ponto_punches (user_id, is_open, punched_at, actor_user_id) VALUES (:user_id, :is_open, :punched_at, :actor_id) RETURNING id');
        foreach ($additions as $mark) {
            $statement->bindValue(':user_id', $userId, PDO::PARAM_INT);
            $statement->bindValue(':is_open', $mark['open'], PDO::PARAM_BOOL);
            $statement->bindValue(':punched_at', $mark['at']->format('Y-m-d\TH:i:s.uP'));
            $statement->bindValue(':actor_id', $actorId, PDO::PARAM_INT);
            $statement->execute();
            $punchId = (int) $statement->fetchColumn();
            wf_ponto_xp_enqueue($pdo, $punchId, $actorId);
            if ($requestId !== null && !wf_ponto_decide_request($pdo, $actorId, $userId, $requestId, $requestRevision, $punchId)) {
                $pdo->rollBack();
                return false;
            }
        }
        $statement = $pdo->prepare('INSERT INTO core_ponto_reclassifications (punch_id, actor_user_id, previous_open, adjusted_open, confirmation_token) VALUES (:punch_id, :actor_id, :previous_open, :adjusted_open, :token)');
        foreach ($rows as $row) {
            if (empty($row['reclassify'])) {
                continue;
            }
            $statement->bindValue(':punch_id', $row['id']);
            $statement->bindValue(':actor_id', $actorId, PDO::PARAM_INT);
            $statement->bindValue(':previous_open', $row['previous_open'], PDO::PARAM_BOOL);
            $statement->bindValue(':adjusted_open', $row['is_open'], PDO::PARAM_BOOL);
            $statement->bindValue(':token', $token);
            $statement->execute();
        }
        $pdo->commit();
        return true;
    } catch (Throwable $error) {
        if ($pdo->inTransaction()) {
            $pdo->rollBack();
        }
        throw $error;
    }
}

function wf_ponto_month(PDO $pdo, int $userId, ?DateTimeImmutable $now = null): array
{
    $timezone = new DateTimeZone('America/Sao_Paulo');
    $now = ($now ?? new DateTimeImmutable((string) $pdo->query('SELECT clock_timestamp()')->fetchColumn()))->setTimezone($timezone);
    $monthStart = $now->modify('first day of this month')->setTime(0, 0);
    $monthEnd = $monthStart->modify('last day of this month');
    $windowStart = $monthStart->modify('-' . ((int) $monthStart->format('N') - 1) . ' days');
    $windowEnd = $monthEnd->modify('+' . (8 - (int) $monthEnd->format('N')) . ' days');
    $days = wf_ponto_days($pdo, $userId, $windowStart, $windowEnd);
    $weeks = [];
    $monthSeconds = 0;
    foreach (array_chunk($days, 7) as $weekDays) {
        foreach ($weekDays as $index => $day) {
            $inMonth = $day['date'] >= $monthStart && $day['date'] <= $monthEnd;
            $weekDays[$index]['in_month'] = $inMonth;
            if ($inMonth) $monthSeconds += $day['seconds'];
        }
        $weeks[] = ['start' => $weekDays[0]['date'], 'end' => $weekDays[6]['date'], 'seconds' => array_sum(array_column($weekDays, 'seconds')), 'days' => $weekDays];
    }
    return ['month_start' => $monthStart, 'month_end' => $monthEnd, 'month_seconds' => $monthSeconds, 'weeks' => $weeks];
}

function wf_ponto_today(PDO $pdo, int $userId, DateTimeImmutable $now): array
{
    $today = $now->setTimezone(new DateTimeZone('America/Sao_Paulo'))->setTime(0, 0);
    $monday = $today->modify('-' . ((int) $today->format('N') - 1) . ' days');
    $days = wf_ponto_days($pdo, $userId, $monday, $today->modify('+1 day'));
    return $days[$today->format('Y-m-d')] + ['week_seconds' => array_sum(array_column($days, 'seconds'))];
}

function wf_ponto_days(PDO $pdo, int $userId, DateTimeImmutable $windowStart, DateTimeImmutable $windowEnd): array
{
    $timezone = new DateTimeZone('America/Sao_Paulo');
    // Include the nearest mark on each side to close intervals crossing the window.
    $statement = $pdo->prepare('WITH marks AS MATERIALIZED (
            SELECT id, is_open, punched_at, adjusted, origin_ip, origin_device, manual
            FROM core_ponto_effective_punches WHERE user_id = :user_id
        )
        SELECT p.*, ' . WF_PONTO_EDIT_REVISION_SQL . ' AS edit_revision FROM (
            SELECT * FROM marks WHERE punched_at >= :window_start AND punched_at < :window_end
            UNION ALL (SELECT * FROM marks WHERE punched_at < :previous_start ORDER BY punched_at DESC, id DESC LIMIT 1)
            UNION ALL (SELECT * FROM marks WHERE punched_at >= :next_end ORDER BY punched_at, id LIMIT 1)
        ) p ORDER BY p.punched_at, p.id');
    $statement->execute([
        'user_id' => $userId,
        'window_start' => $windowStart->format(DateTimeInterface::ATOM),
        'window_end' => $windowEnd->format(DateTimeInterface::ATOM),
        'previous_start' => $windowStart->format(DateTimeInterface::ATOM),
        'next_end' => $windowEnd->format(DateTimeInterface::ATOM),
    ]);
    $days = [];
    for ($date = $windowStart; $date < $windowEnd; $date = $date->modify('+1 day')) {
        $days[$date->format('Y-m-d')] = [
            'date' => $date, 'marks' => [], 'seconds' => 0, 'day_off' => false,
            'paid_holiday' => false, 'holiday_seconds' => 0,
        ];
    }
    $notes = wf_ponto_notes($pdo, $userId, $windowStart->format('Y-m-d'), $windowEnd->format('Y-m-d'));
    foreach ($notes as $date => $note) {
        $days[$date]['note'] = $note['note'];
        $days[$date]['note_id'] = (string) $note['id'];
    }
    $entry = null;
    $entryPosition = null;
    while ($row = $statement->fetch(PDO::FETCH_ASSOC)) {
        $at = (new DateTimeImmutable($row['punched_at']))->setTimezone($timezone);
        $isOpen = in_array($row['is_open'], [true, 1, '1', 't'], true);
        $key = $at->format('Y-m-d');
        if (isset($days[$key])) {
            $days[$key]['marks'][] = [
                'id' => (string) $row['id'], 'type' => $isOpen ? 'entrada' : 'saida', 'at' => $at,
                'edit_revision' => $row['edit_revision'],
                'adjusted' => in_array($row['adjusted'], [true, 1, '1', 't'], true),
                'manual' => in_array($row['manual'], [true, 1, '1', 't'], true),
                'origin_ip' => $row['origin_ip'], 'origin_device' => $row['origin_device'], 'period_seconds' => null,
            ];
        }
        if ($isOpen) {
            $entry = $at;
            $entryPosition = isset($days[$key]) ? [$key, array_key_last($days[$key]['marks'])] : null;
        } elseif ($entry !== null) {
            $duration = $at->getTimestamp() - $entry->getTimestamp();
            if ($entryPosition !== null) {
                $days[$entryPosition[0]]['marks'][$entryPosition[1]]['period_seconds'] = $duration;
            }
            if (isset($days[$key])) {
                $days[$key]['marks'][array_key_last($days[$key]['marks'])]['period_seconds'] = $duration;
            }
            $cursor = max($entry, $windowStart);
            $end = min($at, $windowEnd);
            while ($cursor < $end) {
                $next = min($cursor->modify('+1 day')->setTime(0, 0), $end);
                $days[$cursor->format('Y-m-d')]['seconds'] += $next->getTimestamp() - $cursor->getTimestamp();
                $cursor = $next;
            }
            $entry = null;
        }
    }
    // An unfinished overnight shift occupies days already reached, never future dates.
    $now = new DateTimeImmutable('now', $timezone);
    foreach ($days as $key => $day) {
        $days[$key]['has_work'] = $day['marks'] !== [] || $day['seconds'] > 0
            || ($entry !== null && $entry < $day['date'] && $day['date'] <= $now);
    }
    $statement = $pdo->prepare('SELECT DISTINCT ON (day) day, day_off, paid_holiday FROM core_ponto_days_off WHERE user_id = :user_id AND day >= :start_day AND day < :end_day ORDER BY day, id DESC');
    $statement->execute(['user_id' => $userId, 'start_day' => $windowStart->format('Y-m-d'), 'end_day' => $windowEnd->format('Y-m-d')]);
    foreach ($statement->fetchAll(PDO::FETCH_ASSOC) as $row) {
        $key = $row['day'];
        $days[$key]['day_off'] = in_array($row['day_off'], [true, 1, '1', 't'], true);
        $days[$key]['paid_holiday'] = in_array($row['paid_holiday'], [true, 1, '1', 't'], true);
        // A real shift, even one spanning midnight, takes precedence over the credit.
        if ($days[$key]['paid_holiday'] && !$days[$key]['has_work']) {
            $days[$key]['holiday_seconds'] = 8 * 3600;
            $days[$key]['seconds'] = $days[$key]['holiday_seconds'];
        }
    }
    return $days;
}
