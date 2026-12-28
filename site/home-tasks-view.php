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
                <svg class="wf-task-pixel" viewBox="0 0 32 32" aria-hidden="true"><use href="/assets/home-tasks-pixel.svg?v=1#book"/></svg>
                Tarefas <span id="wf-tasks-count" hidden></span>
            </button>
        </h2>
        <button id="wf-tasks-history" type="button" aria-pressed="false" aria-controls="wf-tasks-list">
            <svg class="wf-task-glyph" viewBox="0 0 20 20" aria-hidden="true"><path d="M6 1h8v2h3v3h2v8h-2v3h-3v2H6v-2H3v-3H1V6h2V3h3zm0 2v2H5v1H3v8h2v1h1v2h8v-2h1v-1h2V6h-2V5h-1V3z" fill-rule="evenodd"/><path d="M9 5h2v5h3v2H9z"/></svg>
            Histórico
        </button>
        <button id="wf-tasks-add" class="wf-tasks-primary" type="button" aria-expanded="false" aria-controls="wf-tasks-editor">
            <svg class="wf-task-glyph" viewBox="0 0 16 16" aria-hidden="true"><path d="M6 1h4v5h5v4h-5v5H6v-5H1V6h5z"/></svg>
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
    <div id="wf-tasks-empty">
        <svg class="wf-task-pixel" viewBox="0 0 64 48" aria-hidden="true" hidden><use href="/assets/home-tasks-pixel.svg?v=1#cat"/></svg>
        <div><strong id="wf-tasks-empty-title">Carregando tarefas…</strong><p id="wf-tasks-empty-detail"></p></div>
    </div>
    <ul id="wf-tasks-list" aria-label="Tarefas abertas"></ul>
    <div id="wf-tasks-pages" hidden>
        <button id="wf-tasks-prev" type="button">Anterior</button>
        <span id="wf-tasks-range"></span>
        <button id="wf-tasks-next" type="button">Próxima</button>
    </div>
    <template id="wf-task-template">
        <li class="wf-task">
            <button class="wf-task-complete" type="button">
                <svg class="wf-task-glyph" viewBox="0 0 16 16" aria-hidden="true"><path d="M1 7h3v2h2V7h2V5h2V3h2V1h3v4h-2v2h-2v2H9v2H7v2H5v-2H3V9H1z"/></svg>
            </button>
            <div class="wf-task-body">
                <strong class="wf-task-title"></strong>
                <p class="wf-task-note" hidden></p>
                <div class="wf-task-meta"><span class="wf-task-created"></span><span class="wf-task-done" hidden></span></div>
            </div>
            <span class="wf-task-age"></span>
            <button class="wf-task-edit" type="button">
                <svg class="wf-task-pixel" viewBox="0 0 24 24" aria-hidden="true"><use href="/assets/home-tasks-pixel.svg?v=1#quill"/></svg>
                <span>Editar</span>
            </button>
        </li>
    </template>
</section>
