<?php
declare(strict_types=1);

require_once __DIR__ . '/home-tasks.php';

function wf_home_tasks_response(int $status, array $payload): never
{
    http_response_code($status);
    header('Content-Type: application/json; charset=UTF-8');
    echo json_encode(['ok' => $status === 200] + $payload, JSON_UNESCAPED_UNICODE | JSON_INVALID_UTF8_SUBSTITUTE);
    exit;
}

function wf_home_tasks_dispatch(): never
{
    $method = $_SERVER['REQUEST_METHOD'];
    if ($method !== 'GET' && $method !== 'POST') {
        header('Allow: GET, POST');
        wf_home_tasks_response(405, ['error' => 'Método inválido.']);
    }

    $login = $_SESSION['wf_home_user'] ?? null;
    if (empty($_SESSION['wf_home_authenticated']) || !is_string($login) || $login === '') {
        wf_home_tasks_response(401, ['error' => 'Entre novamente para ver as tarefas.']);
    }
    $write = $method === 'POST';
    $csrf = $_POST['csrf'] ?? null;
    if ($write && (!is_string($csrf) || !hash_equals($_SESSION['wf_home_csrf'], $csrf))) {
        wf_home_tasks_response(403, ['error' => 'A sessão mudou. Atualize a Home.']);
    }

    try {
        $core = wf_home_core_pdo();
        if (!$core) {
            throw new RuntimeException('core_unavailable');
        }
        $unavailable = false;
        $user = wf_home_core_user_identity($login, $unavailable, $core);
        if ($unavailable) {
            throw new RuntimeException('identity_unavailable');
        }
        // The tab identifies the expected account only. The session determines the actor.
        $expectedUser = ($write ? $_POST : $_GET)['user_id'] ?? null;
        if (!$user || !wf_home_core_user_can_login_home($user) || !wf_home_tasks_allowed($user)
            || $expectedUser !== (string) $user['id']) {
            wf_home_tasks_response(403, ['error' => 'Confira a conta na Home para acessar as tarefas.']);
        }
        if ($write) {
            wf_home_tasks_response(200, wf_home_tasks_write($core, $user, $_POST));
        }

        session_write_close();
        $history = $_GET['history'] ?? '0';
        $offset = $_GET['offset'] ?? '0';
        if (!in_array($history, ['0', '1'], true) || !is_string($offset) || !preg_match('/\A[0-9]{1,9}\z/', $offset)) {
            wf_home_tasks_response(400, ['error' => 'Página de tarefas inválida.']);
        }
        wf_home_tasks_response(200, wf_home_tasks_read($core, $user, $history === '1', (int) $offset));
    } catch (HomeTaskException $error) {
        wf_home_tasks_response($error->getCode(), ['error' => $error->getMessage()]);
    } catch (Throwable $error) {
        error_log('home_tasks unavailable: ' . get_class($error) . ' ' . $error->getCode());
        header('Retry-After: 5');
        wf_home_tasks_response(503, ['error' => 'Tarefas indisponíveis. Tente novamente em instantes.']);
    }
}
