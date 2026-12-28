<?php
declare(strict_types=1);

require_once __DIR__ . '/../site/home-tasks.php';

$dsn = getenv('PONTO_TEST_DSN');
if (!$dsn || !str_starts_with($dsn, 'pgsql:')) {
    fwrite(STDERR, "Informe PONTO_TEST_DSN para um PostgreSQL de teste.\n");
    exit(2);
}
$connect = static function () use ($dsn): PDO {
    $pdo = new PDO($dsn, getenv('PONTO_TEST_USER') ?: null, getenv('PONTO_TEST_PASSWORD') ?: null, [
        PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION, PDO::ATTR_EMULATE_PREPARES => false,
    ]);
    $pdo->exec('SET search_path = pg_temp');
    return $pdo;
};
$core = $connect();
$xp = $connect();
$core->exec("CREATE TEMP TABLE core_users (id BIGINT PRIMARY KEY, username TEXT, display_name TEXT, role TEXT, active BOOLEAN);
    INSERT INTO core_users VALUES (1, 'adm', 'Mestre', 'admin', true), (2, 'thiago', 'Thiago', 'colaborador', true),
        (3, 'outro', 'Outro', 'admin', true);
    CREATE TEMP TABLE core_user_xp_links (user_id BIGINT PRIMARY KEY, xp_employee_id BIGINT);
    INSERT INTO core_user_xp_links VALUES (1, 11), (2, 22)");
$sql = file_get_contents(__DIR__ . '/../ops/postgres/home-tasks.sql');
$core->exec($sql);
$core->exec($sql);
$xp->exec("CREATE TEMP TABLE xp_employees (id BIGINT PRIMARY KEY, status TEXT, deleted_at TIMESTAMPTZ);
    INSERT INTO xp_employees VALUES (11, 'ativo', NULL), (22, 'ativo', NULL);
    CREATE TEMP TABLE xp_sales (id BIGSERIAL PRIMARY KEY, employee_id BIGINT REFERENCES xp_employees(id),
        sale_date DATE, amount_cents BIGINT, xp_points BIGINT, note TEXT, created_by BIGINT,
        source TEXT, source_entity_id TEXT, deleted_at TIMESTAMPTZ);
    CREATE UNIQUE INDEX idx_xp_sales_source_entity ON xp_sales (source, source_entity_id)
        WHERE source IS NOT NULL AND source_entity_id IS NOT NULL;
    CREATE TEMP TABLE xp_audit_events (actor_user_id BIGINT, action TEXT, entity_type TEXT, entity_id TEXT, summary TEXT)");
$checks = 0;
$assert = static function (bool $ok, string $message) use (&$checks): void {
    if (!$ok) throw new RuntimeException($message);
    ++$checks;
};
$reject = static function (int $status, callable $operation) use ($assert): void {
    try {
        $operation();
    } catch (HomeTaskException $e) {
        $assert($e->getCode() === $status, 'Resposta inesperada: ' . $e->getCode());
        return;
    }
    throw new RuntimeException("Esperava erro HTTP $status.");
};
$adm = ['id' => 1, 'username' => 'adm'];
$thiago = ['id' => 2, 'username' => 'thiago'];
$other = ['id' => 3, 'username' => 'outro', 'role' => 'admin'];
$create = ['action' => 'create', 'title' => '  Separar material  ', 'note' => 'Use o armário',
    'token' => '0bb14f66-fc6d-48ab-83e7-76592dc9bf61'];
$read = static fn(array $user, bool $history = false, int $offset = 0) => wf_home_tasks_read($core, $user, $history, $offset, $xp);
$write = static fn(array $user, array $input) => wf_home_tasks_write($core, $user, $input, $xp);
$reject(403, fn() => $read($other));
$reject(403, fn() => $write($other, $create));
$reject(403, fn() => $read(['id' => 3, 'username' => 'thiago']));
$reject(403, fn() => $write(['id' => 2, 'username' => 'adm'], $create));
$reject(422, fn() => $write($adm, ['title' => " \t\n"] + $create));
$reject(422, fn() => $write($adm, ['title' => str_repeat('á', 241)] + $create));
$reject(422, fn() => $write($adm, ['note' => str_repeat('ç', 2001)] + $create));
$reject(422, fn() => $write($adm, ['token' => ['x']] + $create));
$reject(422, fn() => $write($adm, ['action' => 'delete'] + $create));
$core->exec('UPDATE core_users SET active = false WHERE id = 2');
$reject(403, fn() => $read($thiago));
$reject(409, fn() => $write($adm, $create));
$core->exec('UPDATE core_users SET active = true WHERE id = 2');
$assert($read($adm)['total'] === 0, 'Falha ao enfileirar reverte a tarefa');

$first = $write($adm, $create);
$assert($first['xp'] === 200 && !$first['xpPending'], 'Criação pelo mestre paga 200 XP');
$assert($write($adm, $create) === $first, 'Retry idempotente');
$reject(409, fn() => $write($adm, ['title' => 'Outro envio'] + $create));
$second = $write($thiago, ['created_by' => 1, 'xp' => 200] + $create);
$assert($second['xp'] === 0 && !$second['xpPending'], 'Thiago não recebe XP pela própria tarefa');
$list = $read($thiago);
$assert($list['activeCount'] === 2 && $list['total'] === 2
    && array_column($list['tasks'], 'id') === [$first['id'], $second['id']], 'Ativas em ordem de criação');
$assert($list['tasks'][0]['title'] === 'Separar material' && $list['tasks'][0]['createdBy'] === 'Mestre'
    && $list['tasks'][1]['createdBy'] === 'Thiago' && $list['tasks'][0]['completedAt'] === null, 'Metadados públicos');
$edit = ['action' => 'edit', 'id' => $first['id'], 'revision' => 1, 'title' => 'Revisar material', 'note' => "Conferi\n2 caixas"];
$assert($write($thiago, $edit)['xp'] === 0, 'Editar não pontua');
$reject(409, fn() => $write($adm, $edit));
$assert($write($adm, $create) === $first, 'Retry após edição preserva mudanças');
$assert($read($adm)['tasks'][0]['note'] === "Conferi\n2 caixas", 'Observação compartilhada');
$finish = ['action' => 'complete', 'id' => $first['id'], 'revision' => 2];
$reject(409, fn() => $write($thiago, ['revision' => 1] + $finish));
$assert($write($adm, $finish)['xp'] === 0, 'Concluir não pontua');
$reject(409, fn() => $write($thiago, $finish));
$reject(409, fn() => $write($adm, ['revision' => 3] + $edit));
$history = $read($thiago, true);
$assert($history['activeCount'] === 1 && $history['total'] === 1 && $history['tasks'][0]['completedBy'] === 'Mestre'
    && $history['tasks'][0]['completedAt'] && $history['tasks'][0]['revision'] === 3, 'Conclusão preserva histórico e revisão');
$assert((int) $core->query('SELECT count(*) FROM core_home_task_events')->fetchColumn() === 4, 'Um evento por alteração');
$core->exec('UPDATE core_home_task_xp_outbox SET synced_at = NULL');
$read($adm);
$assert((int) $xp->query('SELECT count(*) FROM xp_sales')->fetchColumn() === 1
    && (int) $xp->query('SELECT count(*) FROM xp_audit_events')->fetchColumn() === 1, 'Perda de confirmação não duplica XP nem auditoria');
$sale = $xp->query('SELECT * FROM xp_sales')->fetch(PDO::FETCH_ASSOC);
$assert((int) $sale['employee_id'] === 22 && (int) $sale['created_by'] === 1 && (int) $sale['amount_cents'] === 0
    && (int) $sale['xp_points'] === 200 && $sale['source'] === 'home_task' && (int) $sale['source_entity_id'] === $first['id'],
    'Beneficiário, origem e ator corretos sem faturamento');

$xp->exec("UPDATE xp_employees SET status = 'inativo' WHERE id = 22");
$third = $write($adm, ['token' => '17f7eb45-e90e-4d8c-b490-e732cfe29967'] + $create);
$assert($third['xpPending'] && $third['xp'] === 0 && $read($adm)['activeCount'] === 2, 'Falha no XP preserva a tarefa');
$xp->exec("UPDATE xp_employees SET status = 'ativo' WHERE id = 22");
$core->exec("UPDATE core_user_xp_links SET xp_employee_id = 11 WHERE user_id = 2;
    UPDATE core_home_task_xp_outbox SET next_attempt_at = now();
    UPDATE core_home_tasks SET created_at = '2026-11-01 01:00:00+00' WHERE id = " . $third['id']);
$read($adm);
$assert((int) $xp->query('SELECT count(*) FROM xp_sales')->fetchColumn() === 1, 'Troca de vínculo não transfere crédito a outro perfil');
$core->exec('UPDATE core_user_xp_links SET xp_employee_id = 22 WHERE user_id = 2; UPDATE core_home_task_xp_outbox SET next_attempt_at = now()');
$read($thiago);
$assert((int) $xp->query("SELECT count(*) FROM xp_sales WHERE sale_date = '2026-10-31' AND employee_id = 22")->fetchColumn() === 1,
    'Retry usa a data original em São Paulo');
for ($i = 0; $i < 30; ++$i) {
    $write($thiago, ['token' => sprintf('20b14f66-fc6d-48ab-83e7-%012d', $i)] + $create);
}
$page = $read($adm);
$next = $read($adm, false, 30);
$assert(count($page['tasks']) === 30 && count($next['tasks']) === 2 && $next['total'] === 32
    && !array_intersect(array_column($page['tasks'], 'id'), array_column($next['tasks'], 'id')), 'Paginação sem repetir itens');
echo "Tarefas da Home: $checks verificações OK.\n";
