<?php
declare(strict_types=1);

function wf_ponto_view_duration(int $seconds): string
{
    $seconds = max(0, $seconds);
    $time = sprintf('%dh %02dmin', intdiv($seconds, 3600), intdiv($seconds % 3600, 60));
    return $seconds % 60 === 0 ? $time : $time . sprintf(' %02ds', $seconds % 60);
}

function wf_ponto_view_feedback(?array $feedback): void
{
    if ($feedback === null) {
        return;
    }
    $ok = (bool) $feedback['ok'];
    ?>
    <p class="wf-ponto-feedback <?php echo $ok ? 'is-ok' : 'is-error'; ?>" role="<?php echo $ok ? 'status' : 'alert'; ?>"><?php echo wf_home_e((string) $feedback['message']); ?></p>
    <?php
}

function wf_ponto_view_clock(?array $status, string $csrf, string $return): void
{
    if ($status === null) {
        ?><p class="wf-ponto-note">Ponto indisponível no momento. Tente novamente em instantes.</p><?php
        return;
    }
    $open = (bool) $status['is_open'];
    $at = $status['at'];
    ?>
    <p class="wf-ponto-state <?php echo $open ? 'is-open' : ''; ?>">
        <span class="wf-ponto-dot" aria-hidden="true"></span>
        <strong><?php echo $open ? 'Em jornada' : 'Fora da jornada'; ?></strong>
        <?php if ($at instanceof DateTimeImmutable): ?>
            <span>desde <time datetime="<?php echo wf_home_e($at->format(DateTimeInterface::ATOM)); ?>"><?php echo wf_home_e($at->format('d/m/Y \à\s H:i:s')); ?></time></span>
        <?php else: ?>
            <span>Nenhuma batida registrada</span>
        <?php endif; ?>
    </p>
    <form class="wf-ponto-form" method="post" action="/">
        <input type="hidden" name="wf_home_action" value="ponto_bater">
        <input type="hidden" name="wf_home_csrf" value="<?php echo wf_home_e($csrf); ?>">
        <input type="hidden" name="ponto_expected_id" value="<?php echo wf_home_e((string) $status['id']); ?>">
        <input type="hidden" name="ponto_return" value="<?php echo wf_home_e($return); ?>">
        <button class="wf-ponto-button" type="submit"><?php echo $open ? 'Bater saída' : 'Bater entrada'; ?></button>
    </form>
    <?php
}

function wf_ponto_render_shortcut(?array $status, string $csrf, ?array $feedback): void
{
    ?>
    <section class="wf-ponto-shortcut" id="ponto" aria-labelledby="wf-ponto-shortcut-title">
        <div class="wf-ponto-shortcut-heading">
            <h2 id="wf-ponto-shortcut-title">Meu ponto</h2>
            <a class="wf-ponto-link" href="/?ponto=1">Ver meu ponto <span aria-hidden="true">→</span></a>
        </div>
        <?php wf_ponto_view_feedback($feedback); ?>
        <?php wf_ponto_view_clock($status, $csrf, 'home'); ?>
    </section>
    <?php
}

function wf_ponto_render_page(?array $status, ?array $month, string $csrf, ?array $feedback, string $userLabel, ?array $admin = null): void
{
    $monthNames = [1 => 'Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
    $dayNames = [1 => 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado', 'Domingo'];
    $viewingOwn = $admin === null || (int) $admin['selected_user_id'] === (int) $admin['own_user_id'];
    ?>
<!doctype html>
<html lang="pt-BR">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>Ponto · Wimifarma</title>
    <link rel="icon" type="image/svg+xml" href="<?php echo wf_home_e(wf_home_asset('assets/img/favicon.svg')); ?>">
    <link rel="stylesheet" href="/ponto.css">
</head>
<body class="wf-ponto-page">
    <header class="wf-ponto-header">
        <a class="wf-ponto-brand" href="/" aria-label="Wimifarma — voltar para a Home"><img src="<?php echo wf_home_e(wf_home_asset('assets/img/logo-wimifarma-home-animated.svg')); ?>" alt="Wimifarma" width="256" height="100"></a>
        <a class="wf-ponto-link" href="/">Voltar para a Home</a>
    </header>
    <main class="wf-ponto-main" id="ponto">
        <div class="wf-ponto-title">
            <div><h1><?php echo $viewingOwn ? 'Meu ponto' : 'Ponto da equipe'; ?></h1><p><?php echo wf_home_e($userLabel); ?></p></div>
            <?php if ($month !== null): ?>
                <div class="wf-ponto-month-total"><span>Total do mês</span><strong><?php echo wf_home_e(wf_ponto_view_duration((int) $month['month_seconds'])); ?></strong><small>Somente períodos encerrados no resumo do mês</small></div>
            <?php endif; ?>
        </div>
        <?php wf_ponto_view_feedback($feedback); ?>
        <?php if ($admin !== null): ?>
            <section class="wf-ponto-admin" aria-labelledby="wf-ponto-admin-title">
                <h2 id="wf-ponto-admin-title">Ajustar horários</h2>
                <form class="wf-ponto-admin-selector" method="get" action="/">
                    <input type="hidden" name="ponto" value="1">
                    <label for="wf-ponto-user">Pessoa</label>
                    <select name="usuario" id="wf-ponto-user">
                        <?php foreach ($admin['users'] as $person): ?>
                            <option value="<?php echo (int) $person['id']; ?>"<?php echo (int) $person['id'] === (int) $admin['selected_user_id'] ? ' selected' : ''; ?>><?php echo wf_home_e((string) $person['label']); ?></option>
                        <?php endforeach; ?>
                    </select>
                    <button class="wf-ponto-button wf-ponto-button-secondary" type="submit">Ver horários</button>
                </form>
                <p class="wf-ponto-note">Abra uma batida abaixo para corrigir o horário. O registro original é preservado.</p>
            </section>
        <?php endif; ?>
        <?php if ($viewingOwn): ?>
        <section class="wf-ponto-clock" aria-labelledby="wf-ponto-clock-title">
            <h2 id="wf-ponto-clock-title">Registrar agora</h2>
            <?php wf_ponto_view_clock($status, $csrf, 'ponto'); ?>
            <p class="wf-ponto-note">O horário é registrado no servidor. Uma entrada em aberto só entra nos totais depois da saída.</p>
        </section>
        <?php endif; ?>
        <?php if ($month === null): ?>
            <p class="wf-ponto-feedback is-error" role="alert">Não foi possível carregar o resumo do mês. Tente novamente em instantes.</p>
        <?php else: ?>
            <section class="wf-ponto-history" aria-labelledby="wf-ponto-month-title">
                <div class="wf-ponto-history-heading">
                    <h2 id="wf-ponto-month-title"><?php echo wf_home_e($monthNames[(int) $month['month_start']->format('n')] . ' de ' . $month['month_start']->format('Y')); ?></h2>
                    <p>Semanas de segunda a domingo · Meta semanal de 42h · Escala 5×2</p>
                </div>
                <p class="wf-ponto-note">A semana inclui os dias dos meses vizinhos, identificados abaixo. O total do mês considera apenas os dias deste mês.</p>
                <?php foreach ($month['weeks'] as $weekIndex => $week): ?>
                    <?php $difference = (int) $week['seconds'] - 42 * 3600; ?>
                    <section class="wf-ponto-week" aria-labelledby="wf-ponto-week-<?php echo (int) $weekIndex; ?>">
                        <header class="wf-ponto-week-heading">
                            <div><h3 id="wf-ponto-week-<?php echo (int) $weekIndex; ?>">Semana de <?php echo wf_home_e($week['start']->format('d/m') . ' a ' . $week['end']->format('d/m')); ?></h3><span>Segunda a domingo</span></div>
                            <div class="wf-ponto-week-total"><strong><?php echo wf_home_e(wf_ponto_view_duration((int) $week['seconds'])); ?> <small>/ 42h</small></strong><span><?php echo $difference === 0 ? 'Meta atingida' : wf_home_e(wf_ponto_view_duration(abs($difference)) . ($difference < 0 ? ' abaixo da meta' : ' acima da meta')); ?></span></div>
                        </header>
                        <div class="wf-ponto-days">
                            <?php foreach ($week['days'] as $day): ?>
                                <?php
                                $marks = $day['marks'];
                                $count = count($marks);
                                $lastMark = $count > 0 ? $marks[$count - 1] : null;
                                ?>
                                <article class="wf-ponto-day<?php echo $day['in_month'] ? '' : ' is-other-month'; ?>">
                                    <div class="wf-ponto-day-date"><strong><?php echo wf_home_e($dayNames[(int) $day['date']->format('N')]); ?></strong><time datetime="<?php echo wf_home_e($day['date']->format('Y-m-d')); ?>"><?php echo wf_home_e($day['date']->format('d/m/Y')); ?></time><?php if (!$day['in_month']): ?><span class="wf-ponto-other-label">Outro mês</span><?php endif; ?></div>
                                    <div class="wf-ponto-day-marks">
                                        <span class="wf-ponto-count"><?php echo $count; ?> <?php echo $count === 1 ? 'batida' : 'batidas'; ?></span>
                                        <?php if ($count === 0): ?>
                                            <p class="wf-ponto-empty">Sem batidas</p>
                                        <?php else: ?>
                                            <ul class="wf-ponto-marks">
                                                <?php foreach ($marks as $mark): ?>
                                                    <li>
                                                        <div class="wf-ponto-mark-value"><span><?php echo $mark['type'] === 'entrada' ? 'Entrada' : 'Saída'; ?></span><time datetime="<?php echo wf_home_e($mark['at']->format(DateTimeInterface::ATOM)); ?>"><?php echo wf_home_e($mark['at']->format('H:i:s')); ?></time><?php if (!empty($mark['adjusted'])): ?><small class="wf-ponto-adjusted">Ajustado</small><?php endif; ?></div>
                                                        <?php if ($admin !== null): ?>
                                                            <details class="wf-ponto-adjust">
                                                                <summary>Ajustar horário<span class="wf-ponto-sr-only"> da <?php echo $mark['type'] === 'entrada' ? 'entrada' : 'saída'; ?> de <?php echo wf_home_e($day['date']->format('d/m/Y') . ' às ' . $mark['at']->format('H:i:s')); ?></span></summary>
                                                                <form method="post" action="/">
                                                                    <input type="hidden" name="wf_home_action" value="ponto_ajustar">
                                                                    <input type="hidden" name="wf_home_csrf" value="<?php echo wf_home_e($csrf); ?>">
                                                                    <input type="hidden" name="ponto_usuario" value="<?php echo (int) $admin['selected_user_id']; ?>">
                                                                    <input type="hidden" name="ponto_batida" value="<?php echo wf_home_e((string) $mark['id']); ?>">
                                                                    <input type="hidden" name="ponto_expected_at" value="<?php echo wf_home_e($mark['at']->format('Y-m-d\TH:i:s.uP')); ?>">
                                                                    <label>Data e horário<input type="datetime-local" name="ponto_novo_horario" step="1" value="<?php echo wf_home_e($mark['at']->format('Y-m-d\TH:i:s')); ?>" required></label>
                                                                    <button class="wf-ponto-button wf-ponto-button-secondary" type="submit">Salvar ajuste</button>
                                                                </form>
                                                            </details>
                                                        <?php endif; ?>
                                                    </li>
                                                <?php endforeach; ?>
                                            </ul>
                                            <?php if ($lastMark['type'] === 'entrada'): ?><p class="wf-ponto-note">Entrada sem saída neste dia.</p><?php endif; ?>
                                        <?php endif; ?>
                                    </div>
                                    <div class="wf-ponto-day-total"><span>Total do dia</span><strong><?php echo wf_home_e(wf_ponto_view_duration((int) $day['seconds'])); ?></strong></div>
                                </article>
                            <?php endforeach; ?>
                        </div>
                    </section>
                <?php endforeach; ?>
            </section>
        <?php endif; ?>
    </main>
</body>
</html>
    <?php
}
