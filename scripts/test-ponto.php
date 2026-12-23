<?php
declare(strict_types=1);

require_once __DIR__ . '/../site/home-ponto-controller.php';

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
    $pdo->exec("INSERT INTO core_users VALUES (1, 'adm', true, 'admin'), (2, 'operador', true, 'user'), (3, 'farmacia', true, 'farmacia'), (4, 'inativo', false, 'user'), (5, 'calendario', true, 'user'), (6, 'Admin', true, 'admin'), (7, 'bordas', true, 'user'), (8, 'correcao', true, 'user'), (9, 'folga', true, 'user'), (10, 'folga_hoje', true, 'user')");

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

    $assert(!wf_ponto_add_missing($pdo, 2, 8, $at('2020-07-10 08:00'), $at('2020-07-10 12:00')), 'Operador nao inclui batida');
    $assert(!wf_ponto_add_missing($pdo, 6, 8, $at('2020-07-10 08:00'), $at('2020-07-10 12:00')), 'Perfil admin nao inclui batida');
    $assert(!wf_ponto_add_missing($pdo, 1, 3, $at('2020-07-10 08:00'), null), 'Nao inclui para conta institucional');
    $assert(!wf_ponto_add_missing($pdo, 1, 4, $at('2020-07-10 08:00'), null), 'Nao inclui para conta inativa');
    $assert(!wf_ponto_add_missing($pdo, 1, 8, null, null), 'Inclusao vazia rejeitada');
    $assert(!wf_ponto_add_missing($pdo, 1, 8, null, $at('2020-07-10 12:00')), 'Saida sem entrada rejeitada');
    $assert(!wf_ponto_add_missing($pdo, 1, 8, $at('2099-07-10 08:00'), null), 'Inclusao futura rejeitada');
    $assert(!wf_ponto_add_missing($pdo, 1, 8, $at('2020-07-10 12:00'), $at('2020-07-10 08:00')), 'Par invertido rejeitado');
    $assert(!wf_ponto_add_missing($pdo, 1, 8, $at('2020-07-10 08:00'), $at('2020-07-10 08:00')), 'Par sem duracao rejeitado');
    $assert(wf_ponto_add_missing($pdo, 1, 8, $at('2020-07-10 08:00'), $at('2020-07-10 12:00')), 'Mestre inclui par esquecido');
    $latest = wf_ponto_status($pdo, 8);
    $_POST = ['ponto_dia' => '2020-07-10', 'ponto_entrada' => '09:00', 'ponto_saida' => '10:15'];
    $rejected = wf_home_ponto_admin_write($pdo, 1, 8, 'ponto_incluir');
    $assert(!$rejected['ok'] && $rejected['retry'] === ['target' => 8, 'day' => '2020-07-10', 'entry' => '09:00', 'exit' => '10:15'], 'Sobreposicao devolve horarios para corrigir no mesmo dia e usuario');
    $_POST = ['ponto_batida' => $latest['id'], 'ponto_expected_at' => $latest['at']->format('Y-m-d\TH:i:s.uP'), 'ponto_novo_horario' => '2020-07-10T07:00'];
    $rejected = wf_home_ponto_admin_write($pdo, 1, 8, 'ponto_ajustar');
    $assert(!$rejected['ok'] && $rejected['retry']['id'] === $latest['id'] && $rejected['retry']['value'] === '2020-07-10T07:00:00', 'Ajuste rejeitado preserva a tentativa para revisao');
    $_POST['ponto_expected_at'] = 'invalido';
    $rejected = wf_home_ponto_admin_write($pdo, 1, 8, 'ponto_ajustar');
    $assert(!$rejected['ok'] && !isset($rejected['retry']), 'Dados invalidos nao retornam ao formulario');
    $assert(wf_ponto_status($pdo, 8) == $latest, 'Tentativas recusadas preservam horario e estado da jornada');
    $_POST = [];
    $assert(wf_ponto_add_missing($pdo, 1, 8, $at('2020-07-10 08:00'), $at('2020-07-10 12:00')), 'Retry do par confirma');
    $assert((int) $pdo->query('SELECT count(*) FROM core_ponto_punches WHERE user_id = 8')->fetchColumn() === 2, 'Retry nao duplica par');
    $assert((int) $pdo->query('SELECT count(*) FROM core_ponto_punches WHERE user_id = 8 AND actor_user_id = 1 AND recorded_at > punched_at')->fetchColumn() === 2, 'Inclusao distingue autor, momento de correcao e hora trabalhada');
    $assert(wf_ponto_add_missing($pdo, 1, 8, $at('2020-06-28 23:00'), $at('2020-06-29 01:00')), 'Par retroativo pode ter ID maior');
    $assert(wf_ponto_status($pdo, 8)['id'] === $latest['id'], 'Estado atual segue horario e nao serial');
    $retroMonth = wf_ponto_month($pdo, 8, $at('2020-07-15'));
    $assert($retroMonth['month_seconds'] === 4 * 3600 && $retroMonth['weeks'][0]['seconds'] === 3600, 'Janela inclui fronteira retroativa com ID maior');
    $assert($retroMonth['weeks'][1]['days'][4]['marks'][0]['adjusted'], 'Batida incluida pelo mestre identificada como correcao');
    $retroId = $retroMonth['weeks'][0]['days'][0]['marks'][0]['id'];
    $retroAt = $retroMonth['weeks'][0]['days'][0]['marks'][0]['at'];
    $assert(wf_ponto_adjust($pdo, 1, 8, $retroId, $retroAt->format('Y-m-d\TH:i:s.uP'), $at('2020-06-29 02:00')), 'Ajuste considera vizinhos cronologicos apos inclusao retroativa');
    $assert(wf_ponto_add_missing($pdo, 1, 8, $at('2020-06-28 23:00'), $at('2020-06-29 01:00')), 'Retry usa horarios originais mesmo depois de ajuste');
    $assert((int) $pdo->query('SELECT count(*) FROM core_ponto_punches WHERE user_id = 8')->fetchColumn() === 4, 'Retry apos ajuste nao recria jornada original');
    $assert(!wf_ponto_adjust($pdo, 1, 8, $retroId, $at('2020-06-29 02:00')->format('Y-m-d\TH:i:s.uP'), $at('2020-07-10 08:00')), 'Empate de horario nao inverte ordem por ID retroativo');
    $assert(!wf_ponto_add_missing($pdo, 1, 8, $at('2020-07-10 09:00'), $at('2020-07-10 13:00')), 'Sobreposicao com par existente rejeitada');
    $assert(!wf_ponto_add_missing($pdo, 1, 8, $at('2020-07-10 08:00'), $at('2020-07-10 13:00')), 'Retry parcial nao altera par');
    $assert(wf_ponto_add_missing($pdo, 1, 8, $at('2020-07-10 13:00'), null), 'Entrada avulsa aceita');
    $assert(!wf_ponto_add_missing($pdo, 1, 8, $at('2020-07-10 14:00'), null), 'Segunda entrada consecutiva rejeitada');
    $assert(wf_ponto_add_missing($pdo, 1, 8, null, $at('2020-07-10 17:00')), 'Saida avulsa fecha jornada');
    $assert(wf_ponto_add_missing($pdo, 1, 8, null, $at('2020-07-10 17:00')), 'Retry de horario avulso confirma');
    $assert(!wf_ponto_add_missing($pdo, 1, 8, $at('2020-07-10 08:00'), $at('2020-07-10 17:00')), 'Retry nao combina extremos de dois pares distintos');
    $assert(wf_ponto_add_missing($pdo, 1, 1, $at('2020-07-11 08:00'), $at('2020-07-11 09:00')), 'Mestre inclui o proprio par');
    $assert(!wf_ponto_set_day_off($pdo, 2, 9, '2020-07-05', true), 'Operador nao marca folga');
    $assert(!wf_ponto_set_day_off($pdo, 6, 9, '2020-07-05', true), 'Perfil admin nao marca folga');
    $assert(!wf_ponto_set_day_off($pdo, 1, 9, '2020-02-30', true), 'Data de folga invalida rejeitada');
    $assert(!wf_ponto_set_day_off($pdo, 1, 8, '2020-07-10', true), 'Folga sobre batidas rejeitada');
    $assert(wf_ponto_add_missing($pdo, 1, 9, $at('2020-07-01 23:00'), $at('2020-07-03 01:00')), 'Par atravessa dia sem batidas');
    $assert(!wf_ponto_set_day_off($pdo, 1, 9, '2020-07-02', true), 'Folga sobre periodo sem batida no dia rejeitada');
    $assert(wf_ponto_set_day_off($pdo, 1, 9, '2099-07-05', true), 'Folga futura aceita');
    $assert(wf_ponto_set_day_off($pdo, 1, 9, '2020-07-05', true), 'Folga passada aceita');
    $assert(wf_ponto_set_day_off($pdo, 1, 9, '2020-07-05', true), 'Retry de folga confirma sem duplicar');
    $assert((int) $pdo->query('SELECT count(*) FROM core_ponto_days_off WHERE user_id = 9')->fetchColumn() === 2, 'Folgas idempotentes');
    $offMonth = wf_ponto_month($pdo, 9, $at('2020-07-15'));
    $assert($offMonth['weeks'][0]['days'][6]['day_off'], 'Folga aparece no calendario');
    $assert(!wf_ponto_add_missing($pdo, 1, 9, $at('2020-07-05 08:00'), $at('2020-07-05 12:00')), 'Inclusao em folga exige desmarcar');
    $assert(!wf_ponto_add_missing($pdo, 1, 9, $at('2020-07-04 23:00'), $at('2020-07-06 01:00')), 'Inclusao nao atravessa folga silenciosamente');
    $assert(wf_ponto_add_missing($pdo, 1, 9, $at('2020-07-04 23:00'), null), 'Entrada anterior a folga aceita');
    $assert(!wf_ponto_add_missing($pdo, 1, 9, null, $at('2020-07-06 01:00')), 'Saida avulsa nao fecha jornada atravessando folga');
    $assert(wf_ponto_add_missing($pdo, 1, 9, null, $at('2020-07-04 23:30')), 'Saida avulsa fora da folga aceita');
    $beforeOff = wf_ponto_status($pdo, 9);
    $assert(!wf_ponto_adjust($pdo, 1, 9, $beforeOff['id'], $beforeOff['at']->format('Y-m-d\TH:i:s.uP'), $at('2020-07-06 01:00')), 'Ajuste nao atravessa folga silenciosamente');
    $assert(wf_ponto_set_day_off($pdo, 1, 9, '2020-07-05', false), 'Mestre desmarca folga');
    $assert((int) $pdo->query("SELECT count(*) FROM core_ponto_days_off WHERE user_id = 9 AND day = '2020-07-05'")->fetchColumn() === 2, 'Desmarcar preserva historico');
    $assert(!wf_ponto_month($pdo, 9, $at('2020-07-15'))['weeks'][0]['days'][6]['day_off'], 'Calendario usa ultimo evento de folga');
    $today = (new DateTimeImmutable((string) $pdo->query('SELECT clock_timestamp()')->fetchColumn()))->setTimezone(new DateTimeZone('America/Sao_Paulo'))->format('Y-m-d');
    $assert(wf_ponto_set_day_off($pdo, 1, 10, $today, true), 'Mestre marca folga de hoje');
    $assert(wf_ponto_punch($pdo, 10, '0') !== null, 'Folga nao bloqueia batida legitima');
    $offToday = wf_ponto_month($pdo, 10);
    foreach ($offToday['weeks'] as $week) {
        foreach ($week['days'] as $day) {
            if ($day['date']->format('Y-m-d') === $today) {
                $assert($day['day_off'] && count($day['marks']) === 1, 'Batida preserva folga e historico');
            }
        }
    }
    $pdo->exec("INSERT INTO core_users VALUES (11, 'reclassificar', true, 'user'), (12, 'concorrencia', true, 'user'), (13, 'reclassificar_folga', true, 'user')");
    $seed(11, true, '2020-07-10 08:00');
    $middle = $seed(11, false, '2020-07-10 13:00');
    $last = $seed(11, true, '2020-07-10 17:00');
    $oldStatus = wf_ponto_status($pdo, 11);
    $preview = null;
    $assert(!wf_ponto_add_missing($pdo, 1, 11, null, $at('2020-07-10 12:00'), null, $preview), 'Avulsa historica exige confirmacao para reclassificar posteriores');
    $assert(is_array($preview) && preg_match('/^[a-f0-9]{64}$/D', $preview['token']) === 1, 'Previa identifica estado e parametros por SHA256');
    $assert($preview['changes'] === [['at' => '2020-07-10 13:00:00', 'open' => true], ['at' => '2020-07-10 17:00:00', 'open' => false]], 'Previa mostra exatamente horarios e novas direcoes no Brasil');
    $token = $preview['token'];
    $assert((int) $pdo->query('SELECT count(*) FROM core_ponto_punches WHERE user_id = 11')->fetchColumn() === 3 && (int) $pdo->query('SELECT count(*) FROM core_ponto_reclassifications')->fetchColumn() === 0, 'Previa nao grava batida nem auditoria');
    $assert(!wf_ponto_add_missing($pdo, 1, 11, $at('2020-07-10 12:00'), null, null, $preview) && $preview === null, 'Direcao diferente da esperada antes da inclusao rejeitada');
    $assert(!wf_ponto_add_missing($pdo, 1, 11, null, $at('2020-07-10 11:00'), $token), 'Confirmacao nao autoriza parametros diferentes');
    $assert(wf_ponto_add_missing($pdo, 1, 11, null, $at('2020-07-10 12:00'), $token), 'Confirmacao exata inclui e reclassifica em uma transacao');
    $assert((int) $pdo->query('SELECT count(*) FROM core_ponto_punches WHERE user_id = 11')->fetchColumn() === 4, 'Reclassificacao nao cria batidas ficticias');
    $assert((int) $pdo->query("SELECT count(*) FROM core_ponto_reclassifications WHERE actor_user_id = 1 AND confirmation_token = '" . $token . "'")->fetchColumn() === 2, 'Auditoria identifica autor e confirmacao das duas direcoes');
    $originalDirection = $pdo->query('SELECT is_open FROM core_ponto_punches WHERE id = ' . (int) $middle)->fetchColumn();
    $assert(!in_array($originalDirection, [true, 1, '1', 't'], true), 'Direcao original da batida permanece imutavel');
    $correctedMonth = wf_ponto_month($pdo, 11, $at('2020-07-15'));
    $correctedMarks = $correctedMonth['weeks'][1]['days'][4]['marks'];
    $assert($correctedMonth['month_seconds'] === 8 * 3600 && $correctedMarks[2]['type'] === 'entrada' && $correctedMarks[3]['type'] === 'saida' && $correctedMarks[2]['adjusted'] && $correctedMarks[3]['adjusted'], 'View e totais refletem reclassificacoes auditadas');
    $newStatus = wf_ponto_status($pdo, 11);
    $assert(str_starts_with($newStatus['id'], $last . ':') && !$newStatus['is_open'], 'Status muda revisao mesmo preservando ID da ultima batida');
    $assert(wf_ponto_punch($pdo, 11, $oldStatus['id']) === null, 'Pagina anterior a reclassificacao nao bate na direcao antiga');
    $assert(!wf_ponto_add_missing($pdo, 1, 11, null, $at('2020-07-10 12:00'), $token, $preview) && $preview === null, 'Token obsoleto rejeitado mesmo quando inclusao virou retry sem reclassificacao');
    $assert(wf_ponto_add_missing($pdo, 1, 11, null, $at('2020-07-10 12:00')), 'Retry sem token nao duplica correcao confirmada');
    $assert(wf_ponto_punch($pdo, 11, $newStatus['id']) !== null, 'Pagina atualizada aceita batida com revisao atual');

    $seed(12, true, '2020-07-10 08:00');
    $concurrentMark = $seed(12, false, '2020-07-10 13:00');
    $seed(12, true, '2020-07-10 17:00');
    $assert(!wf_ponto_add_missing($pdo, 1, 12, null, $at('2020-07-10 12:00'), null, $preview) && $preview !== null, 'Prepara confirmacao antes de escrita concorrente');
    $token = $preview['token'];
    $assert(wf_ponto_set_day_off($pdo, 1, 12, '2099-07-05', true), 'Altera estado de folgas entre previa e confirmacao');
    $assert(!wf_ponto_add_missing($pdo, 1, 12, null, $at('2020-07-10 12:00'), $token), 'Folga concorrente invalida token sem gravar');
    $assert(!wf_ponto_add_missing($pdo, 1, 12, null, $at('2020-07-10 12:00'), null, $preview) && $preview !== null, 'Prepara nova confirmacao no estado atual');
    $token = $preview['token'];
    $assert(wf_ponto_adjust($pdo, 1, 12, $concurrentMark, $at('2020-07-10 13:00')->format('Y-m-d\TH:i:s.uP'), $at('2020-07-10 13:05')), 'Altera horario entre previa e confirmacao');
    $assert(!wf_ponto_add_missing($pdo, 1, 12, null, $at('2020-07-10 12:00'), $token), 'Ajuste concorrente invalida confirmacao anterior');
    $assert((int) $pdo->query('SELECT count(*) FROM core_ponto_punches WHERE user_id = 12')->fetchColumn() === 3, 'Confirmacoes obsoletas nao deixam inclusao parcial');

    $seed(13, true, '2020-07-10 08:00');
    $seed(13, false, '2020-07-10 12:00');
    $seed(13, true, '2020-07-12 08:00');
    $seed(13, false, '2020-07-12 12:00');
    $assert(wf_ponto_set_day_off($pdo, 1, 13, '2020-07-11', true), 'Folga em intervalo originalmente livre');
    $assert(!wf_ponto_add_missing($pdo, 1, 13, null, $at('2020-07-10 10:00'), null, $preview) && $preview === null, 'Reclassificacao que atravessa folga rejeitada antes da previa');
    $assert((int) $pdo->query('SELECT count(*) FROM core_ponto_punches WHERE user_id = 13')->fetchColumn() === 4, 'Conflito com folga preserva todas as batidas');
    foreach (['UPDATE core_ponto_punches SET is_open = false', 'DELETE FROM core_ponto_punches', 'TRUNCATE core_ponto_punches, core_ponto_adjustments, core_ponto_reclassifications', 'DELETE FROM core_ponto_adjustments', 'DELETE FROM core_ponto_days_off', 'UPDATE core_ponto_days_off SET day_off = false', 'TRUNCATE core_ponto_days_off', 'DELETE FROM core_ponto_reclassifications', 'UPDATE core_ponto_reclassifications SET adjusted_open = true', 'TRUNCATE core_ponto_reclassifications'] as $mutation) {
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
