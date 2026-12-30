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
    $pdo->exec("CREATE TABLE core_users (id BIGINT PRIMARY KEY, username_normalized TEXT, active BOOLEAN, role TEXT, display_name TEXT)");
    $sql = file_get_contents(__DIR__ . '/../ops/postgres/ponto.sql');
    $pdo->exec($sql);
    $pdo->exec($sql);
    $pdo->exec(file_get_contents(__DIR__ . '/../ops/postgres/ponto-xp.sql'));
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
    // Freeze the test schema's clock so this does not depend on the speed of the runner.
    $pdo->exec("ALTER TABLE core_ponto_punches ALTER COLUMN punched_at SET DEFAULT TIMESTAMPTZ '2020-07-10 08:00:00-03'");
    $entry = wf_ponto_punch($pdo, 2, '0');
    $assert($entry !== null && $entry['is_open'], 'Primeira entrada');
    $assert(wf_ponto_punch($pdo, 2, '0') === null, 'Retry e aba antiga nao duplicam entrada');
    $events = $pdo->query('SELECT count(*) FROM core_ponto_xp_outbox')->fetchColumn();
    $assert(wf_ponto_punch($pdo, 2, $entry['id']) === null && wf_ponto_status($pdo, 2) == $entry, 'Batida rápida no mesmo segundo não fecha a jornada');
    $assert($pdo->query('SELECT count(*) FROM core_ponto_xp_outbox')->fetchColumn() === $events, 'Batida rápida recusada não gera XP');
    $pdo->exec("ALTER TABLE core_ponto_punches ALTER COLUMN punched_at SET DEFAULT TIMESTAMPTZ '2020-07-10 08:00:01-03'");
    $exit = wf_ponto_punch($pdo, 2, $entry['id']);
    $pdo->exec("ALTER TABLE core_ponto_punches ALTER COLUMN punched_at SET DEFAULT date_trunc('second', clock_timestamp())");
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
    $assert(!wf_ponto_adjust($pdo, 2, 5, $nightId, $canonical, $at('2020-07-31 23:00:00'), $marks[0]['edit_revision']), 'Operador nao ajusta');
    $assert(!wf_ponto_adjust($pdo, 6, 5, $nightId, $canonical, $at('2020-07-31 23:00:00'), $marks[0]['edit_revision']), 'Perfil admin nao e mestre adm');
    $assert(!wf_ponto_adjust($pdo, 1, 5, $nightId, $canonical, $at('2020-08-01 01:00:00'), $marks[0]['edit_revision']), 'Ajuste nao ultrapassa proxima batida');
    $assert(!wf_ponto_adjust($pdo, 1, 5, $nightId, $canonical, $at('2020-08-01 00:30:00'), $marks[0]['edit_revision']), 'Entrada não coincide com saída do mês seguinte, mesmo com ID menor');
    $assert(!wf_ponto_adjust($pdo, 1, 5, $nightId, $canonical, $at('2020-07-01 08:00:00'), $marks[0]['edit_revision']), 'Ajuste nao antecede batida anterior');
    $assert(!wf_ponto_adjust($pdo, 1, 5, $nightId, $canonical, $at('2099-01-01'), $marks[0]['edit_revision']), 'Ajuste futuro rejeitado');
    $assert(wf_ponto_adjust($pdo, 1, 5, $nightId, $canonical, $at('2020-07-31 23:00:01'), $marks[0]['edit_revision']), 'Mestre ajusta batida existente');
    $assert(!wf_ponto_adjust($pdo, 1, 5, $nightId, $canonical, $at('2020-07-31 23:00:00'), $marks[0]['edit_revision']), 'Ajuste antigo nao sobrescreve ajuste recente');
    $changed = wf_ponto_month($pdo, 5, $at('2020-07-15'));
    $assert($changed['month_seconds'] === $month['month_seconds'] + 1799, 'Segundos preservados sem arredondamento de intervalo');
    $assert($changed['weeks'][4]['days'][4]['marks'][0]['adjusted'], 'Ajuste aparece no mark');
    $updatedAt = $changed['weeks'][4]['days'][4]['marks'][0]['at'];
    $assert(wf_ponto_adjust($pdo, 1, 5, $nightId, $updatedAt->format('Y-m-d\TH:i:s.uP'), $updatedAt, $changed['weeks'][4]['days'][4]['marks'][0]['edit_revision']), 'Ajuste identico confirma sem nova escrita');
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
    $_POST = ['ponto_batida' => $latest['id'], 'ponto_expected_at' => $latest['at']->format('Y-m-d\TH:i:s.uP'), 'ponto_novo_horario' => '2020-07-10T12:30'];
    $assert(!wf_home_ponto_admin_write($pdo, 1, 8, 'ponto_ajustar')['ok'], 'Formulário antigo sem revisão não ajusta a batida');
    $_POST['ponto_expected_revision'] = 'saida:0:0';
    $_POST['ponto_novo_horario'] = '2020-07-10T08:00';
    $rejected = wf_home_ponto_admin_write($pdo, 1, 8, 'ponto_ajustar');
    $assert(!$rejected['ok'] && $rejected['retry']['revision'] === 'saida:0:0', 'Saída não pode coincidir com a entrada anterior');
    $_POST['ponto_novo_horario'] = '2020-07-10T07:00';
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
    $assert(wf_ponto_adjust($pdo, 1, 8, $retroId, $retroAt->format('Y-m-d\TH:i:s.uP'), $at('2020-06-29 02:00'), $retroMonth['weeks'][0]['days'][0]['marks'][0]['edit_revision']), 'Ajuste considera vizinhos cronologicos apos inclusao retroativa');
    $assert(wf_ponto_add_missing($pdo, 1, 8, $at('2020-06-28 23:00'), $at('2020-06-29 01:00')), 'Retry usa horarios originais mesmo depois de ajuste');
    $assert((int) $pdo->query('SELECT count(*) FROM core_ponto_punches WHERE user_id = 8')->fetchColumn() === 4, 'Retry apos ajuste nao recria jornada original');
    $assert(!wf_ponto_adjust($pdo, 1, 8, $retroId, $at('2020-06-29 02:00')->format('Y-m-d\TH:i:s.uP'), $at('2020-07-10 08:00'), wf_ponto_today($pdo, 8, $at('2020-06-29'))['marks'][0]['edit_revision']), 'Empate de horario nao inverte ordem por ID retroativo');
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
    $assert(!wf_ponto_adjust($pdo, 1, 9, $beforeOff['id'], $beforeOff['at']->format('Y-m-d\TH:i:s.uP'), $at('2020-07-06 01:00'), 'saida:0:0'), 'Ajuste nao atravessa folga silenciosamente');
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
    $pdo->exec("INSERT INTO core_users VALUES (81, 'feriado', true, 'user'), (82, 'feriado_plantao', true, 'user')");
    $outboxBefore = $pdo->query('SELECT count(*) FROM core_ponto_xp_outbox')->fetchColumn();
    $holidayPost = static function (string $value, int $actor = 1) use ($pdo): bool {
        $_POST = ['ponto_dia' => '2099-01-01', 'ponto_folga' => $value];
        return wf_home_ponto_admin_write($pdo, $actor, 81, 'ponto_folga')['ok'];
    };
    $assert(!$holidayPost('feriado', 2) && !$holidayPost('feriado', 6), 'Somente o mestre marca feriado');
    $assert(!$holidayPost('8') && !wf_ponto_set_day_off($pdo, 1, 81, '2099-01-01', false, true), 'Rejeita tipo e estado inconsistentes');
    $assert($holidayPost('feriado') && $holidayPost('feriado'), 'Aceita feriado futuro e reenvio');
    $january = wf_ponto_month($pdo, 81, $at('2099-01-01'));
    $holiday = $calendarDay($january, '2099-01-01');
    $assert($holiday['day_off'] && $holiday['paid_holiday'] && $holiday['holiday_seconds'] === 28800 && !$holiday['marks'], 'Crédito de 8h sem batidas');
    $assert($january['month_seconds'] === 28800 && $january['weeks'][0]['seconds'] === 28800 && $holiday['seconds'] === 28800, 'Feriado entra uma vez no dia, semana e mês');
    $december = wf_ponto_month($pdo, 81, $at('2098-12-31'));
    $assert($december['month_seconds'] === 0 && $calendarDay($december, '2099-01-01')['seconds'] === 28800, 'Feriado da semana vizinha não entra no outro mês');
    $assert(wf_ponto_today($pdo, 81, $at('2098-12-31'))['week_seconds'] === 0 && wf_ponto_today($pdo, 81, $at('2099-01-01'))['week_seconds'] === 28800, 'Home computa feriado somente a partir do dia');
    $assert($holidayPost('1') && wf_ponto_today($pdo, 81, $at('2099-01-01'))['seconds'] === 0, 'Trocar para folga retira o crédito');
    $assert($holidayPost('feriado') && $holidayPost('0') && !wf_ponto_today($pdo, 81, $at('2099-01-01'))['day_off'], 'Permite trocar e remover feriado futuro');
    $assert((int) $pdo->query('SELECT count(*) FROM core_ponto_days_off WHERE user_id = 81 AND actor_user_id = 1')->fetchColumn() === 4, 'Histórico de alterações sem duplicar o reenvio');
    $assert($pdo->query('SELECT count(*) FROM core_ponto_xp_outbox')->fetchColumn() === $outboxBefore, 'Feriado não gera XP');
    $_POST = [];
    $assert(wf_ponto_set_day_off($pdo, 1, 82, '2020-07-05', true, true), 'Aceita feriado passado');
    $assert(!wf_ponto_add_missing($pdo, 1, 82, $at('2020-07-05 08:00'), null), 'Inclusão manual exige desmarcar feriado');
    $seed(82, true, '2020-07-05 08:00');
    $assert(wf_ponto_today($pdo, 82, $at('2020-07-05'))['seconds'] === 0, 'Entrada real em aberto suspende crédito');
    $seed(82, false, '2020-07-05 10:00');
    $workedHoliday = wf_ponto_today($pdo, 82, $at('2020-07-05'));
    $assert($workedHoliday['paid_holiday'] && !$workedHoliday['holiday_seconds'] && $workedHoliday['seconds'] === 7200, 'Batidas reais prevalecem sobre crédito sem somar duas vezes');
    $assert(wf_ponto_set_day_off($pdo, 1, 82, '2020-07-05', false) && !wf_ponto_set_day_off($pdo, 1, 82, '2020-07-05', true, true), 'Permite remover, mas não conceder feriado sobre horas trabalhadas');
    $assert(wf_ponto_set_day_off($pdo, 1, 82, '2020-07-07', true, true), 'Prepara feriado entre duas batidas');
    $seed(82, true, '2020-07-06 23:00');
    $openNight = wf_ponto_today($pdo, 82, $at('2020-07-07'));
    $assert($openNight['has_work'] && !$openNight['seconds'], 'Entrada aberta no dia anterior suspende o crédito');
    $assert(wf_ponto_set_day_off($pdo, 1, 82, '2099-01-01', true, true)
        && wf_ponto_today($pdo, 82, $at('2099-01-01'))['seconds'] === 28800, 'Entrada aberta não impede agendar feriado futuro');
    $seed(82, false, '2020-07-08 01:00');
    $overnight = wf_ponto_today($pdo, 82, $at('2020-07-07'));
    $assert(!$overnight['holiday_seconds'] && $overnight['seconds'] === 86400, 'Jornada atravessando o dia inteiro não acumula crédito');

    $pdo->exec("INSERT INTO core_users VALUES (11, 'reclassificar', true, 'user'), (12, 'concorrencia', true, 'user'), (13, 'reclassificar_folga', true, 'user')");
    $seed(11, true, '2020-07-10 08:00');
    $middle = $seed(11, false, '2020-07-10 13:00');
    $last = $seed(11, true, '2020-07-10 17:00');
    $oldMark = wf_ponto_today($pdo, 11, $at('2020-07-10'))['marks'][2];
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
    $_POST = ['ponto_batida' => $last, 'ponto_expected_at' => $oldMark['at']->format('Y-m-d\TH:i:s.uP'),
        'ponto_expected_revision' => $oldMark['edit_revision'], 'ponto_novo_horario' => '2020-07-10T17:30'];
    $stale = wf_home_ponto_admin_write($pdo, 1, 11, 'ponto_ajustar');
    $assert(!$stale['ok'] && !isset($stale['retry']) && wf_ponto_status($pdo, 11) == $newStatus, 'Aba aberta antes da reclassificação não edita nem restaura a tentativa');
    $_POST['ponto_expected_revision'] = $correctedMarks[3]['edit_revision'];
    $assert(wf_home_ponto_admin_write($pdo, 1, 11, 'ponto_ajustar')['ok'], 'Aba atualizada ajusta saída reclassificada');
    $corrected = wf_ponto_today($pdo, 11, $at('2020-07-10'));
    $assert(array_column($corrected['marks'], 'type') === ['entrada', 'saida', 'entrada', 'saida']
        && $corrected['seconds'] === 30600 && !wf_ponto_status($pdo, 11)['is_open'], 'Correção após almoço mantém ordem e total de 8h30');
    $priorForm = $_POST;
    $_POST['ponto_expected_revision'] = $corrected['marks'][3]['edit_revision'];
    $_POST['ponto_expected_at'] = $corrected['marks'][3]['at']->format('Y-m-d\TH:i:s.uP');
    $_POST['ponto_novo_horario'] = '2020-07-10T17:00';
    $assert(wf_home_ponto_admin_write($pdo, 1, 11, 'ponto_ajustar')['ok'], 'A revisão atual permite voltar ao horário original');
    $_POST = $priorForm;
    $stale = wf_home_ponto_admin_write($pdo, 1, 11, 'ponto_ajustar');
    $assert(!$stale['ok'] && !isset($stale['retry']) && wf_ponto_today($pdo, 11, $at('2020-07-10'))['seconds'] === 28800, 'Mesmo horário e tipo após duas alterações não tornam a aba antiga válida');
    $_POST = [];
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
    $assert(wf_ponto_adjust($pdo, 1, 12, $concurrentMark, $at('2020-07-10 13:00')->format('Y-m-d\TH:i:s.uP'), $at('2020-07-10 13:05'), 'saida:0:0'), 'Altera horario entre previa e confirmacao');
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
    $assert(!isset($first['undo']) && !function_exists('wf_ponto_undo'), 'Atalho de desfazer desativado');
    $expected = $first['at']->format('Y-m-d\TH:i:s.uP');
    $assert(!wf_ponto_remove($pdo, 14, 14, $first['id'], $expected, null, $preview) && $preview === null, 'Colaborador não pode retirar a própria entrada');
    $assert(!wf_ponto_remove($pdo, 15, 14, $first['id'], $expected, null, $preview), 'Colaborador não pode retirar a entrada de outro');
    $assert(!wf_ponto_remove($pdo, 1, 15, $first['id'], $expected, null, $preview), 'Alvo divergente é recusado');
    $assert(!wf_ponto_remove($pdo, 1, 14, $first['id'], 'errado', null, $preview), 'Horário divergente é recusado');
    $assert(!wf_ponto_remove($pdo, 1, 14, $first['id'], $expected, null, $preview)
        && $preview['remove_open'] && $preview['changes'] === [], 'A última batida também exige confirmação');
    $assert(wf_ponto_status($pdo, 14)['id'] === $first['id'], 'Prévia não altera o ponto');
    $token = $preview['token'];
    $assert(!wf_ponto_remove($pdo, 1, 14, $first['id'], $expected, str_repeat('0',64)), 'Token inválido não é aceito');
    $assert(wf_ponto_remove($pdo, 1, 14, $first['id'], $expected, $token), 'Retirada confirmada por adm');
    $empty = wf_ponto_status($pdo, 14);
    $assert(str_starts_with($empty['id'], '0:u') && !$empty['is_open'], 'Retirada deixa revisão e nenhuma entrada');
    $assert(!wf_ponto_remove($pdo, 1, 14, $first['id'], $expected, $token) && wf_ponto_punch($pdo,14,'0') === null, 'Retry e batida de aba anterior recusados');
    $assert((int) $pdo->query('SELECT count(*) FROM core_ponto_undos u JOIN core_ponto_punches p ON p.id=u.punch_id WHERE p.user_id=14 AND u.actor_user_id=1')->fetchColumn()===1, 'Original e administrador preservados');
    $assert(wf_ponto_punch($pdo, 14, $empty['id'])['is_open'], 'Nova entrada possível após retirada');
    $seed(15, true, '2020-07-10 08:00');
    $seed(15, false, '2020-07-10 12:00');
    $seed(15, true, '2020-07-10 13:00');
    [$a,$b] = $pdo->query('SELECT id FROM core_ponto_effective_punches WHERE user_id=15 ORDER BY punched_at')->fetchAll(PDO::FETCH_COLUMN);
    $expected = $at('2020-07-10 12:00')->format('Y-m-d\TH:i:s.uP');
    $assert(!wf_ponto_remove($pdo, 1, 15, (string) $b, $expected, null, $preview)
        && count($preview['changes']) === 1 && !$preview['changes'][0]['open'], 'Prévia identifica a nova saída');
    $token = $preview['token'];
    $assert(wf_ponto_adjust($pdo, 1, 15, (string) $a, $at('2020-07-10 08:00')->format('Y-m-d\TH:i:s.uP'), $at('2020-07-10 08:30'), 'entrada:0:0'), 'Ajuste após a prévia');
    $assert(!wf_ponto_remove($pdo, 1, 15, (string) $b, $expected, $token), 'Alteração simultânea exige nova prévia');
    wf_ponto_remove($pdo, 1, 15, (string) $b, $expected, null, $preview);
    $assert(wf_ponto_remove($pdo, 1, 15, (string) $b, $expected, $preview['token']), 'Retirada intermediária e reclassificação atômica');
    $assert(!wf_ponto_status($pdo,15)['is_open'] && wf_ponto_month($pdo,15,$at('2020-07-10 18:00'))['month_seconds'] === 16200, 'Total recalculado para 4h30');
    $assert(wf_ponto_add_missing($pdo, 1, 16, $at('2020-07-10 08:00'), $at('2020-07-10 12:00')), 'Inclusão do mestre');
    $manual = wf_ponto_status($pdo,16);
    wf_ponto_remove($pdo, 1, 16, $manual['id'], $expected, null, $preview);
    $assert($preview !== null && wf_ponto_remove($pdo, 1, 16, $manual['id'], $expected, $preview['token']), 'Somente adm pode retirar inclusão manual');
    $assert(wf_ponto_status($pdo,16)['is_open'], 'Retirar saída mantém entrada aberta');
    $blocked = $pdo->query("SELECT id FROM core_ponto_effective_punches WHERE user_id=13 ORDER BY punched_at LIMIT 1 OFFSET 1")->fetchColumn();
    $assert(!wf_ponto_remove($pdo, 1, 13, (string)$blocked, $expected, null, $preview) && $preview === null, 'Retirada que une turnos atravessando folga é bloqueada');
    $assert(!wf_ponto_remove($pdo, 1, 999999, '1', $expected), 'Destino inexistente não pode ser modificado');
    foreach (["UPDATE core_ponto_notes SET note = 'Alterado'", 'DELETE FROM core_ponto_notes', 'TRUNCATE core_ponto_notes'] as $mutation) {
        try {
            $pdo->exec($mutation);
            $assert(false, 'Mutacao de observacao aceita');
        } catch (PDOException $expected) {
            $assert(str_contains($expected->getMessage(), 'Batidas do Ponto sao imutaveis'), 'Historico de observacoes protegido');
        }
    }
    $assert(wf_ponto_notes($pdo, 27, $noteDay, '2020-07-11')[$noteDay]['note'] === '' && (int) $pdo->query("SELECT count(*) FROM core_ponto_notes WHERE user_id = 27 AND day = '2020-07-10'")->fetchColumn() === 3, 'Mutacoes bloqueadas preservam remocao e historico das observacoes');
    foreach (['UPDATE core_ponto_punches SET is_open = false', 'DELETE FROM core_ponto_punches', 'TRUNCATE core_ponto_punches, core_ponto_adjustments, core_ponto_reclassifications, core_ponto_undos, core_ponto_xp_outbox, core_ponto_requests', 'DELETE FROM core_ponto_adjustments', 'DELETE FROM core_ponto_days_off', 'UPDATE core_ponto_days_off SET day_off = false', 'TRUNCATE core_ponto_days_off', 'DELETE FROM core_ponto_reclassifications', 'UPDATE core_ponto_reclassifications SET adjusted_open = true', 'TRUNCATE core_ponto_reclassifications', 'UPDATE core_ponto_undos SET actor_user_id = 1', 'DELETE FROM core_ponto_undos', 'TRUNCATE core_ponto_undos'] as $mutation) {
        try {
            $pdo->exec($mutation);
            $assert(false, 'Mutacao indevida aceita');
        } catch (PDOException $expected) {
            $assert(str_contains($expected->getMessage(), 'Batidas do Ponto sao imutaveis'), 'Historico protegido');
        }
    }
    $pdo->exec("INSERT INTO core_users VALUES (91, 'solicitante', true, 'user', 'Pessoa Teste'), (92, 'colega', true, 'user', NULL)");
    $assert(wf_ponto_requests($pdo, 3) === null && wf_ponto_requests($pdo, 4) === null, 'Sem atalho para contas institucionais ou inativas');
    $countRequestsXP = static fn(): int => (int) $pdo->query('SELECT count(*) FROM core_ponto_xp_outbox x
        JOIN core_ponto_punches p ON p.id = x.punch_id WHERE p.user_id IN (91, 92)')->fetchColumn();
    $time = $at('2020-07-10 08:00');
    foreach ([1, 3, 4, 99999] as $invalid) {
        $assert(!wf_ponto_write_request($pdo, $invalid, null, null, $time, 'entrada'), 'Somente colaborador ativo pode pedir');
    }
    $assert(!wf_ponto_write_request($pdo, 91, null, null, $at('tomorrow'), 'saida'), 'Recusa futuro');
    $assert(!wf_ponto_write_request($pdo, 91, null, null, $time, 'outro'), 'Recusa tipo inválido');
    $_POST = ['ponto_dia' => '2020-07-10', 'ponto_hora' => '08:00', 'ponto_tipo' => 'entrada'];
    $assert(wf_home_ponto_own_request($pdo, 91, 'ponto_solicitar')['ok'], 'Solicita entrada');
    $assert(!wf_ponto_write_request($pdo, 91, null, null, $time, 'saida'), 'Não duplica minuto pendente');
    $list = wf_ponto_requests($pdo, 1);
    $id = (int) $list['items'][0]['id'];
    $assert($list['master'] && $list['items'][0]['label'] === 'Pessoa Teste' && $list['items'][0]['time'] === '08:00', 'Mestre vê identificação e horário local');
    $assert(!wf_ponto_requests($pdo, 6)['items'] && !wf_ponto_requests($pdo, 92)['items'], 'Nem perfil admin nem colega veem pedidos alheios');
    $assert(wf_ponto_status($pdo, 91)['id'] === '0' && $countRequestsXP() === 0, 'Pedido não cria batida nem XP');
    $assert(!wf_ponto_write_request($pdo, 92, $id, 1, $time, 'saida') && !wf_ponto_write_request($pdo, 92, $id, 1, null, null), 'Não edita nem exclui pedido alheio');
    $assert(!wf_ponto_approve_request($pdo, 6, 91, $id, 1, null, $preview) && !wf_ponto_reject_request($pdo, 6, 91, $id, 1), 'Perfil admin não decide');
    $assert(!wf_ponto_approve_request($pdo, 91, 91, $id, 1, null, $preview) && !wf_ponto_approve_request($pdo, 1, 92, $id, 1, null, $preview), 'Sem autoaprovação nem troca de titular');
    $_POST['ponto_pedido'] = (string) $id;
    $_POST['ponto_hora'] = '17:00';
    $_POST['ponto_tipo'] = 'saida';
    $assert(!wf_home_ponto_own_request($pdo, 91, 'ponto_solicitar')['ok'], 'Edição sem revisão não vira novo pedido');
    $_POST['ponto_revisao'] = '1';
    $assert(wf_home_ponto_own_request($pdo, 91, 'ponto_solicitar')['ok'], 'Edita tipo e horário');
    $assert(!wf_ponto_approve_request($pdo, 1, 91, $id, 1, null, $preview) && !wf_ponto_reject_request($pdo, 1, 91, $id, 1), 'Não decide revisão anterior');
    $assert(!wf_ponto_approve_request($pdo, 1, 91, $id, 2, null, $preview), 'Saída isolada não vira entrada');
    $_POST['ponto_revisao'] = '2';
    $assert(wf_home_ponto_own_request($pdo, 91, 'ponto_excluir_solicitacao')['ok'] && !wf_ponto_requests($pdo, 1)['items'], 'Exclui pendência');
    $assert(!wf_ponto_approve_request($pdo, 1, 91, $id, 2, null, $preview) && $countRequestsXP() === 0, 'Pedido excluído não gera batida');

    $seed(91, true, '2020-07-10 17:00:19');
    $assert(!wf_ponto_write_request($pdo, 91, null, null, $at('2020-07-10 17:00'), 'saida'), 'Não duplica batida com segundos no minuto');
    $assert(wf_ponto_write_request($pdo, 91, null, null, $time, 'entrada'), 'Pede entrada esquecida antes da saída real');
    $id = (int) wf_ponto_requests($pdo, 91)['items'][0]['id'];
    $_POST = ['ponto_pedido' => (string) $id, 'ponto_revisao' => '1', 'ponto_hora' => '11:00', 'ponto_tipo' => 'saida'];
    $review = wf_home_ponto_admin_write($pdo, 1, 91, 'ponto_aprovar')['review'];
    $assert($review['action'] === 'ponto_aprovar' && $review['entry'] === '08:00' && $review['request_id'] === $id
        && $review['changes'][0]['open'] === false && $countRequestsXP() === 0, 'Prévia confere horário salvo e não grava');
    $assert(wf_ponto_write_request($pdo, 91, $id, 1, $time, 'entrada'), 'Editar durante revisão renova a versão');
    $assert(!wf_ponto_approve_request($pdo, 1, 91, $id, 2, $review['token'], $preview), 'Token anterior não serve mesmo com o mesmo horário');
    $_POST['ponto_revisao'] = '2';
    $review = wf_home_ponto_admin_write($pdo, 1, 91, 'ponto_aprovar')['review'];
    $_POST['ponto_confirmacao'] = $review['token'];
    $assert(wf_home_ponto_admin_write($pdo, 1, 91, 'ponto_aprovar')['ok'], 'Mestre confirma inclusão e reclassificação');
    $assert(!wf_home_ponto_admin_write($pdo, 1, 91, 'ponto_aprovar')['ok'] && $countRequestsXP() === 1, 'Reenvio não duplica XP');
    $assert(wf_ponto_month($pdo, 91, $time)['month_seconds'] === 9 * 3600 + 19 && !wf_ponto_status($pdo, 91)['is_open'], 'Período aprovado fecha e soma');
    $assert(!wf_ponto_write_request($pdo, 91, $id, 3, null, null) && !wf_ponto_write_request($pdo, 91, $id, 3, $time, 'saida')
        && wf_ponto_requests($pdo, 91)['items'][0]['state'] === 'approved', 'Aprovado visível e protegido');
    $assert((int) $pdo->query("SELECT count(*) FROM core_ponto_requests r JOIN core_ponto_punches p ON p.id = r.punch_id
        WHERE r.reviewer_id = 1 AND p.actor_user_id = 1 AND p.user_id = r.user_id AND p.punched_at = r.requested_at")->fetchColumn() === 1, 'Vínculo auditável com a inclusão manual');

    $seed(92, true, '2020-07-10 07:00:00');
    $assert(wf_ponto_write_request($pdo, 92, null, null, $time, 'saida'), 'Pede saída');
    $id = (int) wf_ponto_requests($pdo, 1)['items'][0]['id'];
    $assert(wf_ponto_approve_request($pdo, 1, 92, $id, 1, null, $preview) && $countRequestsXP() === 2
        && wf_ponto_month($pdo, 92, $time)['month_seconds'] === 3600, 'Aprova saída simples');
    $assert(wf_ponto_write_request($pdo, 92, null, null, $at('2020-07-11 08:00'), 'entrada'), 'Cria pendência para dia livre');
    $id = (int) wf_ponto_requests($pdo, 1)['items'][0]['id'];
    $assert(wf_ponto_set_day_off($pdo, 1, 92, '2020-07-11', true, true)
        && !wf_ponto_approve_request($pdo, 1, 92, $id, 1, null, $preview), 'Feriado posterior impede aprovação');
    $assert(wf_ponto_reject_request($pdo, 1, 92, $id, 1) && !wf_ponto_requests($pdo, 1)['items']
        && wf_ponto_requests($pdo, 92)['items'][0]['state'] === 'rejected' && $countRequestsXP() === 2, 'Recusa sem XP');
    $pdo->exec("INSERT INTO core_users (id, username_normalized, active, role)
        SELECT n, 'sugestao_' || n, true, 'user' FROM generate_series(201, 205) n");
    $hint = wf_ponto_request_hint($pdo, 201, $at('2020-07-10 08:00'));
    $assert($hint === ['kind' => 'entrada', 'reason' => 'ok', 'previous' => null, 'next' => null], 'Primeira batida sugerida é entrada');
    foreach ([3, 4, 99999] as $invalid) {
        $assert(wf_ponto_request_hint($pdo, $invalid, $at('2020-07-10 08:00'))['reason'] === 'unavailable', 'Sugestão exige conta humana ativa');
    }
    $assert(wf_ponto_request_hint($pdo, 201, $at('tomorrow'))['reason'] === 'future', 'Sugestão identifica horário futuro');
    $assert(wf_ponto_request_hint($pdo, 201, $at('2020-07-10 08:00:01'))['reason'] === 'unavailable', 'Sugestão exige precisão de minuto');

    $nightEntry = $seed(202, true, '2020-07-10 22:00:19');
    $seed(202, false, '2020-07-11 06:00:07');
    $hint = wf_ponto_request_hint($pdo, 202, $at('2020-07-11 05:00'));
    $assert($hint === ['kind' => 'saida', 'reason' => 'review', 'previous' => '2020-07-10 22:00:19', 'next' => '2020-07-11 06:00:07'],
        'Sugere saída pela entrada da noite anterior e prevê revisão da batida posterior');
    $assert(wf_ponto_request_hint($pdo, 202, new DateTimeImmutable('2020-07-11T08:00:00Z')) === $hint, 'Sugestão compara instantes e exibe horário de São Paulo');
    $hint = wf_ponto_request_hint($pdo, 202, $at('2020-07-11 07:00'));
    $assert($hint['kind'] === 'entrada' && $hint['reason'] === 'ok' && $hint['previous'] === '2020-07-11 06:00:07', 'Após a saída da manhã sugere entrada');
    $hint = wf_ponto_request_hint($pdo, 202, $at('2020-07-10 21:00'));
    $assert($hint['kind'] === 'entrada' && $hint['reason'] === 'review' && $hint['previous'] === null, 'Inclusão antes da primeira batida exige revisão');
    $assert(wf_ponto_request_hint($pdo, 202, $at('2020-07-10 22:00'))['reason'] === 'duplicate', 'Minuto com batida de segundos diferentes não é sugerido');

    $seed(203, true, '2020-07-10 08:00:00');
    $seed(203, false, '2020-07-10 12:00:00');
    $seed(203, true, '2020-07-10 13:00:00');
    $seed(203, false, '2020-07-10 17:00:00');
    $hint = wf_ponto_request_hint($pdo, 203, $at('2020-07-10 12:30'));
    $assert($hint['kind'] === 'entrada' && $hint['previous'] === '2020-07-10 12:00:00' && $hint['next'] === '2020-07-10 13:00:00',
        'Horário esquecido usa vizinhos cronológicos, sem depender da última batida do dia');
    $assert(wf_ponto_request_hint($pdo, 203, $at('2020-07-10 09:00'))['kind'] === 'saida', 'Sugere saída dentro do período da manhã');
    $assert(wf_ponto_request_hint($pdo, 203, $at('2020-07-10 18:00'))['kind'] === 'entrada', 'Fim do histórico confirmado inicia novo período');
    $assert(wf_ponto_adjust($pdo, 1, 202, $nightEntry, $at('2020-07-10 22:00:19')->format('Y-m-d\TH:i:s.uP'),
        $at('2020-07-10 23:00:19'), 'entrada:0:0'), 'Ajusta entrada noturna para conferir a sugestão');
    $assert(wf_ponto_request_hint($pdo, 202, $at('2020-07-10 22:30'))['kind'] === 'entrada'
        && wf_ponto_request_hint($pdo, 202, $at('2020-07-10 23:30'))['kind'] === 'saida', 'Sugestão respeita o horário efetivo ajustado');

    $assert(wf_ponto_write_request($pdo, 202, null, null, $at('2020-07-11 07:00'), 'entrada'), 'Cria pedido para testar sugestão sem aprovação');
    $requestId = (int) wf_ponto_requests($pdo, 202)['items'][0]['id'];
    $assert(wf_ponto_request_hint($pdo, 202, $at('2020-07-11 07:00'))['reason'] === 'duplicate', 'Sugestão impede novo pedido no mesmo minuto');
    $assert(wf_ponto_request_hint($pdo, 202, $at('2020-07-11 07:00'), $requestId)['reason'] === 'ok', 'Edição desconsidera apenas o próprio pedido');
    $hint = wf_ponto_request_hint($pdo, 202, $at('2020-07-11 08:00'));
    $assert($hint['kind'] === 'entrada' && $hint['reason'] === 'pending' && $hint['previous'] === '2020-07-11 06:00:07',
        'Outra pendência avisa sem transformar entrada solicitada em batida oficial');
    $assert(wf_ponto_request_hint($pdo, 201, $at('2020-07-11 08:00'))['reason'] === 'ok', 'Não considera pendências de outra pessoa');
    $assert(wf_ponto_write_request($pdo, 202, $requestId, 1, null, null)
        && wf_ponto_request_hint($pdo, 202, $at('2020-07-11 08:00'))['reason'] === 'ok', 'Pedido cancelado não altera sugestão');

    $assert(wf_ponto_set_day_off($pdo, 1, 204, '2020-07-10', true, true), 'Prepara feriado para conferir intervalo');
    $seed(204, true, '2020-07-09 22:00:00');
    $hint = wf_ponto_request_hint($pdo, 204, $at('2020-07-11 06:00'));
    $assert($hint['kind'] === null && $hint['reason'] === 'off', 'Saída não forma período atravessando feriado');
    $assert(!wf_ponto_write_request($pdo, 204, null, null, $at('2020-07-11 06:00'), 'saida'), 'Gravação revalida conflito de folga sob o bloqueio');
    $assert(wf_ponto_set_day_off($pdo, 1, 204, '2020-07-10', false)
        && wf_ponto_request_hint($pdo, 204, $at('2020-07-11 06:00'))['kind'] === 'saida', 'Remover feriado considera o último estado do dia');
    $assert(wf_ponto_set_day_off($pdo, 1, 205, '2020-07-11', true), 'Prepara folga anterior à próxima batida');
    $seed(205, true, '2020-07-12 06:00:00');
    $assert(wf_ponto_request_hint($pdo, 205, $at('2020-07-10 22:00'))['reason'] === 'off', 'Entrada antes da folga identifica conflito até a próxima batida');
    $assert(wf_ponto_request_hint($pdo, 205, $at('2020-07-11 08:00'))['reason'] === 'off', 'Não sugere batida no próprio dia de folga');
    echo "Ponto: {$checks} verificacoes passaram.\n";
} finally {
    if ($pdo->inTransaction()) {
        $pdo->rollBack();
    }
    $pdo->exec('SET search_path TO public');
    $pdo->exec('DROP SCHEMA ' . $schema . ' CASCADE');
}
