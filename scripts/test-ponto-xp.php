<?php
declare(strict_types=1);

require_once __DIR__ . '/../site/home-ponto-xp.php';

// Two private schemas and independent connections emulate the two databases.
$dsn = getenv('PONTO_TEST_DSN');
if (!$dsn) {
    fwrite(STDERR, "PONTO_TEST_DSN obrigatorio (PostgreSQL descartavel com CREATE SCHEMA).\n");
    exit(2);
}
$connect = static fn(): PDO => new PDO($dsn, getenv('PONTO_TEST_USER') ?: null,
    getenv('PONTO_TEST_PASSWORD') ?: null, [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION]);
$core = $connect();
$xp = $connect();
$suffix = bin2hex(random_bytes(8));
$coreSchema = 'ponto_xp_core_' . $suffix;
$xpSchema = 'ponto_xp_remote_' . $suffix;
$checks = 0;
$assert = static function (bool $ok, string $message) use (&$checks): void {
    if (!$ok) throw new RuntimeException($message);
    $checks++;
};
try {
    $core->exec('CREATE SCHEMA ' . $coreSchema);
    $xp->exec('CREATE SCHEMA ' . $xpSchema);
    $core->exec('SET search_path TO ' . $coreSchema);
    $xp->exec('SET search_path TO ' . $xpSchema);
    $core->exec('CREATE TABLE core_users (id BIGINT PRIMARY KEY)');
    $core->exec('CREATE TABLE core_user_xp_links (user_id BIGINT PRIMARY KEY, xp_employee_id BIGINT)');
    $core->exec(file_get_contents(__DIR__ . '/../ops/postgres/ponto.sql'));
    $sql = file_get_contents(__DIR__ . '/../ops/postgres/ponto-xp.sql');
    $core->exec($sql);
    $core->exec($sql);
    $core->exec('INSERT INTO core_users VALUES (1), (2), (3)');
    $core->exec('INSERT INTO core_user_xp_links VALUES (1, 11), (2, 12)');
    $xp->exec("CREATE TABLE xp_employees (id BIGINT PRIMARY KEY, status TEXT, deleted_at TIMESTAMPTZ);
        INSERT INTO xp_employees VALUES (11, 'ativo', NULL), (12, 'ativo', NULL);
        CREATE TABLE xp_sales (id BIGSERIAL PRIMARY KEY, employee_id BIGINT REFERENCES xp_employees(id),
            sale_date DATE, amount_cents BIGINT CHECK (amount_cents >= 0), xp_points BIGINT,
            note TEXT, created_by BIGINT, source TEXT, source_entity_id TEXT, deleted_at TIMESTAMPTZ, deleted_by BIGINT);
        CREATE UNIQUE INDEX idx_xp_sales_source_entity ON xp_sales (source, source_entity_id)
            WHERE source IS NOT NULL AND source_entity_id IS NOT NULL;
        CREATE TABLE xp_audit_events (actor_user_id BIGINT, action TEXT, entity_type TEXT, entity_id TEXT, summary TEXT)");
    $punch = static function (int $user, ?int $actor = null, bool $enqueue = true) use ($core): int {
        $core->beginTransaction();
        $insert = $core->prepare("INSERT INTO core_ponto_punches (user_id, is_open, punched_at, actor_user_id)
            VALUES (:user, true, '2026-11-01 01:30:00+00', :actor) RETURNING id");
        $insert->execute(['user' => $user, 'actor' => $actor]);
        $id = (int) $insert->fetchColumn();
        if ($enqueue) wf_ponto_xp_enqueue($core, $id, $actor ?? $user);
        $core->commit();
        return $id;
    };
    $undo = static function (int $id, int $actor) use ($core): void {
        $core->beginTransaction();
        $query = $core->prepare('INSERT INTO core_ponto_undos (punch_id, actor_user_id) VALUES (?, ?)');
        $query->execute([$id, $actor]);
        wf_ponto_xp_enqueue($core, $id, $actor);
        $core->commit();
    };
    $historical = $punch(1, null, false);
    $assert(wf_ponto_xp_sync($core, null, $xp)['synced'] === 0, 'Nao pontua historico');
    $first = $punch(1);
    $assert(wf_ponto_xp_sync($core, 1, $xp)['synced'] === 1, 'Batida nova sincronizada');
    $row = $xp->query('SELECT * FROM xp_sales')->fetch(PDO::FETCH_ASSOC);
    $assert((int) $row['xp_points'] === 200 && (int) $row['amount_cents'] === 0 && $row['sale_date'] === '2026-10-31', '200 XP sem faturamento e data Sao Paulo');
    $core->beginTransaction();
    wf_ponto_xp_enqueue($core, $first, 1);
    $core->commit();
    wf_ponto_xp_sync($core, 1, $xp);
    $assert((int) $xp->query('SELECT COUNT(*) FROM xp_sales')->fetchColumn() === 1, 'Retry nao duplica premio');
    $core->exec('UPDATE core_ponto_xp_outbox SET synced_at = NULL');
    wf_ponto_xp_sync($core, 1, $xp);
    $assert((int) $xp->query('SELECT COUNT(*) FROM xp_audit_events')->fetchColumn() === 1, 'Perda do ACK nao duplica premio ou auditoria');
    $manual = $punch(2, 1);
    wf_ponto_xp_sync($core, 2, $xp);
    $row = $xp->query("SELECT * FROM xp_sales WHERE source_entity_id = '$manual'")->fetch(PDO::FETCH_ASSOC);
    $assert((int) $row['employee_id'] === 12 && (int) $row['created_by'] === 1, 'Inclusao mestre pontua responsavel e preserva ator');
    $core->exec("INSERT INTO core_ponto_adjustments (punch_id, actor_user_id, previous_at, adjusted_at)
        SELECT id, 1, punched_at, punched_at + interval '1 minute' FROM core_ponto_punches WHERE id = $manual");
    wf_ponto_xp_sync($core, 2, $xp);
    $assert((int) $xp->query('SELECT COUNT(*) FROM xp_sales')->fetchColumn() === 2, 'Ajuste nao gera premio');
    $undo($first, 1);
    wf_ponto_xp_sync($core, 1, $xp);
    $assert((int) $xp->query('SELECT SUM(xp_points) FROM xp_sales WHERE deleted_at IS NULL')->fetchColumn() === 200, 'Anulacao estorna apenas premio da batida');
    $core->beginTransaction();
    wf_ponto_xp_enqueue($core, $first, 1);
    $core->commit();
    wf_ponto_xp_sync($core, 1, $xp);
    $assert((int) $xp->query("SELECT COUNT(*) FROM xp_audit_events WHERE action = 'xp_ponto_estornado'")->fetchColumn() === 1, 'Retry de estorno nao repete auditoria');
    $undo($historical, 1);
    $assert((int) $core->query("SELECT COUNT(*) FROM core_ponto_xp_outbox WHERE punch_id = $historical")->fetchColumn() === 0, 'Anulacao historica nao cria premio retroativo');
    $beforeSync = $punch(1);
    $undo($beforeSync, 1);
    wf_ponto_xp_sync($core, 1, $xp);
    $assert((int) $xp->query("SELECT COUNT(*) FROM xp_sales WHERE source_entity_id = '$beforeSync'")->fetchColumn() === 0, 'Anulacao antes do sync nunca premia');
    $unlinked = $punch(3);
    $result = wf_ponto_xp_sync($core, 3, $xp);
    $assert($result['pending'] === 1 && $result['failed'], 'Sem vinculo mantem fila e batida');
    $core->exec('INSERT INTO core_user_xp_links VALUES (3, 11)');
    $core->exec("UPDATE core_ponto_xp_outbox SET next_attempt_at = clock_timestamp() WHERE punch_id = $unlinked");
    $assert(wf_ponto_xp_sync($core, 3, $xp)['synced'] === 1, 'Vinculo corrigido permite retry');
    $core->beginTransaction();
    $id = (int) $core->query('INSERT INTO core_ponto_punches (user_id, is_open) VALUES (1, false) RETURNING id')->fetchColumn();
    wf_ponto_xp_enqueue($core, $id, 1);
    $core->rollBack();
    $assert((int) $core->query("SELECT COUNT(*) FROM core_ponto_xp_outbox WHERE punch_id = $id")->fetchColumn() === 0, 'Rollback nao deixa evento');
    $unavailable = $punch(1);
    $broken = $connect();
    $broken->exec('SET search_path TO ' . $coreSchema);
    $result = wf_ponto_xp_sync($core, 1, $broken);
    $assert($result['failed'] && $result['pending'] === 1, 'Falha XP preserva batida e pendencia');
    $core->exec("UPDATE core_ponto_xp_outbox SET next_attempt_at = clock_timestamp() WHERE punch_id = $unavailable");
    $assert(wf_ponto_xp_sync($core, 1, $xp)['synced'] === 1, 'Recuperacao apos falha do XP');
    $xp->exec("CREATE FUNCTION fail_ponto_audit() RETURNS trigger LANGUAGE plpgsql AS \$\$ BEGIN RAISE EXCEPTION 'audit unavailable'; END; \$\$;
        CREATE TRIGGER fail_audit BEFORE INSERT ON xp_audit_events FOR EACH ROW EXECUTE FUNCTION fail_ponto_audit()");
    $noAudit = $punch(1);
    $result = wf_ponto_xp_sync($core, 1, $xp);
    $assert($result['pending'] === 1 && (int) $xp->query("SELECT COUNT(*) FROM xp_sales WHERE source_entity_id = '$noAudit'")->fetchColumn() === 0, 'Falha de auditoria reverte premio');
    $xp->exec('DROP TRIGGER fail_audit ON xp_audit_events');
    $core->exec("UPDATE core_ponto_xp_outbox SET next_attempt_at = clock_timestamp() WHERE punch_id = $noAudit");
    $assert(wf_ponto_xp_sync($core, 1, $xp)['synced'] === 1, 'Retry apos recuperar auditoria');
    $lockedPunch = $punch(1);
    $otherCore = $connect();
    $otherCore->exec('SET search_path TO ' . $coreSchema);
    $core->beginTransaction();
    $core->query("SELECT punch_id FROM core_ponto_xp_outbox WHERE punch_id = $lockedPunch FOR UPDATE");
    $assert(wf_ponto_xp_sync($otherCore, 1, $xp)['synced'] === 0, 'Consumidor concorrente pula evento bloqueado');
    $core->commit();
    $assert(wf_ponto_xp_sync($otherCore, 1, $xp)['synced'] === 1, 'Evento bloqueado permanece disponivel apos commit');
    $xp->exec("UPDATE xp_employees SET status = 'inativo' WHERE id = 11");
    $undo($lockedPunch, 1);
    $assert(wf_ponto_xp_sync($core, 1, $xp)['synced'] === 1, 'Estorno independe de perfil XP ativo');
    $assert((int) $xp->query("SELECT COUNT(*) FROM xp_sales WHERE source_entity_id = '$lockedPunch' AND deleted_at IS NULL")->fetchColumn() === 0, 'Perfil inativo nao impede estorno');
    fwrite(STDOUT, "OK: $checks verificacoes Ponto XP.\n");
} finally {
    if ($core->inTransaction()) $core->rollBack();
    if ($xp->inTransaction()) $xp->rollBack();
    $core->exec('DROP SCHEMA IF EXISTS ' . $coreSchema . ' CASCADE');
    $xp->exec('DROP SCHEMA IF EXISTS ' . $xpSchema . ' CASCADE');
}
