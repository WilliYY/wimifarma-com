<?php
if (!isset($homeTasksCsrf, $homeTasksUserId)) {
    http_response_code(404);
    exit;
}
?>
<section class="wf-tasks" id="wf-tasks" aria-label="Tarefas rápidas"
    data-user-id="<?php echo (int) $homeTasksUserId; ?>"
    data-csrf="<?php echo htmlspecialchars($homeTasksCsrf, ENT_QUOTES, 'UTF-8'); ?>">
    <div class="wf-tasks-head">
        <h2>
            <button id="wf-tasks-active" type="button" aria-pressed="true" aria-controls="wf-tasks-list">
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m3 6 2 2 4-5M12 6h9M3 15l2 2 4-5M12 15h9"/></svg>
                Tarefas <span id="wf-tasks-count" hidden></span>
            </button>
        </h2>
        <button id="wf-tasks-history" type="button" aria-pressed="false" aria-controls="wf-tasks-list">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 4v6h6M3 10a9 9 0 1 1 1 7M12 7v5l3 2"/></svg>
            Histórico
        </button>
        <button id="wf-tasks-add" class="wf-tasks-primary" type="button" aria-expanded="false" aria-controls="wf-tasks-editor">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>
            Nova tarefa
        </button>
    </div>
    <div id="wf-tasks-editor-place">
        <form id="wf-tasks-editor" method="post" autocomplete="off" hidden>
            <label class="wf-visually-hidden" for="wf-tasks-title">Título da tarefa</label>
            <input id="wf-tasks-title" name="title" type="text" maxlength="240" required placeholder="O que precisa ser feito?">
            <label class="wf-visually-hidden" for="wf-tasks-note">Observação</label>
            <textarea id="wf-tasks-note" name="note" rows="2" maxlength="2000" placeholder="Observação (opcional)"></textarea>
            <div class="wf-tasks-actions">
                <button id="wf-tasks-cancel" type="button">Cancelar</button>
                <button class="wf-tasks-primary" type="submit">
                    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m4 12 5 5L20 6"/></svg>
                    <span>Criar tarefa</span>
                </button>
            </div>
        </form>
    </div>
    <div class="wf-tasks-feedback" role="status">
        <span id="wf-tasks-message"></span>
        <button id="wf-tasks-retry" type="button" hidden>Atualizar</button>
    </div>
    <p id="wf-tasks-empty">Carregando tarefas…</p>
    <ul id="wf-tasks-list" aria-label="Tarefas abertas"></ul>
    <div id="wf-tasks-pages" hidden>
        <button id="wf-tasks-prev" type="button">Anterior</button>
        <span id="wf-tasks-range"></span>
        <button id="wf-tasks-next" type="button">Próxima</button>
    </div>
    <template id="wf-task-template">
        <li class="wf-task">
            <button class="wf-task-complete" type="button">
                <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="m7 12 3.5 3.5L17 9"/></svg>
            </button>
            <div class="wf-task-body">
                <strong class="wf-task-title"></strong>
                <p class="wf-task-note" hidden></p>
                <div class="wf-task-meta"><span class="wf-task-created"></span><span class="wf-task-done" hidden></span></div>
            </div>
            <span class="wf-task-age"></span>
            <button class="wf-task-edit" type="button">
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m4 15 12-12a2.8 2.8 0 0 1 4 4L8 19l-5 1 1-5Zm10-10 4 4"/></svg>
                <span>Editar</span>
            </button>
        </li>
    </template>
</section>
