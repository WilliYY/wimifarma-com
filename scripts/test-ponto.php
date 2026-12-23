<?php
declare(strict_types=1);

require_once __DIR__ . '/../site/home-ponto-lib.php';

// This suite creates and removes only its own randomly named PostgreSQL schema.
$dsn = getenv('PONTO_TEST_DSN');
if (!$dsn) {
    fwrite(STDERR, "PONTO_TEST_DSN obrigatorio (PostgreSQL com permissao CREATE SCHEMA).\n");
    exit(2);
}
$pdo = new PDO($dsn, getenv('PONTO_TEST_USER') ?: null, getenv('PONTO_TEST_PASSWORD') ?: null, [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION]);
$schema = 'ponto_test_' . bin2hex(random_bytes(8));
$pdo->exec('CREATE SCHEMA ' . $schema);
$pdo->exec('SET search_path TO ' . $schema);
$checks = 0;
$assert = static function (bool $condition, string $description) use (&$checks): void {
    if (!$condition) {
        throw new RuntimeException($description);
    }
    $checks++;
};
$at = static fn(string $value): DateTimeImmutable => new DateTimeImmutable($value, new DateTimeZone('America/Sao_Paulo'));
$seed = static function (int $userId, bool $open, string $time) use ($pdo, $at): string {
    $statement = $pdo->prepare('INSERT INTO core_ponto_punches (user_id, is_open, punched_at) VALUES (?, ?, ?) RETURNING id');
    $statement->execute([$userId, $open ? 'true' : 'false', $at($time)->format(DateTimeInterface::ATOM)]);
    return (string) $statement->fetchColumn();
};
try {
    $pdo->exec("CREATE TABLE core_users (id BIGINT PRIMARY KEY, username_normalized TEXT, active BOOLEAN, role TEXT)");
    $sql = file_get_contents(__DIR__ . '/../ops/postgres/ponto.sql');
    $pdo->exec($sql);
    $pdo->exec($sql);
    $assert(true, 'Schema idempotente');
    $pdo->exec("INSERT INTO core_users VALUES (1, 'adm', true, 'admin'), (2, 'operador', true, 'user'), (3, 'farmacia', true, 'farmacia'), (4, 'inativo', false, 'user'), (5, 'calendario', true, 'user'), (6, 'Admin', true, 'admin'), (7, 'bordas', true, 'user')");

    $assert(wf_ponto_status($pdo, 2) === ['id' => '0', 'is_open' => false, 'at' => null], 'Estado inicial vazio');
    $entry = wf_ponto_punch($pdo, 2, '0');
    $assert($entry !== null && $entry['is_open'], 'Primeira entrada');
    $assert(wf_ponto_punch($pdo, 2, '0') === null, 'Retry e aba antiga nao duplicam entrada');
    $exit = wf_ponto_punch($pdo, 2, $entry['id']);
    $assert($exit !== null && !$exit['is_open'], 'Saida fecha entrada');
    $assert(wf_ponto_punch($pdo, 2, $entry['id']) === null, 'Retry nao cria nova entrada');
    foreach ([3, 4] as $blockedId) {
        try {
            wf_ponto_punch($pdo, $blockedId, '0');
            $assert(false, 'Conta inelegivel escreveu');
        } catch (DomainException $expected) {
            $assert(!$pdo->inTransaction(), 'Conta inelegivel reverte transacao');
        }
    }

    // Five days, two closed pairs per day: exactly 42 hours, with lunch excluded.
    foreach (['2020-06-29', '2020-06-30', '2020-07-01', '2020-07-02', '2020-07-03'] as $day) {
        $seed(5, true, $day . ' 08:00:00');
        $seed(5, false, $day . ' 12:00:00');
        $seed(5, true, $day . ' 13:00:00');
        $seed(5, false, $day . ' 17:24:00');
    }
    $nightId = $seed(5, true, '2020-07-31 23:30:00');
    $seed(5, false, '2020-08-01 00:30:00');
    $seed(5, true, '2020-08-02 08:00:00');
    $month = wf_ponto_month($pdo, 5, $at('2020-07-15'));
    $assert($month['weeks'][0]['seconds'] === 42 * 3600, 'Semana completa soma 42h, sem atribuir jornada a pessoa');
    $assert($month['month_seconds'] === (3 * (8 * 3600 + 24 * 60)) + 1800, 'Mes exclui junho e rateia meia-noite');
    $assert($month['month_start']->format('Y-m-d') === '2020-07-01' && $month['month_end']->format('Y-m-d') === '2020-07-31', 'Limites inclusivos do mes');
    $assert($month['weeks'][0]['start']->format('Y-m-d') === '2020-06-29' && $month['weeks'][4]['end']->format('Y-m-d') === '2020-08-02', 'Semanas completas segunda a domingo');
    $assert($month['weeks'][4]['seconds'] === 3600, 'Semana inclui agosto sem contar sessao aberta');
    $august = wf_ponto_month($pdo, 5, $at('2020-08-15'));
    $assert($august['month_seconds'] === 1800 && wf_ponto_status($pdo, 5)['is_open'], 'Batida anterior a janela e sessao aberta');
    $seed(7, true, '2020-06-28 23:00:00');
    $seed(7, false, '2020-06-29 01:00:00');
    $seed(7, true, '2020-08-02 23:00:00');
    $seed(7, false, '2020-08-03 01:00:00');
    $edges = wf_ponto_month($pdo, 7, $at('2020-07-15'));
    $assert($edges['weeks'][0]['seconds'] === 3600 && $edges['weeks'][4]['seconds'] === 3600 && $edges['month_seconds'] === 0, 'Pares iniciados antes e fechados depois da janela');

    $marks = $month['weeks'][4]['days'][4]['marks'];
    $assert($marks[0]['id'] === $nightId && !$marks[0]['adjusted'], 'Mark inclui ID e estado de ajuste');
    $canonical = $marks[0]['at']->format('Y-m-d\TH:i:s.uP');
    $assert(!wf_ponto_adjust($pdo, 2, 5, $nightId, $canonical, $at('2020-07-31 23:00:00')), 'Operador nao ajusta');
    $assert(!wf_ponto_adjust($pdo, 6, 5, $nightId, $canonical, $at('2020-07-31 23:00:00')), 'Perfil admin nao e mestre adm');
    $assert(!wf_ponto_adjust($pdo, 1, 5, $nightId, $canonical, $at('2020-08-01 01:00:00')), 'Ajuste nao ultrapassa proxima batida');
    $assert(!wf_ponto_adjust($pdo, 1, 5, $nightId, $canonical, $at('2020-07-01 08:00:00')), 'Ajuste nao antecede batida anterior');
    $assert(!wf_ponto_adjust($pdo, 1, 5, $nightId, $canonical, $at('2099-01-01')), 'Ajuste futuro rejeitado');
    $assert(wf_ponto_adjust($pdo, 1, 5, $nightId, $canonical, $at('2020-07-31 23:00:01')), 'Mestre ajusta batida existente');
    $assert(!wf_ponto_adjust($pdo, 1, 5, $nightId, $canonical, $at('2020-07-31 23:00:00')), 'Ajuste antigo nao sobrescreve ajuste recente');
    $changed = wf_ponto_month($pdo, 5, $at('2020-07-15'));
    $assert($changed['month_seconds'] === $month['month_seconds'] + 1799, 'Segundos preservados sem arredondamento de intervalo');
    $assert($changed['weeks'][4]['days'][4]['marks'][0]['adjusted'], 'Ajuste aparece no mark');
    $updatedAt = $changed['weeks'][4]['days'][4]['marks'][0]['at'];
    $assert(wf_ponto_adjust($pdo, 1, 5, $nightId, $updatedAt->format('Y-m-d\TH:i:s.uP'), $updatedAt), 'Ajuste identico confirma sem nova escrita');
    $assert((int) $pdo->query('SELECT count(*) FROM core_ponto_adjustments')->fetchColumn() === 1, 'Uma auditoria apenas');
    $original = new DateTimeImmutable((string) $pdo->query('SELECT punched_at FROM core_ponto_punches WHERE id = ' . (int) $nightId)->fetchColumn());
    $assert($original == $at('2020-07-31 23:30:00'), 'Original preservado');

    foreach (['UPDATE core_ponto_punches SET is_open = false', 'DELETE FROM core_ponto_punches', 'TRUNCATE core_ponto_punches, core_ponto_adjustments', 'DELETE FROM core_ponto_adjustments'] as $mutation) {
        try {
            $pdo->exec($mutation);
            $assert(false, 'Mutacao indevida aceita');
        } catch (PDOException $expected) {
            $assert(str_contains($expected->getMessage(), 'Batidas do Ponto sao imutaveis'), 'Historico protegido');
        }
    }
    echo "Ponto: {$checks} verificacoes passaram.\n";
} finally {
    if ($pdo->inTransaction()) {
        $pdo->rollBack();
    }
    $pdo->exec('SET search_path TO public');
    $pdo->exec('DROP SCHEMA ' . $schema . ' CASCADE');
}
