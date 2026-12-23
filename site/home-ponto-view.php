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
    if ($feedback === null || isset($feedback['review'])) {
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

function wf_ponto_url(?DateTimeImmutable $month, ?int $userId): string
{
    $params = ['ponto' => 1, 'mes' => $month?->format('Y-m'), 'usuario' => $userId];
    return '/?' . http_build_query($params);
}

function wf_ponto_short_duration(int $seconds): string
{
    return sprintf('%dh%02d', intdiv($seconds, 3600), intdiv($seconds % 3600, 60));
}

function wf_ponto_calendar_day(array $day, string $today, string $weekday): void
{
    $date = $day['date'];
    $iso = $date->format('Y-m-d');
    $marks = $day['marks'];
    $count = count($marks);
    $off = $day['day_off'];
    $seconds = (int) $day['seconds'];
    $classes = ['ponto-day'];
    if (!$day['in_month']) {
        $classes[] = 'is-adjacent';
    }
    if ($iso === $today) {
        $classes[] = 'is-today';
    }
    if ($off) {
        $classes[] = 'is-off';
    }
    $label = $weekday . ', ' . $date->format('d/m/Y');
    $summary = $count . ($count === 1 ? ' batida' : ' batidas');
    $duration = wf_ponto_view_duration($seconds);
    $details = [
        'date' => $iso,
        'label' => $label,
        'off' => $off,
        'worked' => $seconds > 0,
        'total' => $duration,
        'marks' => array_map(static fn(array $mark): array => [
            'id' => $mark['id'],
            'type' => $mark['type'] === 'entrada' ? 'Entrada' : 'Saída',
            'at' => $mark['at']->format('Y-m-d\TH:i:s.uP'),
            'adjusted' => $mark['adjusted'],
        ], $marks),
    ];
    ?>
    <button type="button" class="<?php echo implode(' ', $classes); ?>" aria-haspopup="dialog"
        aria-label="<?php echo wf_home_e($label . ($off ? ', folga' : '') . ', ' . $summary . ', ' . $duration); ?>"
        <?php if ($iso === $today): ?>aria-current="date"<?php endif; ?>
        data-day="<?php echo wf_home_e(json_encode($details, JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE)); ?>">
        <span class="ponto-date-line">
            <time datetime="<?php echo $iso; ?>"><?php echo $date->format('j'); ?></time>
            <?php if ($seconds > 0 || $count > 0): ?>
                <strong class="ponto-day-total" title="<?php echo $duration; ?>"><?php echo wf_ponto_short_duration($seconds); ?></strong>
            <?php endif; ?>
        </span>
        <?php if ($off): ?><span class="ponto-off-label">Folga</span><?php endif; ?>
        <?php if ($count > 0): ?>
            <span class="ponto-times">
                <?php foreach (array_slice($marks, 0, 4) as $mark): ?>
                    <span class="<?php echo $mark['type'] === 'entrada' ? 'clock-in' : 'clock-out'; ?>" title="<?php echo $mark['type'] === 'entrada' ? 'Entrada' : 'Saída'; ?><?php echo $mark['adjusted'] ? ' · Corrigido pelo administrador' : ''; ?>">
                        <?php echo $mark['at']->format('H:i'); ?><?php if ($mark['adjusted']): ?><sup>*</sup><?php endif; ?>
                    </span>
                <?php endforeach; ?>
            </span>
            <?php if ($count > 4): ?><span class="ponto-count">+<?php echo $count - 4; ?></span><?php endif; ?>
        <?php endif; ?>
    </button>
    <?php
}

function wf_ponto_admin_fields(string $action, int $targetId, string $csrf, string $month): void
{
    ?>
    <input type="hidden" name="wf_home_action" value="<?php echo wf_home_e($action); ?>">
    <input type="hidden" name="wf_home_csrf" value="<?php echo wf_home_e($csrf); ?>">
    <input type="hidden" name="ponto_usuario" value="<?php echo $targetId; ?>">
    <input type="hidden" name="mes" value="<?php echo $month; ?>">
    <?php
}

function wf_ponto_day_dialog(?int $targetId, string $csrf, string $month, string $userLabel): void
{
    ?>
    <dialog class="ponto-dialog" id="ponto-day" aria-labelledby="ponto-day-label">
        <header>
            <div><span><?php echo wf_home_e($userLabel); ?></span><h2 id="ponto-day-label"></h2></div>
            <button type="button" class="ponto-icon" data-close aria-label="Fechar">×</button>
        </header>
        <div class="ponto-dialog-total"><span data-count></span><strong data-total></strong></div>
        <div data-marks></div>
        <template id="ponto-mark">
            <div class="ponto-record">
                <div class="ponto-record-line">
                    <span data-type></span><strong data-time></strong>
                    <?php if ($targetId !== null): ?>
                        <button type="button" class="ponto-text-button" data-edit aria-expanded="false">Ajustar</button>
                    <?php endif; ?>
                </div>
                <small data-adjusted hidden>Corrigido pelo administrador</small>
                <?php if ($targetId !== null): ?>
                    <form method="post" action="/" class="ponto-edit" hidden>
                        <?php wf_ponto_admin_fields('ponto_ajustar', $targetId, $csrf, $month); ?>
                        <input type="hidden" name="ponto_batida">
                        <input type="hidden" name="ponto_expected_at">
                        <input aria-label="Novo horário" type="datetime-local" name="ponto_novo_horario" step="1" required>
                        <button class="wf-ponto-button">Salvar</button>
                    </form>
                <?php endif; ?>
            </div>
        </template>
        <?php if ($targetId !== null): ?>
            <form method="post" action="/" class="ponto-add">
                <?php wf_ponto_admin_fields('ponto_incluir', $targetId, $csrf, $month); ?>
                <input type="hidden" name="ponto_dia">
                <h3>Incluir batida</h3>
                <div class="ponto-add-times">
                    <label>Entrada<input type="time" name="ponto_entrada"></label>
                    <label>Saída<input type="time" name="ponto_saida"></label>
                </div>
                <button class="wf-ponto-button">Salvar batida</button>
            </form>
            <form method="post" action="/" class="ponto-off-form">
                <?php wf_ponto_admin_fields('ponto_folga', $targetId, $csrf, $month); ?>
                <input type="hidden" name="ponto_dia">
                <button class="ponto-text-button" name="ponto_folga"></button>
            </form>
        <?php endif; ?>
    </dialog>
    <?php
}

function wf_ponto_review_dialog(array $review, string $csrf, string $month, string $userLabel): void
{
    $isEntry = $review['entry'] !== '';
    $day = new DateTimeImmutable($review['day']);
    ?>
    <dialog class="ponto-dialog" id="ponto-review" aria-labelledby="ponto-review-title">
        <header>
            <div>
                <span><?php echo wf_home_e($userLabel); ?></span>
                <h2 id="ponto-review-title">Conferir correção</h2>
            </div>
        </header>
        <div class="ponto-dialog-total">
            <span><?php echo $isEntry ? 'Nova entrada' : 'Nova saída'; ?></span>
            <strong><?php echo $day->format('d/m/Y') . ' · ' . wf_home_e($isEntry ? $review['entry'] : $review['exit']); ?></strong>
        </div>
        <p>As próximas batidas mudam de tipo. Os horários continuam iguais.</p>
        <ul>
            <?php foreach ($review['changes'] as $change): ?>
                <li>
                    <time><?php echo (new DateTimeImmutable($change['at']))->format('d/m/Y H:i:s'); ?></time>
                    <span><?php echo $change['open'] ? 'Saída → <strong>Entrada</strong>' : 'Entrada → <strong>Saída</strong>'; ?></span>
                </li>
            <?php endforeach; ?>
        </ul>
        <form method="post" action="/">
            <?php wf_ponto_admin_fields('ponto_incluir', $review['target'], $csrf, $month); ?>
            <input type="hidden" name="ponto_dia" value="<?php echo wf_home_e($review['day']); ?>">
            <input type="hidden" name="ponto_entrada" value="<?php echo wf_home_e($review['entry']); ?>">
            <input type="hidden" name="ponto_saida" value="<?php echo wf_home_e($review['exit']); ?>">
            <input type="hidden" name="ponto_confirmacao" value="<?php echo wf_home_e($review['token']); ?>">
            <button type="button" class="ponto-text-button" data-cancel autofocus>Cancelar</button>
            <button class="wf-ponto-button">Confirmar correção</button>
        </form>
    </dialog>
    <?php
}

function wf_ponto_render_page(?array $status, ?array $month, string $csrf, ?array $feedback, string $userLabel, ?array $admin = null): void
{
    $monthNames = [1 => 'Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
    $weekdays = ['Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado', 'Domingo'];
    $targetId = $admin['selected_user_id'] ?? null;
    $viewingOwn = $admin === null || $targetId === $admin['own_user_id'];
    $today = new DateTimeImmutable('today', new DateTimeZone('America/Sao_Paulo'));
    $reference = $month['month_start'] ?? $today->modify('first day of this month');
    $yearMonth = $reference->format('Y-m');
    ?>
<!doctype html>
<html lang="pt-BR">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>Ponto · Wimifarma</title>
    <link rel="icon" type="image/svg+xml" href="<?php echo wf_home_e(wf_home_asset('assets/img/favicon.svg')); ?>">
    <link rel="stylesheet" href="/ponto.css?v=2">
    <script src="/ponto.js?v=2" defer></script>
</head>
<body class="wf-ponto-page" data-today="<?php echo $today->format('Y-m-d'); ?>">
    <header class="ponto-top">
        <div class="ponto-wrap">
            <a href="/" class="ponto-back" aria-label="Voltar para a Home" title="Voltar para a Home"><span aria-hidden="true">←</span> Início</a>
            <h1>Ponto</h1>
            <?php if ($admin === null): ?>
                <span class="ponto-person"><?php echo wf_home_e($userLabel); ?></span>
            <?php else: ?>
                <form method="get" action="/" class="ponto-person">
                    <input type="hidden" name="ponto" value="1">
                    <input type="hidden" name="mes" value="<?php echo $yearMonth; ?>">
                    <select name="usuario" aria-label="Selecionar pessoa" disabled>
                        <?php foreach ($admin['users'] as $person): ?>
                            <option value="<?php echo (int) $person['id']; ?>"<?php echo $person['id'] === $targetId ? ' selected' : ''; ?>><?php echo wf_home_e($person['label']); ?></option>
                        <?php endforeach; ?>
                    </select>
                </form>
            <?php endif; ?>
            <?php if ($viewingOwn): ?>
                <div class="ponto-clock"><?php wf_ponto_view_clock($status, $csrf, 'ponto'); ?></div>
            <?php endif; ?>
        </div>
    </header>
    <main class="ponto-wrap" id="ponto">
        <?php wf_ponto_view_feedback($feedback); ?>
        <div class="ponto-toolbar">
            <nav class="ponto-nav" aria-label="Mês do ponto">
                <a class="ponto-icon" aria-label="Mês anterior" href="<?php echo wf_home_e(wf_ponto_url($reference->modify('-1 month'), $targetId)); ?>">‹</a>
                <h2><button type="button" class="ponto-month-picker" popovertarget="ponto-months" aria-label="Selecionar mês"><?php echo $monthNames[(int) $reference->format('n')] . ' <span>' . $reference->format('Y') . '</span>'; ?></button></h2>
                <div id="ponto-months" popover>
                    <strong><?php echo $reference->format('Y'); ?></strong>
                    <div>
                        <?php foreach ($monthNames as $number => $name): ?>
                            <?php $choice = $reference->setDate((int) $reference->format('Y'), $number, 1); ?>
                            <a href="<?php echo wf_home_e(wf_ponto_url($choice, $targetId)); ?>"<?php if ($choice == $reference): ?> aria-current="true"<?php endif; ?>><?php echo $name; ?></a>
                        <?php endforeach; ?>
                    </div>
                </div>
                <a class="ponto-icon" aria-label="Próximo mês" href="<?php echo wf_home_e(wf_ponto_url($reference->modify('+1 month'), $targetId)); ?>">›</a>
                <a class="ponto-today-link" href="<?php echo wf_home_e(wf_ponto_url(null, $targetId)); ?>">Hoje</a>
            </nav>
            <?php if ($month !== null): ?>
                <div class="ponto-month-total"><span>Total do mês</span><strong><?php echo wf_ponto_view_duration($month['month_seconds']); ?></strong></div>
            <?php endif; ?>
        </div>
        <?php if ($month === null): ?>
            <p class="wf-ponto-feedback is-error" role="alert">Não foi possível carregar o mês. Tente novamente.</p>
        <?php else: ?>
            <section class="ponto-calendar" aria-label="Batidas do mês" style="--weeks: <?php echo count($month['weeks']); ?>">
                <div class="ponto-head" aria-hidden="true">
                    <?php foreach ($weekdays as $name): ?><span><?php echo mb_substr($name, 0, 3); ?><span class="ponto-long"><?php echo mb_substr($name, 3); ?></span></span><?php endforeach; ?>
                    <span>Total semanal</span>
                </div>
                <?php foreach ($month['weeks'] as $week): ?>
                    <div class="ponto-week">
                        <?php foreach ($week['days'] as $index => $day): ?>
                            <?php wf_ponto_calendar_day($day, $today->format('Y-m-d'), $weekdays[$index]); ?>
                        <?php endforeach; ?>
                        <div class="ponto-week-total" title="<?php echo wf_ponto_view_duration($week['seconds']); ?>">
                            <span class="ponto-week-caption">Semana</span>
                            <strong><?php echo wf_ponto_short_duration($week['seconds']); ?></strong>
                            <span class="ponto-week-bar" aria-hidden="true"><span style="width: <?php echo min(100, round($week['seconds'] * 100 / (42 * 3600), 1)); ?>%"></span></span>
                        </div>
                    </div>
                <?php endforeach; ?>
            </section>
            <?php wf_ponto_day_dialog($targetId, $csrf, $yearMonth, $userLabel); ?>
            <?php if ($targetId !== null && ($feedback['review']['target'] ?? null) === $targetId): ?>
                <?php wf_ponto_review_dialog($feedback['review'], $csrf, $yearMonth, $userLabel); ?>
            <?php endif; ?>
        <?php endif; ?>
    </main>
</body>
</html>
    <?php
}
