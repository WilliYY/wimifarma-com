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

function wf_ponto_icon(string $icon): void
{
    static $paths = [
        'clock' => 'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0ZM12 6v6l4 2',
        'history' => 'M3 11a9 9 0 1 1 2.2 7M3 5v6h6M12 7v5l3 2',
        'home' => 'M20 12H4m7-7-7 7 7 7',
        'calendar' => 'M6 5h12q3 0 3 3v10q0 3-3 3H6q-3 0-3-3V8q0-3 3-3ZM8 3v4m8-4v4M3 10h18M8 15h3v2H8z',
        'left' => 'm15 6-6 6 6 6',
        'right' => 'm9 6 6 6-6 6',
        'in' => 'M13 4h5q2 0 2 2v12q0 2-2 2h-5M3 12h12m-5-5 5 5-5 5',
        'out' => 'M11 4H6Q4 4 4 6v12q0 2 2 2h5m-2-8h12m-5-5 5 5-5 5',
        'off' => 'M3 9h14v5q0 5-5 5H8q-5 0-5-5zM17 10h2a3 3 0 0 1 0 6h-2M7 3v2m5-2v2',
        'edit' => 'M15 5l4 4M4 20l5-1L21 7a2 2 0 0 0 0-3l-1-1a2 2 0 0 0-3 0L5 15z',
        'remove' => 'M6 6l12 12M18 6 6 18',
        'check' => 'm5 12 4 4L19 6',
    ];
    ?><svg class="ponto-glyph" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="<?php echo $paths[$icon]; ?>"/></svg><?php
}

function wf_ponto_view_clock(?array $status, string $csrf, string $return, ?string $month = null, ?array $requests = null): void
{
    if ($status === null) {
        ?><p class="wf-ponto-note">Ponto indisponível no momento. Tente novamente em instantes.</p><?php
        return;
    }
    $open = (bool) $status['is_open'];
    $at = $status['at'];
    $overnight = $open && $at && $requests && $at->format('Y-m-d') < $requests['today'];
    ?>
    <p class="wf-ponto-state <?php echo $open ? 'is-open' : ''; ?>">
        <span class="wf-ponto-dot" aria-hidden="true"></span>
        <strong><?php echo $overnight ? 'Jornada do dia anterior em aberto' : ($open ? 'Em jornada' : 'Fora da jornada'); ?></strong>
        <?php if ($at instanceof DateTimeImmutable): ?>
            <span><?php echo $open ? 'Entrada' : 'Saída'; ?> · <time datetime="<?php echo wf_home_e($at->format(DateTimeInterface::ATOM)); ?>"><?php echo wf_home_e($at->format('d/m \à\s H:i:s')); ?></time></span>
        <?php else: ?>
            <span>Nenhuma batida registrada</span>
        <?php endif; ?>
    </p>
    <form class="wf-ponto-form" method="post" action="/">
        <input type="hidden" name="wf_home_action" value="ponto_bater">
        <input type="hidden" name="wf_home_csrf" value="<?php echo wf_home_e($csrf); ?>">
        <input type="hidden" name="ponto_expected_id" value="<?php echo wf_home_e((string) $status['id']); ?>">
        <input type="hidden" name="ponto_return" value="<?php echo wf_home_e($return); ?>">
        <?php if ($month !== null): ?><input type="hidden" name="mes" value="<?php echo wf_home_e($month); ?>"><?php endif; ?>
        <button class="wf-ponto-button" type="submit">
            <?php wf_ponto_icon($open ? 'out' : 'in'); ?>
            <span>Bater ponto<small><?php echo $open ? 'Saída' : 'Entrada'; ?></small></span>
        </button>
        <?php if ($requests !== null) wf_ponto_requests_button($requests); ?>
    </form>
    <?php
}

function wf_ponto_origin_label(array $mark): string
{
    if (!empty($mark['manual'])) return 'Inclusão pelo administrador';
    if (!isset($mark['origin_device'])) return 'Origem não registrada';
    $device = match ($mark['origin_device']) {
        'mobile' => 'Celular', 'tablet' => 'Tablet', 'desktop' => 'Computador',
        default => 'Dispositivo não identificado',
    };
    return $device . ' · ' . ($mark['origin_ip'] ? 'IP ' . $mark['origin_ip'] : 'IP indisponível');
}

function wf_ponto_requests_button(array $requests): void
{
    $pending = count(array_filter($requests['items'], static fn(array $item): bool => $item['state'] === 'pending'));
    ?>
    <button type="button" class="ponto-requests-button" data-open-requests aria-haspopup="dialog" aria-controls="ponto-requests">
        <?php wf_ponto_icon($requests['master'] ? 'clock' : 'history'); ?>
        <?php echo $requests['master'] ? 'Solicitações' : 'Esqueci'; ?>
        <?php if ($pending): ?><span><?php echo $pending; ?> <span class="wf-visually-hidden"><?php echo $pending === 1 ? 'pendente' : 'pendentes'; ?></span></span><?php endif; ?>
    </button>
    <?php
}

function wf_ponto_request_fields(string $csrf, string $return, string $month): void
{
    ?>
    <input type="hidden" name="wf_home_csrf" value="<?php echo wf_home_e($csrf); ?>">
    <input type="hidden" name="ponto_return" value="<?php echo wf_home_e($return); ?>">
    <input type="hidden" name="mes" value="<?php echo wf_home_e($month); ?>">
    <?php
}

function wf_ponto_date_picker(): void
{
    ?>
    <dialog class="ponto-dialog" id="ponto-date" aria-label="Selecionar data">
        <header>
            <button class="ponto-icon" type="button" data-month-step="-1" aria-label="Mês anterior"><?php wf_ponto_icon('left'); ?></button>
            <strong data-date-month aria-live="polite"></strong>
            <button class="ponto-icon" type="button" data-month-step="1" aria-label="Próximo mês"><?php wf_ponto_icon('right'); ?></button>
        </header>
        <div class="ponto-weekdays" aria-hidden="true">
            <?php foreach (['Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Dom'] as $day): ?><span><?php echo $day; ?></span><?php endforeach; ?>
        </div>
        <div data-date-grid role="group" aria-label="Dias do mês"></div>
        <footer>
            <button type="button" class="ponto-text-button" data-yesterday>Ontem</button>
            <button type="button" class="ponto-text-button" data-today>Hoje</button>
            <button type="button" class="ponto-text-button" data-close>Cancelar</button>
        </footer>
    </dialog>
    <?php
}

function wf_ponto_requests_dialog(array $requests, string $csrf, string $return, string $month): void
{
    $master = $requests['master'];
    $today = wf_home_e($requests['today']);
    $pending = $history = [];
    foreach ($requests['items'] as $item) {
        if ($item['state'] === 'pending') $pending[] = $item;
        elseif (in_array($item['state'], ['approved', 'rejected'], true)) $history[] = $item;
    }
    ?>
    <dialog class="ponto-dialog" id="ponto-requests" aria-labelledby="ponto-requests-title">
        <header class="ponto-request-head">
            <?php wf_ponto_icon('history'); ?>
            <div>
                <span><?php echo $master ? 'Equipe' : 'Meu ponto'; ?></span>
                <h2 id="ponto-requests-title"><?php echo $master ? 'Solicitações de ponto' : 'Esqueci de bater o ponto'; ?></h2>
            </div>
            <button type="button" class="ponto-text-button" data-close aria-label="Fechar"><?php wf_ponto_icon('remove'); ?></button>
        </header>
        <?php if (!$master): ?>
            <form method="post" action="/" data-request-form>
                <?php wf_ponto_request_fields($csrf, $return, $month); ?>
                <input type="hidden" name="wf_home_action" value="ponto_solicitar">
                <input type="hidden" name="ponto_pedido" disabled>
                <input type="hidden" name="ponto_revisao" disabled>
                <div class="ponto-request-fields">
                    <div>
                        <label for="ponto-dia" id="ponto-data-label">Data</label>
                        <input id="ponto-dia" type="date" name="ponto_dia" required max="<?php echo $today; ?>" value="<?php echo $today; ?>">
                        <button type="button" id="ponto-data-botao" data-select-date hidden aria-haspopup="dialog" aria-controls="ponto-date" aria-labelledby="ponto-data-label ponto-data-valor">
                            <?php wf_ponto_icon('calendar'); ?><span id="ponto-data-valor"></span><?php wf_ponto_icon('right'); ?>
                        </button>
                    </div>
                    <label>Hora<input type="time" name="ponto_hora" required step="60" aria-describedby="ponto-suggestion"></label>
                </div>
                <div class="ponto-request-kind" role="radiogroup" aria-label="Tipo de batida">
                    <label><input type="radio" name="ponto_tipo" value="entrada" required><?php wf_ponto_icon('in'); ?> Entrada<?php wf_ponto_icon('check'); ?></label>
                    <label><input type="radio" name="ponto_tipo" value="saida" required><?php wf_ponto_icon('out'); ?> Saída<?php wf_ponto_icon('check'); ?></label>
                </div>
                <p id="ponto-suggestion" role="status" aria-live="polite">Informe a hora para sugerir entrada ou saída.</p>
                <div class="ponto-request-actions">
                    <button type="button" class="ponto-text-button" data-cancel-edit hidden>Cancelar edição</button>
                    <button class="wf-ponto-button" type="submit">Enviar solicitação</button>
                </div>
                <p class="ponto-approval-note">Só conta nas horas após aprovação do administrador.</p>
            </form>
            <?php wf_ponto_date_picker(); ?>
        <?php endif; ?>
        <?php if ($master || $pending): ?>
            <h3>Aguardando aprovação · <?php echo count($pending); ?></h3>
            <?php if (!$pending): ?><p>Nenhuma solicitação pendente.</p><?php endif; ?>
        <?php endif; ?>
        <?php foreach ([$pending, $history] as $group => $items): ?>
            <?php if ($group === 1 && $items): ?><h3>Decisões recentes</h3><?php endif; ?>
            <?php foreach ($items as $item):
                $kind = $item['kind'] === 'entrada' ? 'Entrada' : 'Saída';
                $date = (new DateTimeImmutable($item['day']))->format('d/m/Y');
                $summary = $kind . ' às ' . $item['time'] . ' · ' . $date;
                ?>
                <div class="ponto-request-row" data-request-id="<?php echo (int) $item['id']; ?>">
                    <div>
                        <?php if ($master): ?><strong><?php echo wf_home_e($item['label']); ?></strong><?php endif; ?>
                        <span class="ponto-request-stamp"><?php wf_ponto_icon($item['kind'] === 'entrada' ? 'in' : 'out'); ?><b><?php echo $kind . ' ' . wf_home_e($item['time']); ?></b> · <?php echo $date; ?></span>
                    </div>
                    <?php if ($item['state'] === 'pending'): ?>
                        <form method="post" action="/" class="ponto-request-actions">
                            <?php wf_ponto_request_fields($csrf, $return, $month); ?>
                            <input type="hidden" name="ponto_pedido" value="<?php echo (int) $item['id']; ?>">
                            <input type="hidden" name="ponto_revisao" value="<?php echo (int) $item['revision']; ?>">
                            <?php if ($master): ?>
                                <input type="hidden" name="ponto_usuario" value="<?php echo (int) $item['user_id']; ?>">
                                <button type="submit" class="wf-ponto-button" name="wf_home_action" value="ponto_aprovar">Aprovar</button>
                                <button type="submit" class="ponto-text-button" name="wf_home_action" value="ponto_recusar" data-confirm="<?php echo wf_home_e('Recusar a solicitação de ' . $item['label'] . '? ' . $summary); ?>">Recusar</button>
                            <?php else: ?>
                                <button type="button" class="ponto-text-button" data-edit-request data-date="<?php echo wf_home_e($item['day']); ?>" data-time="<?php echo wf_home_e($item['time']); ?>" data-kind="<?php echo wf_home_e($item['kind']); ?>">Editar</button>
                                <button type="submit" class="ponto-text-button" name="wf_home_action" value="ponto_excluir_solicitacao" data-confirm="<?php echo wf_home_e('Excluir esta solicitação? ' . $summary); ?>">Excluir</button>
                            <?php endif; ?>
                        </form>
                    <?php else: ?>
                        <strong class="ponto-request-result <?php echo $item['state'] === 'approved' ? 'is-approved' : ''; ?>"><?php echo $item['state'] === 'approved' ? 'Aprovada' : 'Recusada'; ?></strong>
                    <?php endif; ?>
                </div>
            <?php endforeach; ?>
        <?php endforeach; ?>
    </dialog>
    <?php
}

function wf_ponto_render_shortcut(?array $status, string $csrf, ?array $feedback): void
{
    ?>
    <section class="wf-ponto-shortcut" id="ponto" aria-labelledby="wf-ponto-shortcut-title">
        <div class="wf-ponto-shortcut-heading">
            <h2 id="wf-ponto-shortcut-title"><?php wf_ponto_icon('clock'); ?> Meu ponto</h2>
            <a class="wf-ponto-link" href="/?ponto=1">Ver meu ponto <?php wf_ponto_icon('right'); ?></a>
        </div>
        <?php wf_ponto_view_feedback($feedback); ?>
        <?php wf_ponto_view_clock($status, $csrf, 'home', null, $status['requests'] ?? null); ?>
        <?php if (isset($status['at'])): ?>
            <span class="wf-ponto-source"><?php echo wf_home_e(wf_ponto_origin_label($status)); ?></span>
        <?php endif; ?>
        <?php if (isset($status['today'])):
            $today = $status['today'];
            $marks = $today['marks'];
            ?>
            <a class="wf-ponto-trace" href="/?ponto=1#hoje" title="Ver batidas de hoje e períodos concluídos">
                <span class="wf-ponto-recent">
                    <?php if (!$marks): ?>
                        <?php echo $today['paid_holiday'] ? 'Feriado' : ($today['day_off'] ? 'Folga' : 'Sem batidas hoje'); ?>
                    <?php else: ?>
                        <?php if (count($marks) > 4): ?><span>+<?php echo count($marks) - 4; ?></span><?php endif; ?>
                        <?php foreach (array_slice($marks, -4) as $mark): ?>
                            <span class="<?php echo $mark['type'] === 'entrada' ? 'is-in' : 'is-out'; ?>">
                                <?php wf_ponto_icon($mark['type'] === 'entrada' ? 'in' : 'out'); ?>
                                <span class="wf-visually-hidden"><?php echo $mark['type'] === 'entrada' ? 'Entrada' : 'Saída'; ?></span>
                                <?php echo $mark['at']->format('H:i') . ($mark['adjusted'] ? '*' : ''); ?>
                            </span>
                        <?php endforeach; ?>
                    <?php endif; ?>
                </span>
                <span>Hoje <strong><?php echo wf_ponto_short_duration($today['seconds']); ?></strong></span>
                <span>Semana <strong><?php echo wf_ponto_short_duration($today['week_seconds']); ?></strong></span>
            </a>
        <?php endif; ?>
        <?php if (($status['note'] ?? '') !== ''): ?>
            <p class="wf-ponto-today-note"><strong>Hoje</strong> <?php echo wf_home_e($status['note']); ?></p>
        <?php endif; ?>
        <?php if (isset($status['requests'])) wf_ponto_requests_dialog($status['requests'], $csrf, 'home', substr($status['requests']['today'], 0, 7)); ?>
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
    $holiday = $day['paid_holiday'];
    $offLabel = $holiday ? 'Feriado' : 'Folga';
    $offIcon = $holiday ? 'calendar' : 'off';
    $note = $day['note'] ?? '';
    $seconds = (int) $day['seconds'];
    $classes = ['ponto-day'];
    if (!$day['in_month']) {
        $classes[] = 'is-adjacent';
    }
    if ($iso === $today) {
        $classes[] = 'is-today';
    }
    if ($off) {
        $classes[] = $holiday ? 'is-holiday' : 'is-off';
    }
    if ($note !== '') $classes[] = 'has-note';
    $label = $weekday . ', ' . $date->format('d/m/Y');
    $summary = $count . ($count === 1 ? ' batida' : ' batidas');
    $duration = wf_ponto_view_duration($seconds);
    $details = [
        'date' => $iso,
        'label' => $label,
        'off' => $off,
        'holiday' => $holiday,
        'note' => $note,
        'revision' => $day['note_id'] ?? '0',
        'worked' => $day['has_work'],
        'total' => $duration,
        'marks' => array_map(static fn(array $mark): array => [
            'id' => $mark['id'],
            'type' => $mark['type'] === 'entrada' ? 'Entrada' : 'Saída',
            'editRevision' => $mark['edit_revision'],
            'at' => $mark['at']->format('Y-m-d\TH:i:s.uP'),
            'adjusted' => $mark['adjusted'],
            'origin' => wf_ponto_origin_label($mark),
            'duration' => $mark['period_seconds'] === null ? 'Em aberto' : wf_ponto_view_duration($mark['period_seconds']),
        ], $marks),
    ];
    ?>
    <button type="button" class="<?php echo implode(' ', $classes); ?>" aria-haspopup="dialog"
        aria-label="<?php echo wf_home_e($label . ($off ? ', ' . $offLabel : '') . ', ' . $summary . ', ' . $duration . ($note !== '' ? ', observação: ' . $note : '')); ?>"
        <?php if ($note !== ''): ?>title="<?php echo wf_home_e($note); ?>"<?php endif; ?>
        <?php if ($iso === $today): ?>aria-current="date"<?php endif; ?>
        data-day="<?php echo wf_home_e(json_encode($details, JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE)); ?>">
        <span class="ponto-date-line">
            <time datetime="<?php echo $iso; ?>"><?php echo $date->format('j'); ?></time>
            <?php if ($off && $count > 0): ?>
                <span class="ponto-off-label" title="<?php echo $offLabel; ?>"><?php wf_ponto_icon($offIcon); ?><span><?php echo $offLabel; ?></span></span>
            <?php elseif ($count > 4): ?>
                <span class="ponto-count">+<?php echo $count - 4; ?></span>
            <?php endif; ?>
            <?php if ($seconds > 0 || $count > 0): ?>
                <strong class="ponto-day-total" title="<?php echo $duration; ?>"><?php echo wf_ponto_short_duration($seconds); ?></strong>
            <?php endif; ?>
        </span>
        <?php if ($off && $count === 0): ?><span class="ponto-off-label"><?php wf_ponto_icon($offIcon); ?><?php echo $offLabel; ?></span><?php endif; ?>
        <?php if ($count > 0): ?>
            <span class="ponto-times<?php echo $marks[0]['type'] === 'entrada' ? ' paired' : ''; ?>">
                <?php foreach (array_slice($marks, 0, 4) as $position => $mark): ?>
                    <span class="<?php echo $mark['type'] === 'entrada' ? 'clock-in' : 'clock-out'; ?>" title="<?php echo $mark['type'] === 'entrada' ? 'Entrada' : 'Saída'; ?><?php echo $mark['adjusted'] ? ' · Corrigido pelo administrador' : ''; ?>">
                        <?php echo $mark['at']->format('H:i'); ?><?php if ($mark['adjusted']): ?><sup>*</sup><?php endif; ?>
                    </span>
                    <?php if ($position % 2 === 1 && $marks[0]['type'] === 'entrada' && $mark['period_seconds'] !== null): ?>
                        <span class="ponto-duration"><?php echo wf_ponto_short_duration($mark['period_seconds']); ?></span>
                    <?php endif; ?>
                <?php endforeach; ?>
            </span>
        <?php elseif ($note !== '' && !$off): ?>
            <span class="ponto-note-preview"><?php echo wf_home_e($note); ?></span>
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

function wf_ponto_day_dialog(?int $targetId, string $csrf, string $month, string $userLabel, ?array $status, bool $own, bool $canRequest = false): void
{
    ?>
    <dialog class="ponto-dialog" id="ponto-day" aria-labelledby="ponto-day-label">
        <header>
            <div class="ponto-day-person"><span><?php echo wf_home_e($userLabel); ?></span><h2 id="ponto-day-label"></h2></div>
            <div class="ponto-day-stats"><span data-count></span><strong data-total></strong></div>
            <button type="button" class="ponto-text-button" data-close>Fechar</button>
        </header>
        <p class="ponto-note-text" data-note hidden></p>
        <div data-marks></div>
        <?php if ($canRequest): ?>
            <button type="button" class="ponto-requests-button" data-open-requests aria-haspopup="dialog" aria-controls="ponto-requests"><?php wf_ponto_icon('history'); ?> Esqueci</button>
        <?php endif; ?>
        <?php if ($own): ?>
            <details class="ponto-notes">
                <summary>Adicionar observação</summary>
                <form method="post" action="/">
                    <input type="hidden" name="wf_home_action" value="ponto_observacao">
                    <input type="hidden" name="wf_home_csrf" value="<?php echo wf_home_e($csrf); ?>">
                    <input type="hidden" name="mes" value="<?php echo $month; ?>">
                    <input type="hidden" name="ponto_dia">
                    <input type="hidden" name="ponto_revisao">
                    <textarea aria-label="Observação do dia" rows="3" name="observacao" maxlength="300" placeholder="Ex. Feriado ou início de plantão"></textarea>
                    <div><button type="button" class="ponto-text-button" data-clear-note>Limpar</button><button class="wf-ponto-button">Salvar observação</button></div>
                </form>
            </details>
        <?php endif; ?>
        <template id="ponto-mark">
            <div class="ponto-record">
                <div class="ponto-record-line">
                    <span data-type></span>
                    <strong data-time></strong>
                    <span class="ponto-period" title="Duração do período"><?php wf_ponto_icon('clock'); ?><span data-period></span></span>
                    <div class="ponto-record-details">
                        <small data-origin></small>
                        <small data-adjusted hidden>Corrigido pelo administrador</small>
                    </div>
                    <?php if ($targetId !== null): ?>
                        <div class="ponto-record-actions">
                            <button type="button" class="ponto-text-button" data-edit aria-expanded="false"><?php wf_ponto_icon('edit'); ?><span>Editar</span></button>
                            <form method="post" action="/" class="ponto-remove">
                                <?php wf_ponto_admin_fields('ponto_retirar', $targetId, $csrf, $month); ?>
                                <input type="hidden" name="ponto_batida">
                                <input type="hidden" name="ponto_expected_at">
                                <button type="submit" class="ponto-text-button ponto-danger" aria-label="Retirar batida"><?php wf_ponto_icon('remove'); ?></button>
                            </form>
                        </div>
                    <?php endif; ?>
                </div>
                <?php if ($targetId !== null): ?>
                    <form method="post" action="/" class="ponto-edit" data-edit-form hidden>
                        <?php wf_ponto_admin_fields('ponto_ajustar', $targetId, $csrf, $month); ?>
                        <input type="hidden" name="ponto_batida">
                        <input type="hidden" name="ponto_expected_at">
                        <input type="hidden" name="ponto_expected_revision">
                        <label>Novo horário<input type="datetime-local" name="ponto_novo_horario" step="1" required></label>
                        <button class="wf-ponto-button">Salvar horário</button>
                    </form>
                <?php endif; ?>
            </div>
        </template>
        <?php if ($targetId !== null): ?>
            <form method="post" action="/" class="ponto-add">
                <?php wf_ponto_admin_fields('ponto_incluir', $targetId, $csrf, $month); ?>
                <input type="hidden" name="ponto_dia">
                <p class="ponto-admin-hint">Informe a entrada, a saída ou ambas.</p>
                <label>Entrada<input type="time" name="ponto_entrada"></label>
                <label>Saída<input type="time" name="ponto_saida"></label>
                <button class="wf-ponto-button">Incluir batida</button>
            </form>
            <form method="post" action="/" class="ponto-off-form">
                <?php wf_ponto_admin_fields('ponto_folga', $targetId, $csrf, $month); ?>
                <input type="hidden" name="ponto_dia">
                <button class="ponto-text-button" name="ponto_folga" data-off><?php wf_ponto_icon('off'); ?><span></span></button>
                <button class="ponto-text-button" name="ponto_folga" data-holiday><?php wf_ponto_icon('calendar'); ?><span></span></button>
            </form>
        <?php endif; ?>
    </dialog>
    <?php
}

function wf_ponto_review_dialog(array $review, string $csrf, string $month, string $userLabel): void
{
    $isApproval = ($review['action'] ?? '') === 'ponto_aprovar';
    $isRemoval = isset($review['remove_id']);
    $isEntry = $isRemoval ? (bool) $review['remove_open'] : $review['entry'] !== '';
    $day = new DateTimeImmutable($review['day']);
    ?>
    <dialog class="ponto-dialog" id="ponto-review" aria-labelledby="ponto-review-title">
        <header>
            <div>
                <span><?php echo wf_home_e($userLabel); ?></span>
                <h2 id="ponto-review-title"><?php echo $isApproval ? 'Conferir aprovação' : ($isRemoval ? 'Conferir retirada' : 'Conferir inclusão'); ?></h2>
            </div>
        </header>
        <div class="ponto-dialog-total">
            <span><?php echo $isRemoval ? ($isEntry ? 'Retirar entrada' : 'Retirar saída') : ($isEntry ? 'Nova entrada' : 'Nova saída'); ?></span>
            <strong><?php echo $day->format('d/m/Y') . ' · ' . wf_home_e($isRemoval ? (new DateTimeImmutable($review['remove_at']))->format('H:i:s') : ($isEntry ? $review['entry'] : $review['exit'])); ?></strong>
        </div>
        <?php if ($isRemoval): ?><p class="ponto-removal-warning">A batida sai do cálculo e permanece no histórico. Se gerou XP, esse crédito será estornado.</p><?php endif; ?>
        <?php if ($review['changes']): ?><p>As próximas batidas mudam de tipo. Os horários continuam iguais.</p><?php endif; ?>
        <ul>
            <?php foreach ($review['changes'] as $change): ?>
                <li>
                    <time><?php echo (new DateTimeImmutable($change['at']))->format('d/m/Y H:i:s'); ?></time>
                    <span><?php echo $change['open'] ? 'Saída → <strong>Entrada</strong>' : 'Entrada → <strong>Saída</strong>'; ?></span>
                </li>
            <?php endforeach; ?>
        </ul>
        <form method="post" action="/">
            <?php wf_ponto_admin_fields($isApproval ? 'ponto_aprovar' : ($isRemoval ? 'ponto_retirar' : 'ponto_incluir'), $review['target'], $csrf, $month); ?>
            <?php if (!$isApproval): ?><input type="hidden" name="ponto_dia" value="<?php echo wf_home_e($review['day']); ?>"><?php endif; ?>
            <?php if ($isApproval): ?>
                <input type="hidden" name="ponto_pedido" value="<?php echo (int) $review['request_id']; ?>">
                <input type="hidden" name="ponto_revisao" value="<?php echo (int) $review['request_revision']; ?>">
                <input type="hidden" name="ponto_return" value="ponto">
            <?php elseif ($isRemoval): ?>
                <input type="hidden" name="ponto_batida" value="<?php echo wf_home_e($review['remove_id']); ?>">
                <input type="hidden" name="ponto_expected_at" value="<?php echo wf_home_e($review['remove_at']); ?>">
            <?php else: ?>
                <input type="hidden" name="ponto_entrada" value="<?php echo wf_home_e($review['entry']); ?>">
                <input type="hidden" name="ponto_saida" value="<?php echo wf_home_e($review['exit']); ?>">
            <?php endif; ?>
            <input type="hidden" name="ponto_confirmacao" value="<?php echo wf_home_e($review['token']); ?>">
            <button type="button" class="ponto-text-button" data-cancel autofocus>Cancelar</button>
            <button class="wf-ponto-button<?php echo $isRemoval ? ' ponto-danger-button' : ''; ?>"><?php echo $isApproval ? 'Confirmar aprovação' : ($isRemoval ? 'Confirmar retirada' : 'Confirmar inclusão'); ?></button>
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
    <link rel="stylesheet" href="/ponto.css?v=13">
    <script src="/ponto.js?v=12" type="module"></script>
</head>
<body class="wf-ponto-page" data-today="<?php echo $today->format('Y-m-d'); ?>">
    <header class="ponto-top">
        <div class="ponto-wrap">
            <a href="/" class="ponto-back" aria-label="Voltar para a Home" title="Voltar para a Home"><?php wf_ponto_icon('home'); ?> Início</a>
            <h1><?php wf_ponto_icon('clock'); ?>Ponto</h1>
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
                <div class="ponto-clock"><?php wf_ponto_view_clock($status, $csrf, 'ponto', $yearMonth, $month['requests'] ?? null); ?></div>
            <?php endif; ?>
        </div>
    </header>
    <main class="ponto-wrap" id="ponto">
        <?php if ($targetId !== null && ($feedback['retry']['target'] ?? null) === $targetId): ?>
            <div data-retry="<?php echo wf_home_e(json_encode($feedback['retry'], JSON_THROW_ON_ERROR)); ?>">
                <?php wf_ponto_view_feedback($feedback); ?>
            </div>
        <?php else: ?>
            <?php wf_ponto_view_feedback($feedback); ?>
        <?php endif; ?>
        <div class="ponto-toolbar">
            <nav class="ponto-nav" aria-label="Mês do ponto">
                <a class="ponto-icon" aria-label="Mês anterior" href="<?php echo wf_home_e(wf_ponto_url($reference->modify('-1 month'), $targetId)); ?>"><?php wf_ponto_icon('left'); ?></a>
                <h2><button type="button" class="ponto-month-picker" popovertarget="ponto-months" aria-label="Selecionar mês"><?php echo $monthNames[(int) $reference->format('n')] . ' <span>' . $reference->format('Y') . '</span>'; ?></button></h2>
                <div id="ponto-months" popover>
                    <header>
                        <button class="ponto-icon" type="button" aria-label="Ano anterior" data-year-step="-1"><?php wf_ponto_icon('left'); ?></button>
                        <strong data-year aria-live="polite"><?php echo $reference->format('Y'); ?></strong>
                        <button class="ponto-icon" type="button" aria-label="Próximo ano" data-year-step="1"><?php wf_ponto_icon('right'); ?></button>
                    </header>
                    <div>
                        <?php foreach ($monthNames as $number => $name): ?>
                            <?php $choice = $reference->setDate((int) $reference->format('Y'), $number, 1); ?>
                            <a href="<?php echo wf_home_e(wf_ponto_url($choice, $targetId)); ?>"<?php if ($choice == $reference): ?> aria-current="true"<?php endif; ?>><?php echo $name; ?></a>
                        <?php endforeach; ?>
                    </div>
                </div>
                <a class="ponto-icon" aria-label="Próximo mês" href="<?php echo wf_home_e(wf_ponto_url($reference->modify('+1 month'), $targetId)); ?>"><?php wf_ponto_icon('right'); ?></a>
                <a class="ponto-today-link" href="<?php echo wf_home_e(wf_ponto_url(null, $targetId)); ?>"><?php wf_ponto_icon('calendar'); ?>Hoje</a>
            </nav>
            <?php if (!$viewingOwn && isset($month['requests'])) wf_ponto_requests_button($month['requests']); ?>
            <?php if ($month !== null): ?>
                <div class="ponto-month-total"><span>Total do mês</span><strong><?php echo wf_ponto_view_duration($month['month_seconds']); ?></strong></div>
            <?php endif; ?>
        </div>
        <p class="ponto-calendar-hint"><?php echo $targetId !== null ? 'Selecione um dia para editar batidas, marcar folga ou feriado.' : 'Selecione um dia para ver as batidas e suas observações.'; ?></p>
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
                        <?php $complete = $week['seconds'] >= 42 * 3600; ?>
                        <div class="ponto-week-total<?php echo $complete ? ' is-complete' : ''; ?>" title="<?php echo wf_ponto_view_duration($week['seconds']); ?>">
                            <span class="ponto-week-caption">Semana</span>
                            <strong><?php if ($complete) wf_ponto_icon('check'); ?><?php echo wf_ponto_short_duration($week['seconds']); ?></strong>
                            <span class="ponto-week-bar" aria-hidden="true"><span style="width: <?php echo min(100, round($week['seconds'] * 100 / (42 * 3600), 1)); ?>%"></span></span>
                        </div>
                    </div>
                <?php endforeach; ?>
            </section>
            <?php if (isset($month['requests'])) wf_ponto_requests_dialog($month['requests'], $csrf, 'ponto', $yearMonth); ?>
            <?php wf_ponto_day_dialog($targetId, $csrf, $yearMonth, $userLabel, $viewingOwn ? $status : null, $viewingOwn, $viewingOwn && isset($month['requests']) && !$month['requests']['master']); ?>
            <?php if ($targetId !== null && ($feedback['review']['target'] ?? null) === $targetId): ?>
                <?php wf_ponto_review_dialog($feedback['review'], $csrf, $yearMonth, $userLabel); ?>
            <?php endif; ?>
        <?php endif; ?>
    </main>
</body>
</html>
    <?php
}
