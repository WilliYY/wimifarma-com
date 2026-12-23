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
$calendarDay = static function (array $month, string $date): array {
    foreach ($month['weeks'] as $week) {
        foreach ($week['days'] as $day) {
            if ($day['date']->format('Y-m-d') === $date) {
                return $day;
            }
        }
    }
    throw new RuntimeException('Dia ausente no calendario: ' . $date);
};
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

    $proxyIp = '192.0.2.10';
    foreach ([
        [['REMOTE_ADDR' => '198.51.100.8', 'HTTP_X_REAL_IP' => '203.0.113.8', 'HTTP_X_FORWARDED_FOR' => '203.0.113.9'], '198.51.100.8'],
        [['REMOTE_ADDR' => $proxyIp, 'HTTP_X_REAL_IP' => '203.0.113.8', 'HTTP_X_FORWARDED_FOR' => '203.0.113.9'], '203.0.113.8'],
        [['REMOTE_ADDR' => $proxyIp, 'HTTP_X_FORWARDED_FOR' => '203.0.113.9'], null],
        [['REMOTE_ADDR' => $proxyIp, 'HTTP_X_REAL_IP' => 'invalido'], null],
        [['REMOTE_ADDR' => 'invalido', 'HTTP_X_REAL_IP' => '203.0.113.8'], null],
        [['REMOTE_ADDR' => '2001:db8::8'], '2001:db8::8'],
        [[], null],
    ] as [$server, $expectedIp]) {
        $assert(wf_ponto_origin($server, $proxyIp)['ip'] === $expectedIp, 'Origem usa somente peer direto ou X-Real-IP do proxy confiavel');
    }
    foreach ([
        [['HTTP_USER_AGENT' => 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)'], 'desktop'],
        [['HTTP_USER_AGENT' => 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)'], 'desktop'],
        [['HTTP_USER_AGENT' => 'Mozilla/5.0 (Linux; Android 14) Mobile'], 'mobile'],
        [['HTTP_USER_AGENT' => 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0)'], 'mobile'],
        [['HTTP_SEC_CH_UA_MOBILE' => '?1'], 'mobile'],
        [['HTTP_USER_AGENT' => 'Mozilla/5.0 (iPad; CPU OS 17_0) Mobile'], 'tablet'],
        [['HTTP_USER_AGENT' => 'Mozilla/5.0 (Linux; Android 14)'], 'tablet'],
        [['HTTP_USER_AGENT' => 'Dispositivo ficticio'], 'unknown'],
        [[], 'unknown'],
    ] as [$server, $expectedDevice]) {
        $assert(wf_ponto_origin($server, $proxyIp)['device'] === $expectedDevice, 'Classificacao de dispositivo preserva PC, celular, tablet ou desconhecido');
    }
    $pdo->exec("INSERT INTO core_users VALUES (26, 'origem', true, 'user'), (27, 'observacao', true, 'user'), (28, 'outra_observacao', true, 'user')");
    $savedServer = $_SERVER;
    try {
        $_SERVER = ['REMOTE_ADDR' => '198.51.100.44', 'HTTP_X_REAL_IP' => '203.0.113.44', 'HTTP_USER_AGENT' => 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)'];
        $originPunch = wf_ponto_punch($pdo, 26, '0');
        $assert($originPunch !== null && $originPunch['origin_ip'] === '198.51.100.44' && $originPunch['origin_device'] === 'desktop' && !$originPunch['manual'], 'Batida real retorna origem capturada no servidor');
        $storedOrigin = $pdo->query('SELECT host(origin_ip) AS ip, origin_device AS device FROM core_ponto_punches WHERE id = ' . (int) $originPunch['id'])->fetch(PDO::FETCH_ASSOC);
        $assert($storedOrigin === ['ip' => '198.51.100.44', 'device' => 'desktop'], 'Batida persiste origem real e ignora header forjado');
        $_SERVER = ['REMOTE_ADDR' => '203.0.113.45', 'HTTP_USER_AGENT' => 'Mozilla/5.0 (iPhone)'];
        $originStatus = wf_ponto_status($pdo, 26);
        $originCalendar = wf_ponto_month($pdo, 26);
        $originMark = $calendarDay($originCalendar, $originStatus['at']->format('Y-m-d'))['marks'][0];
        $assert($originStatus['origin_ip'] === '198.51.100.44' && $originStatus['origin_device'] === 'desktop' && $originMark['origin_ip'] === '198.51.100.44' && $originMark['origin_device'] === 'desktop', 'Leitura de origem nao usa a requisicao atual');
    } finally {
        $_SERVER = $savedServer;
    }

    $noteDay = '2020-07-10';
    $assert(wf_ponto_notes($pdo, 27, $noteDay, '2020-07-11') === [], 'Observacao inicial vazia');
    $assert(wf_ponto_save_note($pdo, 27, $noteDay, '0', '  Conferencia ficticia  '), 'Usuario cria observacao do dia');
    $firstNote = wf_ponto_notes($pdo, 27, $noteDay, '2020-07-11')[$noteDay];
    $firstRevision = (string) $firstNote['id'];
    $assert($firstNote['note'] === 'Conferencia ficticia', 'Observacao preserva texto normalizado');
    $assert(wf_ponto_save_note($pdo, 28, $noteDay, '0', 'Outra conta') && wf_ponto_save_note($pdo, 27, '2020-07-11', '0', 'Outro dia'), 'Observacoes independentes por usuario e dia');
    $assert(count(wf_ponto_notes($pdo, 27, $noteDay, '2020-07-11')) === 1 && wf_ponto_notes($pdo, 28, $noteDay, '2020-07-11')[$noteDay]['note'] === 'Outra conta', 'Consulta isola usuario e limite final exclusivo');
    $assert(wf_ponto_save_note($pdo, 27, $noteDay, $firstRevision, 'Conferencia ficticia'), 'Retry identico confirma observacao');
    $assert((int) $pdo->query("SELECT count(*) FROM core_ponto_notes WHERE user_id = 27 AND day = '2020-07-10'")->fetchColumn() === 1, 'Retry nao cria revisao redundante');
    $assert(!wf_ponto_save_note($pdo, 27, $noteDay, '0', 'Aba antiga'), 'Criacao antiga nao substitui observacao existente');
    $assert(wf_ponto_save_note($pdo, 27, $noteDay, $firstRevision, 'Conferencia revisada'), 'Edicao exige revisao atual');
    $editedNote = wf_ponto_notes($pdo, 27, $noteDay, '2020-07-11')[$noteDay];
    $assert((string) $editedNote['id'] !== $firstRevision && $editedNote['note'] === 'Conferencia revisada', 'Edicao gera nova revisao');
    $assert(!wf_ponto_save_note($pdo, 27, $noteDay, $firstRevision, 'Sobrescrita antiga'), 'Revisao anterior nao sobrescreve edicao');
    $noteCalendar = $calendarDay(wf_ponto_month($pdo, 27, $at('2020-07-15')), $noteDay);
    $assert($noteCalendar['note'] === 'Conferencia revisada' && $noteCalendar['note_id'] === (string) $editedNote['id'], 'Calendario mostra observacao e revisao atuais');
    $assert(wf_ponto_save_note($pdo, 27, $noteDay, (string) $editedNote['id'], ''), 'Remocao cria revisao vazia');
    $removedNote = wf_ponto_notes($pdo, 27, $noteDay, '2020-07-11')[$noteDay];
    $assert($removedNote['note'] === '' && (string) $removedNote['id'] !== (string) $editedNote['id'], 'Remocao preserva revisao e apaga texto visivel');
    $assert(!wf_ponto_save_note($pdo, 27, $noteDay, (string) $editedNote['id'], 'Restauracao antiga'), 'Revisao antiga nao ressuscita observacao removida');
    $assert((int) $pdo->query("SELECT count(*) FROM core_ponto_notes WHERE user_id = 27 AND day = '2020-07-10'")->fetchColumn() === 3, 'Criacao, edicao e remocao preservam historico');
    foreach ([3, 4, 999999] as $blockedId) {
        $assert(!wf_ponto_save_note($pdo, $blockedId, $noteDay, '0', 'Nao autorizado') && !$pdo->inTransaction(), 'Conta inelegivel nao grava observacao nem deixa transacao aberta');
    }
    foreach ([['2020-02-30', '0', 'Data invalida'], [$noteDay, '-1', 'Revisao invalida'], [$noteDay, (string) $removedNote['id'], str_repeat('a', 301)], [$noteDay, (string) $removedNote['id'], "Texto\0invalido"]] as [$day, $revision, $note]) {
        $assert(!wf_ponto_save_note($pdo, 27, $day, $revision, $note), 'Observacao rejeita data, revisao ou texto invalido');
    }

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
    $quick = wf_ponto_today($pdo, 5, $at('2020-07-03 18:00:00'));
    $assert($quick['seconds'] === 30240 && count($quick['marks']) === 4 && $quick['week_seconds'] === 42 * 3600, 'Atalho semanal atravessa a virada de mês, sem somar o almoço');
    $quick = wf_ponto_today($pdo, 5, $at('2020-08-02 09:00:00'));
    $assert($quick['week_seconds'] === 3600 && $quick['seconds'] === 0 && count($quick['marks']) === 1, 'Atalho conta a madrugada e mantém a entrada aberta sem duração');
    $assert(wf_ponto_today($pdo, 5, $at('2020-08-03'))['week_seconds'] === 0, 'Atalho reinicia a semana na segunda-feira');
    $assert($month['month_seconds'] === (3 * (8 * 3600 + 24 * 60)) + 1800, 'Mes exclui junho e rateia meia-noite');
    $assert($month['month_start']->format('Y-m-d') === '2020-07-01' && $month['month_end']->format('Y-m-d') === '2020-07-31', 'Limites inclusivos do mes');
    $assert($month['weeks'][0]['start']->format('Y-m-d') === '2020-06-29' && $month['weeks'][4]['end']->format('Y-m-d') === '2020-08-02', 'Semanas completas segunda a domingo');
    $assert($month['weeks'][4]['seconds'] === 3600, 'Semana inclui agosto sem contar sessao aberta');
    $august = wf_ponto_month($pdo, 5, $at('2020-08-15'));
    $assert($august['month_seconds'] === 1800 && wf_ponto_status($pdo, 5)['is_open'], 'Batida anterior a janela e sessao aberta');
    $dayPeriods = $calendarDay($month, '2020-07-01');
    $assert(array_column($dayPeriods['marks'], 'period_seconds') === [14400, 14400, 15840, 15840] && $dayPeriods['seconds'] === 30240, 'Entrada e saida mostram duracao do periodo sem duplicar total diario');
    $nightEntry = $calendarDay($month, '2020-07-31');
    $nightExit = $calendarDay($august, '2020-08-01');
    $assert($nightEntry['marks'][0]['period_seconds'] === 3600 && $nightExit['marks'][0]['period_seconds'] === 3600 && $nightEntry['seconds'] === 1800 && $nightExit['seconds'] === 1800, 'Overnight exibe periodo inteiro em ambas as batidas e rateia totais por dia');
    $assert($dayPeriods['marks'][0]['origin_ip'] === null && $dayPeriods['marks'][0]['origin_device'] === null && !$dayPeriods['marks'][0]['manual'], 'Batida legada mantem origem desconhecida sem inventar dados');
    $assert($calendarDay($august, '2020-08-02')['marks'][0]['period_seconds'] === null, 'Entrada aberta nao recebe duracao ficticia');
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
    $pdo->exec("INSERT INTO core_users SELECT n, 'desfazer_' || n, true, 'user' FROM generate_series(14, 25) n");
    $first = wf_ponto_punch($pdo, 14, '0');
    $assert(isset($first['undo']) && !$first['undo']['pair'] && $first['undo']['previous_at'] === null, 'Batida propria de hoje permite desfazer uma');
    $assert(!wf_ponto_undo($pdo, 15, $first['id']) && !wf_ponto_undo($pdo, 14, 'invalido'), 'Token invalido ou de outra conta nao desfaz');
    $assert(!wf_ponto_undo($pdo, 14, $first['id'], true), 'Desfazer par exige duas batidas elegiveis');
    $assert(wf_ponto_undo($pdo, 14, $first['id']), 'Usuario desfaz a propria entrada de hoje');
    $empty = wf_ponto_status($pdo, 14);
    $assert(str_starts_with($empty['id'], '0:u') && !$empty['is_open'] && $empty['at'] === null && !isset($empty['undo']), 'Vazio depois de desfazer preserva revisao');
    $assert(!wf_ponto_undo($pdo, 14, $first['id']) && wf_ponto_punch($pdo, 14, '0') === null, 'Retry e aba vazia anterior nao escrevem depois de desfazer');
    $assert((int) $pdo->query('SELECT count(*) FROM core_ponto_punches WHERE user_id = 14')->fetchColumn() === 1, 'Desfazer preserva batida original');
    $assert((int) $pdo->query('SELECT count(*) FROM core_ponto_undos WHERE actor_user_id = 14 AND created_at IS NOT NULL')->fetchColumn() === 1, 'Auditoria unica identifica usuario e momento');
    $again = wf_ponto_punch($pdo, 14, $empty['id']);
    $assert($again !== null && $again['is_open'], 'Pagina atualizada volta a registrar entrada');

    $pairEntry = wf_ponto_punch($pdo, 15, '0');
    $pairExit = wf_ponto_punch($pdo, 15, $pairEntry['id']);
    $assert($pairExit['undo']['pair'] && $pairExit['undo']['previous_at']->getTimezone()->getName() === 'America/Sao_Paulo', 'Par de cliques proximos oferece as duas batidas no fuso correto');
    $assert(wf_ponto_undo($pdo, 15, $pairExit['id'], true), 'Desfaz par atomico');
    $assert(!wf_ponto_status($pdo, 15)['is_open'] && wf_ponto_month($pdo, 15)['month_seconds'] === 0, 'Par desfeito sai do calendario e dos totais');
    $assert((int) $pdo->query('SELECT count(*) FROM core_ponto_undos WHERE actor_user_id = 15')->fetchColumn() === 2, 'Cada original do par recebe auditoria');

    $todayStart = $at($today);
    $serverNow = new DateTimeImmutable((string) $pdo->query('SELECT clock_timestamp()')->fetchColumn());
    $elapsedToday = $serverNow->getTimestamp() - $todayStart->getTimestamp();
    // Boundary fixtures need enough elapsed time in the actual Sao Paulo day.
    if ($elapsedToday >= 61) {
        $start = $serverNow->modify('-61 seconds')->setTimezone(new DateTimeZone('America/Sao_Paulo'));
        $base = $seed(16, true, $start->format(DateTimeInterface::ATOM));
        $closed = $seed(16, false, $start->modify('+60 seconds')->format(DateTimeInterface::ATOM));
        $near = wf_ponto_status($pdo, 16);
        $assert($near['undo']['pair'], 'Limite de 60 segundos permite desfazer par');
        $assert(wf_ponto_month($pdo, 16)['month_seconds'] === 60, 'Par elegivel conta seus segundos antes de desfazer');
        $assert(wf_ponto_undo($pdo, 16, $near['id']), 'Saida pode ser desfeita sozinha');
        $restored = wf_ponto_status($pdo, 16);
        $assert($restored['is_open'] && str_starts_with($restored['id'], $base . ':u'), 'Desfazer saida restaura entrada com nova revisao');
        $assert(wf_ponto_punch($pdo, 16, $base) === null && !wf_ponto_undo($pdo, 16, $near['id']), 'Retorno ao mesmo ID nao revalida abas antigas');
        $assert(wf_ponto_month($pdo, 16)['month_seconds'] === 0, 'Jornada novamente aberta nao soma duracao fechada');
        $calendar = wf_ponto_month($pdo, 16);
        $remainingIds = [];
        foreach ($calendar['weeks'] as $week) {
            foreach ($week['days'] as $day) {
                foreach ($day['marks'] as $mark) {
                    $remainingIds[] = $mark['id'];
                }
            }
        }
        $assert($remainingIds === [$base], 'Calendario conserva ID real e omite a batida desfeita');
        $seed(17, true, $start->format(DateTimeInterface::ATOM));
        $seed(17, false, $start->modify('+61 seconds')->format(DateTimeInterface::ATOM));
        $far = wf_ponto_status($pdo, 17);
        $assert(!$far['undo']['pair'] && !wf_ponto_undo($pdo, 17, $far['id'], true), '61 segundos bloqueiam desfazer par sem retirar a ultima');
    }

    $old = $seed(18, true, $todayStart->modify('-1 second')->format(DateTimeInterface::ATOM));
    $assert(!isset(wf_ponto_status($pdo, 18)['undo']) && !wf_ponto_undo($pdo, 18, $old), 'Batida do dia anterior nao pode ser desfeita');
    $future = $seed(19, true, $serverNow->modify('+1 day')->format(DateTimeInterface::ATOM));
    $assert(!isset(wf_ponto_status($pdo, 19)['undo']) && !wf_ponto_undo($pdo, 19, $future), 'Batida futura nao pode ser desfeita');
    $legacyStatement = $pdo->prepare('INSERT INTO core_ponto_punches (user_id, is_open, recorded_at) VALUES (20, true, NULL) RETURNING id');
    $legacyStatement->execute();
    $legacy = (string) $legacyStatement->fetchColumn();
    $assert(wf_ponto_undo($pdo, 20, $legacy), 'Batida pessoal legada de hoje sem recorded_at continua elegivel');
    $manualStatement = $pdo->prepare('INSERT INTO core_ponto_punches (user_id, is_open, actor_user_id) VALUES (21, true, 1) RETURNING id');
    $manualStatement->execute();
    $manual = (string) $manualStatement->fetchColumn();
    $assert(!isset(wf_ponto_status($pdo, 21)['undo']) && !wf_ponto_undo($pdo, 21, $manual), 'Inclusao do mestre nao pode ser desfeita pelo funcionario');
    $adjusted = wf_ponto_punch($pdo, 22, '0');
    $statement = $pdo->prepare('INSERT INTO core_ponto_adjustments (punch_id, actor_user_id, previous_at, adjusted_at) VALUES (?, 1, ?, ?)');
    $statement->execute([$adjusted['id'], $adjusted['at']->format(DateTimeInterface::ATOM), $adjusted['at']->format(DateTimeInterface::ATOM)]);
    $assert(!isset(wf_ponto_status($pdo, 22)['undo']) && !wf_ponto_undo($pdo, 22, $adjusted['id']), 'Qualquer auditoria de ajuste bloqueia desfazer');
    $reclassified = wf_ponto_punch($pdo, 23, '0');
    $statement = $pdo->prepare("INSERT INTO core_ponto_reclassifications (punch_id, actor_user_id, previous_open, adjusted_open, confirmation_token) VALUES (?, 1, true, false, 'teste')");
    $statement->execute([$reclassified['id']]);
    $reclassified = wf_ponto_status($pdo, 23);
    $assert(!isset($reclassified['undo']) && !wf_ponto_undo($pdo, 23, $reclassified['id']), 'Reclassificacao do mestre bloqueia desfazer');
    $inactive = wf_ponto_punch($pdo, 24, '0');
    $institutional = wf_ponto_punch($pdo, 25, '0');
    $pdo->exec("UPDATE core_users SET active = false WHERE id = 24; UPDATE core_users SET role = 'farmacia' WHERE id = 25");
    $assert(!wf_ponto_undo($pdo, 24, $inactive['id']) && !isset(wf_ponto_status($pdo, 24)['undo']), 'Conta desativada perde permissao para desfazer');
    $assert(!wf_ponto_undo($pdo, 25, $institutional['id']) && !isset(wf_ponto_status($pdo, 25)['undo']), 'Conta institucional nao pode desfazer');
    $assert(!wf_ponto_undo($pdo, 999999, '0'), 'Conta inexistente nao pode desfazer');
    foreach (["UPDATE core_ponto_notes SET note = 'Alterado'", 'DELETE FROM core_ponto_notes', 'TRUNCATE core_ponto_notes'] as $mutation) {
        try {
            $pdo->exec($mutation);
            $assert(false, 'Mutacao de observacao aceita');
        } catch (PDOException $expected) {
            $assert(str_contains($expected->getMessage(), 'Batidas do Ponto sao imutaveis'), 'Historico de observacoes protegido');
        }
    }
    $assert(wf_ponto_notes($pdo, 27, $noteDay, '2020-07-11')[$noteDay]['note'] === '' && (int) $pdo->query("SELECT count(*) FROM core_ponto_notes WHERE user_id = 27 AND day = '2020-07-10'")->fetchColumn() === 3, 'Mutacoes bloqueadas preservam remocao e historico das observacoes');
    foreach (['UPDATE core_ponto_punches SET is_open = false', 'DELETE FROM core_ponto_punches', 'TRUNCATE core_ponto_punches, core_ponto_adjustments, core_ponto_reclassifications, core_ponto_undos', 'DELETE FROM core_ponto_adjustments', 'DELETE FROM core_ponto_days_off', 'UPDATE core_ponto_days_off SET day_off = false', 'TRUNCATE core_ponto_days_off', 'DELETE FROM core_ponto_reclassifications', 'UPDATE core_ponto_reclassifications SET adjusted_open = true', 'TRUNCATE core_ponto_reclassifications', 'UPDATE core_ponto_undos SET actor_user_id = 1', 'DELETE FROM core_ponto_undos', 'TRUNCATE core_ponto_undos'] as $mutation) {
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
