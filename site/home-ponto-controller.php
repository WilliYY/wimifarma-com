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

function wf_home_ponto_handle_post(?PDO $db, int $userId, bool $canAdjust, string $action, string $csrf): never
{
    $postedCsrf = $_POST['wf_home_csrf'] ?? null;
    if (!is_string($postedCsrf) || !hash_equals($csrf, $postedCsrf)) {
        http_response_code(403);
        exit('A página expirou. Abra o Ponto novamente.');
    }

    $adjusting = $action === 'ponto_ajustar';
    if ($adjusting && !$canAdjust) {
        http_response_code(403);
        exit('Apenas a conta mestre pode ajustar horários.');
    }

    $feedback = array('ok' => false, 'message' => 'Não foi possível registrar. Confira o estado atual do ponto antes de tentar novamente.');
    $targetId = $adjusting ? wf_home_ponto_id($_POST['ponto_usuario'] ?? null) : null;
    $returnPath = ($_POST['ponto_return'] ?? null) === 'ponto' ? '/?ponto=1#ponto' : '/#ponto';
    if ($adjusting) {
        $returnPath = $targetId !== null ? '/?ponto=1&usuario=' . $targetId . '#ponto' : '/?ponto=1#ponto';
        $feedback['message'] = 'Confira o horário, a ordem das batidas e se essa marcação já foi ajustada em outra aba.';
    }

    if ($db !== null) {
        try {
            if ($adjusting) {
                $punchId = wf_home_ponto_id($_POST['ponto_batida'] ?? null);
                $expectedAt = $_POST['ponto_expected_at'] ?? null;
                $newAt = wf_home_ponto_adjustment_date($_POST['ponto_novo_horario'] ?? null);
                if ($targetId !== null && $punchId !== null && is_string($expectedAt) && strlen($expectedAt) <= 40 && $newAt !== null
                    && wf_ponto_adjust($db, $userId, $targetId, (string) $punchId, $expectedAt, $newAt)) {
                    $feedback = array('ok' => true, 'message' => 'Horário atualizado. A batida original foi preservada.');
                }
            } else {
                $expectedId = $_POST['ponto_expected_id'] ?? null;
                if (is_string($expectedId) && ($expectedId === '0' || wf_home_ponto_id($expectedId) !== null)) {
                    $recorded = wf_ponto_punch($db, $userId, $expectedId);
                    $feedback = $recorded === null
                        ? array('ok' => false, 'message' => 'O estado do ponto mudou. Confira a última batida abaixo.')
                        : array('ok' => true, 'message' => $recorded['is_open'] ? 'Entrada registrada.' : 'Saída registrada.');
                }
            }
        } catch (Throwable $error) {
            error_log('Wimifarma Ponto: falha ao registrar (' . $error->getCode() . ').');
        }
    }

    $_SESSION['wf_ponto_feedback'] = array('user_id' => $userId, 'feedback' => $feedback);
    header('Location: ' . wf_home_url($returnPath), true, 303);
    exit;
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

    $status = null;
    $month = null;
    if ($db !== null) {
        try {
            if ($selectedUserId === $userId) {
                $status = wf_ponto_status($db, $userId);
            }
            if ($showPage) {
                $month = wf_ponto_month($db, $selectedUserId);
            }
        } catch (Throwable $error) {
            error_log('Wimifarma Ponto: falha ao consultar (' . $error->getCode() . ').');
        }
    }
    if ($showPage) {
        wf_ponto_render_page($status, $month, $csrf, $feedback, $selectedLabel, $admin);
        exit;
    }
    return array('status' => $status, 'csrf' => $csrf, 'feedback' => $feedback);
}
