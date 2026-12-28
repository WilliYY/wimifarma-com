<?php
declare(strict_types=1);

// Run from the CLI against a disposable local PHP server, never the live site.
if (PHP_SAPI !== 'cli') {
    exit(1);
}

$cookie = '';
function request_home(?array $form = null, string $path = '/home.php', ?string $refresh = null): array
{
    global $cookie;
    $options = [
        'method' => $form === null ? 'GET' : 'POST',
        'header' => "Cookie: $cookie\r\nContent-Type: application/x-www-form-urlencoded",
        'follow_location' => 0, 'ignore_errors' => true, 'timeout' => 5,
    ];
    if ($form !== null) {
        $options['content'] = http_build_query($form);
    }
    if ($refresh !== null) {
        $options['method'] = 'HEAD';
        $options['header'] .= "\r\nX-WF-Home-Session: " . $refresh;
    }
    $body = file_get_contents('http://127.0.0.1:18712' . $path, false, stream_context_create(['http' => $options]));
    $headers = $http_response_header ?? [];
    foreach ($headers as $header) {
        if (preg_match('/^Set-Cookie: (WFHOME=[^;]+)/i', $header, $match)) {
            $cookie = $match[1];
        }
    }
    return [(int) explode(' ', $headers[0] ?? '')[1], $body, $headers];
}

foreach (['ponto_bater', 'ponto_desfazer', 'ponto_observacao', 'ponto_ajustar', 'ponto_retirar', 'ponto_incluir', 'ponto_folga', 'login', 'switch_user'] as $action) {
    $cookie = '';
    [$status, $body, $headers] = request_home(['wf_home_action' => $action, 'wf_home_csrf' => 'expirado']);
    if ($status !== 303 || !in_array('Location: /', $headers, true)) {
        throw new RuntimeException("$action após expiração retornou $status, esperado 303 para a Home.");
    }
    [$status, $body] = request_home();
    if ($status !== 200 || !str_contains($body, 'sessão expirou') || !str_contains($body, 'name="wf_home_csrf"')) {
        throw new RuntimeException("$action não recuperou o formulário de login.");
    }
    if (str_starts_with($action, 'ponto_') && !str_contains($body, 'Ponto não foi alterado')) {
        throw new RuntimeException('Faltou avisar que a ação de ponto não foi executada.');
    }
    [$status, $body] = request_home();
    if ($status !== 200 || str_contains($body, 'sessão expirou')) {
        throw new RuntimeException("F5 repetiu o aviso de $action.");
    }
}
$taskPath = '/home.php?tarefas_rapidas=1&user_id=2';
foreach ([null, ['action' => 'create', 'user_id' => '2']] as $form) {
    [$status, $body] = request_home($form, $taskPath);
    $result = json_decode($body, true, 8, JSON_THROW_ON_ERROR);
    if ($status !== 401 || ($result['ok'] ?? null) !== false || isset($result['tasks'])) {
        throw new RuntimeException('Tarefas sem sessão devem retornar 401 JSON.');
    }
}
if (getenv('WF_TEST_HOME_ISOLATED') === '1') {
    // Simulate a previously authenticated tab on the old PHP storage, without user data.
    session_name('WFHOME');
    session_start();
    $csrf = bin2hex(random_bytes(16));
    $_SESSION = ['wf_home_authenticated' => true, 'wf_home_user' => 'idle_test',
        'wf_home_csrf' => $csrf, 'wf_home_last_visit' => time() - 10 * 3600];
    $cookie = $legacy = 'WFHOME=' . session_id();
    session_write_close();
    [$status, , $headers] = request_home(null, '/home.php', $csrf);
    if ($status !== 204 || $cookie === $legacy || !preg_grep('/^Set-Cookie: WFHOME_SSO=.+;.*HttpOnly/i', $headers)) {
        throw new RuntimeException("Falha ao migrar sessão após 10 horas e renovar o acesso dos módulos ($status).");
    }
    $current = $cookie;
    foreach ([null, ['action' => 'edit', 'user_id' => '2', 'csrf' => 'expirado']] as $form) {
        [$status, $body] = request_home($form, $taskPath);
        $result = json_decode($body, true, 8, JSON_THROW_ON_ERROR);
        if ($status !== 403 || ($result['ok'] ?? null) !== false || isset($result['tasks'])) {
            throw new RuntimeException('Tarefas devem recusar outra conta ou CSRF inválido.');
        }
    }
    [$status, , $headers] = request_home(null, '/home.php', 'outra-aba');
    if ($status !== 401 || preg_grep('/^Set-Cookie: WFHOME_SSO=/', $headers)) {
        throw new RuntimeException('Uma aba antiga conseguiu renovar o acesso.');
    }
    [$status, , $headers] = request_home(['wf_home_action' => 'ponto_bater', 'wf_home_csrf' => 'antigo']);
    if ($status !== 303 || !in_array('Location: /#ponto', $headers, true)) {
        throw new RuntimeException('O Ponto aceitou uma página antiga ou deixou o POST no navegador.');
    }
    [$status, $body] = request_home();
    if ($status !== 200 || !str_contains($body, 'O Ponto não foi alterado') || !str_contains($body, 'data-wf-home-user-login="idle_test"')
        || str_contains($body, 'id="wf-tasks"') || str_contains($body, 'home-tasks.js')) {
        throw new RuntimeException("Falha na volta à Home depois de um formulário antigo ($status).");
    }
    request_home(null, '/home.php?sair=1');
    foreach ([$current, $legacy] as $cookie) {
        if (request_home(null, '/home.php', $csrf)[0] !== 401) {
            throw new RuntimeException('Sessão anterior ainda aceita depois de sair.');
        }
    }
    echo "Home: migração, 10 horas de inatividade, SSO, conta trocada, Ponto e saída.\n";
}
echo "Home: 9 ações expiradas, aviso único e F5 sem reenvio.\n";
