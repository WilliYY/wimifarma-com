<?php
declare(strict_types=1);

function wf_ponto_status(PDO $pdo, int $userId): array
{
    $statement = $pdo->prepare('SELECT id, is_open, punched_at FROM core_ponto_effective_punches WHERE user_id = :user_id ORDER BY id DESC LIMIT 1');
    $statement->execute(['user_id' => $userId]);
    $row = $statement->fetch(PDO::FETCH_ASSOC);
    return [
        'id' => $row ? (string) $row['id'] : '0',
        'is_open' => $row && in_array($row['is_open'], [true, 1, '1', 't'], true),
        'at' => $row ? (new DateTimeImmutable($row['punched_at']))->setTimezone(new DateTimeZone('America/Sao_Paulo')) : null,
    ];
}

function wf_ponto_punch(PDO $pdo, int $userId, string $expectedId): ?array
{
    if (!preg_match('/^(0|[1-9][0-9]*)$/D', $expectedId)) {
        return null;
    }
    $pdo->beginTransaction();
    try {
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
        $statement = $pdo->prepare('INSERT INTO core_ponto_punches (user_id, is_open) VALUES (:user_id, :is_open)');
        $statement->bindValue(':user_id', $userId, PDO::PARAM_INT);
        $statement->bindValue(':is_open', !$status['is_open'], PDO::PARAM_BOOL);
        $statement->execute();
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

function wf_ponto_adjust(PDO $pdo, int $actorId, int $userId, string $punchId, string $expectedAt, DateTimeImmutable $newAt): bool
{
    if (!preg_match('/^[1-9][0-9]*$/D', $punchId)) {
        return false;
    }
    $pdo->beginTransaction();
    try {
        $statement = $pdo->prepare("SELECT id FROM core_users WHERE id = :id AND active = true AND username_normalized = 'adm' FOR UPDATE");
        $statement->execute(['id' => $actorId]);
        if (!$statement->fetchColumn()) {
            $pdo->rollBack();
            return false;
        }
        $statement = $pdo->prepare('SELECT id FROM core_users WHERE id = :id FOR UPDATE');
        $statement->execute(['id' => $userId]);
        if (!$statement->fetchColumn()) {
            $pdo->rollBack();
            return false;
        }
        $statement = $pdo->prepare('SELECT id, punched_at FROM core_ponto_effective_punches WHERE user_id = :user_id ORDER BY id');
        $statement->execute(['user_id' => $userId]);
        $rows = $statement->fetchAll(PDO::FETCH_ASSOC);
        $serverNow = new DateTimeImmutable((string) $pdo->query('SELECT clock_timestamp()')->fetchColumn());
        foreach ($rows as $index => $row) {
            if ((string) $row['id'] !== $punchId) {
                continue;
            }
            $previousAt = (new DateTimeImmutable($row['punched_at']))->setTimezone(new DateTimeZone('America/Sao_Paulo'));
            if ($previousAt->format('Y-m-d\TH:i:s.uP') !== $expectedAt || $newAt > $serverNow
                || ($index > 0 && $newAt < new DateTimeImmutable($rows[$index - 1]['punched_at']))
                || (isset($rows[$index + 1]) && $newAt > new DateTimeImmutable($rows[$index + 1]['punched_at']))) {
                $pdo->rollBack();
                return false;
            }
            if ($newAt == $previousAt) {
                $pdo->commit();
                return true;
            }
            $statement = $pdo->prepare('INSERT INTO core_ponto_adjustments (punch_id, actor_user_id, previous_at, adjusted_at) VALUES (:punch_id, :actor_id, :previous_at, :adjusted_at)');
            $statement->execute(['punch_id' => $punchId, 'actor_id' => $actorId, 'previous_at' => $previousAt->format('Y-m-d\TH:i:s.uP'), 'adjusted_at' => $newAt->format('Y-m-d\TH:i:s.uP')]);
            $pdo->commit();
            return true;
        }
        $pdo->rollBack();
        return false;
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
    // Include the nearest mark on each side to close intervals crossing the window.
    $statement = $pdo->prepare('SELECT id, is_open, punched_at, adjusted FROM core_ponto_effective_punches WHERE user_id = :user_id AND id >= COALESCE((SELECT id FROM core_ponto_effective_punches WHERE user_id = :previous_user AND punched_at < :window_start ORDER BY id DESC LIMIT 1), 0) AND id <= COALESCE((SELECT id FROM core_ponto_effective_punches WHERE user_id = :next_user AND punched_at >= :window_end ORDER BY id LIMIT 1), 9223372036854775807) ORDER BY id');
    $statement->execute([
        'user_id' => $userId, 'previous_user' => $userId, 'next_user' => $userId,
        'window_start' => $windowStart->format(DateTimeInterface::ATOM),
        'window_end' => $windowEnd->format(DateTimeInterface::ATOM),
    ]);
    $days = [];
    for ($date = $windowStart; $date < $windowEnd; $date = $date->modify('+1 day')) {
        $days[$date->format('Y-m-d')] = ['date' => $date, 'marks' => [], 'seconds' => 0, 'in_month' => $date >= $monthStart && $date <= $monthEnd];
    }
    $entry = null;
    while ($row = $statement->fetch(PDO::FETCH_ASSOC)) {
        $at = (new DateTimeImmutable($row['punched_at']))->setTimezone($timezone);
        $isOpen = in_array($row['is_open'], [true, 1, '1', 't'], true);
        $key = $at->format('Y-m-d');
        if (isset($days[$key])) {
            $days[$key]['marks'][] = ['id' => (string) $row['id'], 'type' => $isOpen ? 'entrada' : 'saida', 'at' => $at, 'adjusted' => in_array($row['adjusted'], [true, 1, '1', 't'], true)];
        }
        if ($isOpen) {
            $entry = $at;
        } elseif ($entry !== null) {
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
    $weeks = [];
    $monthSeconds = 0;
    foreach (array_chunk(array_values($days), 7) as $weekDays) {
        $seconds = 0;
        foreach ($weekDays as $day) {
            $seconds += $day['seconds'];
            if ($day['in_month']) {
                $monthSeconds += $day['seconds'];
            }
        }
        $weeks[] = ['start' => $weekDays[0]['date'], 'end' => $weekDays[6]['date'], 'seconds' => $seconds, 'days' => $weekDays];
    }
    return ['month_start' => $monthStart, 'month_end' => $monthEnd, 'month_seconds' => $monthSeconds, 'weeks' => $weeks];
}
