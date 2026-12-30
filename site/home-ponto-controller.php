<?php
declare(strict_types=1);

require_once __DIR__ . '/home-ponto-lib.php';
require_once __DIR__ . '/home-ponto-view.php';

function wf_home_ponto_id(mixed $value): ?int
{
    if (!is_string($value) || preg_match('/\A[1-9][0-9]{0,18}\z/', $value) !== 1) {
        return null;
    }
    $id = filter_var($value, FILTER_VALIDATE_INT);
    return $id === false ? null : $id;
}

function wf_home_ponto_adjustment_date(mixed $value): ?DateTimeImmutable
{
    if (!is_string($value) || preg_match('/\A\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?\z/', $value) !== 1) {
        return null;
    }
    $format = strlen($value) === 16 ? 'Y-m-d\TH:i' : 'Y-m-d\TH:i:s';
    $date = DateTimeImmutable::createFromFormat('!' . $format, $value, new DateTimeZone('America/Sao_Paulo'));
    return $date !== false && $date->format($format) === $value ? $date : null;
}

function wf_home_ponto_month(mixed $value): ?DateTimeImmutable
{
    if (!is_string($value) || preg_match('/\A[1-9]\d{3}-(0[1-9]|1[0-2])\z/', $value) !== 1) {
        return null;
    }
    return wf_home_ponto_adjustment_date($value . '-01T00:00');
}

function wf_home_ponto_request_time(array $data): ?DateTimeImmutable
{
    $day = $data['ponto_dia'] ?? null;
    $time = $data['ponto_hora'] ?? null;
    if (!is_string($day) || strlen($day) !== 10 || !is_string($time) || strlen($time) !== 5
        || !wf_home_ponto_month(substr($day, 0, 7))) return null;
    return wf_home_ponto_adjustment_date($day . 'T' . $time);
}

function wf_home_ponto_hint(): never
{
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: private, no-store');
    $fail = static function (int $code): never {
        http_response_code($code);
        exit('{"reason":"unavailable","kind":null}');
    };
    if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
        header('Allow: POST');
        $fail(405);
    }
    $login = $_SESSION['wf_home_user'] ?? null;
    $csrf = $_SESSION['wf_home_csrf'] ?? null;
    if (empty($_SESSION['wf_home_authenticated']) || !is_string($login) || !is_string($csrf)
        || $csrf === '' || !hash_equals($csrf, $_SERVER['HTTP_X_WF_HOME_SESSION'] ?? '')
        || isset($_POST['ponto_usuario'])) $fail(403);
    $at = wf_home_ponto_request_time($_POST);
    $ignore = wf_home_ponto_id($_POST['ponto_pedido'] ?? null);
    if (!$at || (isset($_POST['ponto_pedido']) && !$ignore)) $fail(422);
    try {
        $db = wf_home_core_pdo();
        if (!$db) $fail(503);
        $db->beginTransaction();
        $db->exec('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
        $identity = wf_home_core_user_identity($login, $unavailable, $db);
        if ($unavailable || !$identity || !wf_home_core_user_can_login_home($identity)
            || $identity['username_normalized'] === 'adm') {
            $db->rollBack();
            $fail($unavailable ? 503 : 403);
        }
        $hint = wf_ponto_request_hint($db, (int) $identity['id'], $at, $ignore);
        $db->commit();
        exit(json_encode($hint, JSON_THROW_ON_ERROR));
    } catch (Throwable $error) {
        if (isset($db) && $db->inTransaction()) $db->rollBack();
        error_log('Wimifarma Ponto: falha na sugestão (' . $error->getCode() . ').');
        $fail(503);
    }
}

function wf_home_ponto_own_request(PDO $db, int $userId, string $action): array
{
    $delete = $action === 'ponto_excluir_solicitacao';
    $editing = $delete || isset($_POST['ponto_pedido']) || isset($_POST['ponto_revisao']);
    $id = wf_home_ponto_id($_POST['ponto_pedido'] ?? null);
    $revision = wf_home_ponto_id($_POST['ponto_revisao'] ?? null);
    if ($editing && (!$id || !$revision)) {
        return ['ok' => false, 'message' => 'Reabra o pedido para conferir a versão atual.'];
    }
    $at = $kind = null;
    if (!$delete) {
        $at = wf_home_ponto_request_time($_POST);
        $kind = $_POST['ponto_tipo'] ?? null;
        if (!$at || !in_array($kind, ['entrada', 'saida'], true)) {
            return ['ok' => false, 'message' => 'Informe o dia, a hora e se foi entrada ou saída.'];
        }
    }
    if (!wf_ponto_write_request($db, $userId, $id, $revision, $at, $kind)) {
        return ['ok' => false, 'message' => 'Pedido não alterado. Confira as pendências, as folgas e se o horário já passou ou foi registrado.'];
    }
    return ['ok' => true, 'message' => $delete ? 'Pedido excluído.' : ($editing
        ? 'Pedido atualizado. Aguarde a aprovação.' : 'Pedido enviado para aprovação.')];
}

function wf_home_ponto_admin_write(PDO $db, int $userId, int $targetId, string $action): array
{
    if ($action === 'ponto_aprovar' || $action === 'ponto_recusar') {
        $id = wf_home_ponto_id($_POST['ponto_pedido'] ?? null);
        $revision = wf_home_ponto_id($_POST['ponto_revisao'] ?? null);
        $token = $_POST['ponto_confirmacao'] ?? null;
        if (!$id || !$revision || ($token !== null && (!is_string($token) || !preg_match('/^[a-f0-9]{64}$/D', $token)))) {
            return ['ok' => false, 'message' => 'Pedido inválido. Confira as pendências.'];
        }
        if ($action === 'ponto_recusar') {
            return wf_ponto_reject_request($db, $userId, $targetId, $id, $revision)
                ? ['ok' => true, 'message' => 'Pedido recusado. O ponto foi mantido.']
                : ['ok' => false, 'message' => 'O pedido mudou. Confira as pendências.'];
        }
        $preview = null;
        if (wf_ponto_approve_request($db, $userId, $targetId, $id, $revision, $token, $preview)) {
            return ['ok' => true, 'message' => 'Pedido aprovado. Batida registrada.'];
        }
        if ($preview !== null) return ['review' => $preview];
        return ['ok' => false, 'message' => 'Nada foi registrado. Confira se o pedido mudou, a ordem das batidas e as folgas.'];
    }
    if ($action === 'ponto_retirar') {
        $id = wf_home_ponto_id($_POST['ponto_batida'] ?? null);
        $expected = $_POST['ponto_expected_at'] ?? null;
        $token = $_POST['ponto_confirmacao'] ?? null;
        if ($id === null || !is_string($expected) || strlen($expected) > 40
            || ($token !== null && (!is_string($token) || !preg_match('/^[a-f0-9]{64}$/D', $token)))) {
            return ['ok' => false, 'message' => 'Abra a batida novamente.'];
        }
        $preview = null;
        if (wf_ponto_remove($db, $userId, $targetId, (string) $id, $expected, $token, $preview)) {
            return ['ok' => true, 'message' => 'Batida retirada pelo administrador.'];
        }
        if ($preview !== null) {
            return ['review' => $preview + ['action' => $action, 'target' => $targetId]];
        }
        return ['ok' => false, 'message' => 'Não foi possível retirar. Confira se a batida mudou ou se o período atravessa uma folga.'];
    }
    if ($action === 'ponto_ajustar') {
        $punchId = wf_home_ponto_id($_POST['ponto_batida'] ?? null);
        $expectedAt = $_POST['ponto_expected_at'] ?? null;
        $revision = $_POST['ponto_expected_revision'] ?? null;
        $newAt = wf_home_ponto_adjustment_date($_POST['ponto_novo_horario'] ?? null);
        if (!is_string($revision) || !preg_match('/\A(?:entrada|saida):\d{1,19}:\d{1,19}\z/', $revision)) {
            return ['ok' => false, 'message' => 'Reabra o dia e confira a batida antes de editar.'];
        }
        if ($punchId === null || $newAt === null || !is_string($expectedAt)
            || !preg_match('/\A\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}[+-]\d{2}:\d{2}\z/', $expectedAt)) {
            return ['ok' => false, 'message' => 'Confira a data e abra a batida novamente.'];
        }
        if (wf_ponto_adjust($db, $userId, $targetId, (string) $punchId, $expectedAt, $newAt, $revision, $reason)) {
            return ['ok' => true, 'message' => 'Horário atualizado.'];
        }
        if ($reason === 'stale') {
            return ['ok' => false, 'message' => 'A batida mudou. Reabra o dia e confira a entrada ou saída antes de editar.'];
        }
        return [
            'ok' => false, 'message' => $reason === 'order'
                ? 'Os horários devem ser diferentes, estar em ordem e não podem ser futuros.'
                : 'Confira a data, as folgas e os feriados.',
            'retry' => ['target' => $targetId, 'id' => (string) $punchId, 'at' => $expectedAt, 'revision' => $revision, 'value' => $newAt->format('Y-m-d\TH:i:s')],
        ];
    }

    $day = $_POST['ponto_dia'] ?? null;
    if (!is_string($day) || wf_home_ponto_adjustment_date($day . 'T00:00') === null) {
        return ['ok' => false, 'message' => 'Data inválida.'];
    }
    if ($action === 'ponto_folga') {
        $value = $_POST['ponto_folga'] ?? null;
        if (in_array($value, ['0', '1', 'feriado'], true)
            && wf_ponto_set_day_off($db, $userId, $targetId, $day, $value !== '0', $value === 'feriado')) {
            return ['ok' => true, 'message' => match ($value) {
                'feriado' => 'Feriado remunerado marcado. Crédito de 8h.',
                '1' => 'Folga marcada.',
                '0' => 'Marcação do dia removida.',
            }];
        }
        return ['ok' => false, 'message' => 'Confira se já há horas ou batidas nesse dia.'];
    }

    $start = $_POST['ponto_entrada'] ?? '';
    $end = $_POST['ponto_saida'] ?? '';
    $entry = is_string($start) ? wf_home_ponto_adjustment_date($day . 'T' . $start) : null;
    $exit = is_string($end) ? wf_home_ponto_adjustment_date($day . 'T' . $end) : null;
    if (($entry === null && $exit === null) || ($start !== '' && !$entry) || ($end !== '' && !$exit)) {
        return ['ok' => false, 'message' => 'Informe a entrada, a saída ou ambas.'];
    }
    $confirmation = $_POST['ponto_confirmacao'] ?? null;
    if ($confirmation !== null && (!is_string($confirmation) || !preg_match('/^[a-f0-9]{64}$/D', $confirmation))) {
        return ['ok' => false, 'message' => 'Confirmação inválida. Confira as batidas novamente.'];
    }
    $preview = null;
    if (!wf_ponto_add_missing($db, $userId, $targetId, $entry, $exit, $confirmation, $preview)) {
        if ($confirmation !== null) {
            return ['ok' => false, 'message' => 'O ponto mudou. Confira as batidas antes de corrigir.'];
        }
        if ($preview !== null) {
            return ['review' => $preview + ['target' => $targetId, 'day' => $day, 'entry' => $start, 'exit' => $end]];
        }
        return [
            'ok' => false, 'message' => 'Confira a ordem dos horários e as folgas. Para um período completo, preencha entrada e saída.',
            'retry' => ['target' => $targetId, 'day' => $day, 'entry' => $start, 'exit' => $end],
        ];
    }
    return ['ok' => true, 'message' => 'Ponto corrigido pelo administrador.'];
}

function wf_home_ponto_handle_post(?PDO $db, int $userId, bool $canAdjust, string $action, string $csrf): never
{
    $postedCsrf = $_POST['wf_home_csrf'] ?? null;
    if (!is_string($postedCsrf) || !hash_equals($csrf, $postedCsrf)) {
        $_SESSION['wf_ponto_feedback'] = [
            'user_id' => $userId,
            'feedback' => ['ok' => false, 'message' => 'A página expirou. O Ponto não foi alterado. Confira a conta e tente novamente.'],
        ];
        header('Location: ' . wf_home_url('/#ponto'), true, 303);
        exit;
    }

    if ($action === 'ponto_desfazer') {
        http_response_code(403);
        exit('Somente a conta mestre pode retirar uma batida pelo calendário.');
    }
    $note = $action === 'ponto_observacao';
    $ownRequest = in_array($action, ['ponto_solicitar', 'ponto_excluir_solicitacao'], true);
    if (($note || $ownRequest) && isset($_POST['ponto_usuario'])) {
        http_response_code(403);
        exit('Esta ação só está disponível no seu próprio ponto.');
    }
    $adjusting = !$note && !$ownRequest && $action !== 'ponto_bater';
    if ($adjusting && !$canAdjust) {
        http_response_code(403);
        exit('Apenas a conta mestre pode ajustar horários.');
    }

    $feedback = array('ok' => false, 'message' => 'Não foi possível registrar. Confira o estado atual do ponto antes de tentar novamente.');
    $targetId = $adjusting ? wf_home_ponto_id($_POST['ponto_usuario'] ?? null) : null;
    $month = wf_home_ponto_month($_POST['mes'] ?? null);
    $returnPath = $adjusting || $note || ($_POST['ponto_return'] ?? null) === 'ponto'
        ? wf_ponto_url($month, $targetId) : '/#ponto';
    if (in_array($action, ['ponto_aprovar', 'ponto_recusar'], true) && ($_POST['ponto_return'] ?? null) === 'home') {
        $returnPath = '/#ponto';
    }

    if ($db !== null) {
        try {
            if ($ownRequest) {
                $feedback = wf_home_ponto_own_request($db, $userId, $action);
            } elseif ($note) {
                $day = $_POST['ponto_dia'] ?? null;
                $text = $_POST['observacao'] ?? null;
                $revision = $_POST['ponto_revisao'] ?? null;
                $feedback = ['ok' => false, 'message' => 'Confira a observação. O dia pode ter sido alterado em outra aba.'];
                if (is_string($day) && strlen($day) === 10 && wf_home_ponto_adjustment_date($day . 'T00:00') !== null
                    && is_string($text) && strlen($text) <= 1500 && is_string($revision)
                    && wf_ponto_save_note($db, $userId, $day, $revision, str_replace("\r\n", "\n", $text))) {
                    $feedback = ['ok' => true, 'message' => trim($text) === '' ? 'Observação removida.' : 'Observação salva.'];
                }
            } elseif ($adjusting) {
                if ($targetId !== null) {
                    $feedback = wf_home_ponto_admin_write($db, $userId, $targetId, $action);
                    if ($action === 'ponto_aprovar' && isset($feedback['review'])) {
                        $returnPath = wf_ponto_url(wf_home_ponto_month(substr($feedback['review']['day'], 0, 7)), $targetId);
                    }
                }
            } else {
                $expectedId = $_POST['ponto_expected_id'] ?? null;
                if (is_string($expectedId) && strlen($expectedId) <= 100) {
                    $recorded = wf_ponto_punch($db, $userId, $expectedId);
                    $feedback = $recorded === null
                        ? array('ok' => false, 'message' => 'Batida não registrada. Confira a última batida e evite repetir o mesmo segundo.')
                        : array('ok' => true, 'message' => ($recorded['is_open'] ? 'Entrada' : 'Saída') . ' registrada em ' . $recorded['at']->format('d/m/Y \à\s H:i:s') . '.');
                }
            }
        } catch (Throwable $error) {
            error_log('Wimifarma Ponto: falha ao registrar (' . $error->getCode() . ').');
        }
    }

    if ($db && !empty($feedback['ok']) && in_array($action, ['ponto_bater', 'ponto_retirar', 'ponto_incluir', 'ponto_aprovar'], true)) {
        wf_home_ponto_sync_rewards($db, $targetId ?? $userId);
    }
    $_SESSION['wf_ponto_feedback'] = array('user_id' => $userId, 'feedback' => $feedback);
    header('Location: ' . wf_home_url($returnPath), true, 303);
    exit;
}

function wf_home_ponto_sync_rewards(PDO $db, int $userId): void
{
    try {
        wf_ponto_xp_sync($db, $userId);
    } catch (Throwable $error) {
        if ($db->inTransaction()) $db->rollBack();
        error_log('Ponto: XP pendente de sincronização.');
    }
}

function wf_home_ponto_context(array $identity, string $userLabel, bool $showPage, string $action): array
{
    $userId = (int) $identity['id'];
    $canAdjust = ($identity['username_normalized'] ?? '') === 'adm';
    $csrf = (string) $_SESSION['wf_home_csrf'];
    $db = wf_home_core_pdo();
    if ($action !== '') {
        wf_home_ponto_handle_post($db, $userId, $canAdjust, $action, $csrf);
    }

    $pontoFlash = $_SESSION['wf_ponto_feedback'] ?? null;
    unset($_SESSION['wf_ponto_feedback']);
    $feedback = ($pontoFlash['user_id'] ?? null) === $userId ? $pontoFlash['feedback'] : null;
    $selectedUserId = $userId;
    $selectedLabel = $userLabel;
    $admin = null;
    if ($showPage && !$canAdjust && isset($_GET['usuario'])) {
        http_response_code(403);
        exit('Você pode consultar somente o seu ponto.');
    }
    if ($showPage && $canAdjust) {
        $users = array($userId => $userLabel);
        foreach (wf_home_core_active_users() as $user) {
            $users[(int) $user['id']] = wf_home_switch_user_label($user);
        }
        $selectedUserId = isset($_GET['usuario']) ? wf_home_ponto_id($_GET['usuario']) : $userId;
        if ($selectedUserId === null || !isset($users[$selectedUserId])) {
            http_response_code(404);
            exit('Usuário do ponto não encontrado.');
        }
        $selectedLabel = $users[$selectedUserId];
        $options = array();
        foreach ($users as $id => $label) {
            $options[] = array('id' => $id, 'label' => $label);
        }
        $admin = array('users' => $options, 'selected_user_id' => $selectedUserId, 'own_user_id' => $userId);
    }

    if ($db && $feedback === null) {
        wf_home_ponto_sync_rewards($db, $selectedUserId);
    }
    $reference = $showPage ? wf_home_ponto_month($_GET['mes'] ?? null) : null;
    if ($showPage && isset($_GET['mes']) && $reference === null) {
        http_response_code(400);
        exit('Mês inválido. <a href="/?ponto=1">Abrir mês atual</a>');
    }
    $status = null;
    $month = null;
    if ($db !== null) {
        try {
            $db->beginTransaction();
            $db->exec('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
            if ($selectedUserId === $userId) {
                $status = wf_ponto_status($db, $userId);
                if (!$showPage) {
                    $status['today'] = wf_ponto_today($db, $userId, new DateTimeImmutable());
                    $status['note'] = $status['today']['note'] ?? '';
                }
            }
            if ($showPage) {
                $month = wf_ponto_month($db, $selectedUserId, $reference);
                $month['requests'] = wf_ponto_requests($db, $userId);
            } else {
                $status['requests'] = wf_ponto_requests($db, $userId);
            }
            $db->commit();
        } catch (Throwable $error) {
            if ($db->inTransaction()) $db->rollBack();
            error_log('Wimifarma Ponto: falha ao consultar (' . $error->getCode() . ').');
        }
    }
    if ($showPage) {
        wf_ponto_render_page($status, $month, $csrf, $feedback, $selectedLabel, $admin);
        exit;
    }
    return array('status' => $status, 'csrf' => $csrf, 'feedback' => $feedback);
}
