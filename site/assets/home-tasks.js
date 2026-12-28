(() => {
    'use strict';
    const root = document.getElementById('wf-tasks');
    if (!root) return;

    const get = (suffix) => document.getElementById('wf-tasks-' + suffix);
    const form = get('editor');
    const title = get('title');
    const note = get('note');
    const list = get('list');
    const active = get('active');
    const history = get('history');
    const add = get('add');
    const retry = get('retry');
    const feedback = root.querySelector('.wf-tasks-feedback');
    const submit = form.querySelector('button[type="submit"]');
    const dateFormat = new Intl.DateTimeFormat('pt-BR', {
        timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short',
    });
    const pageSize = 30;
    let viewingHistory = false;
    let offset = 0;
    let total = 0;
    let requestId = 0;
    let writing = false;
    let expired = false;
    let editing = null;
    let token = '';
    let snapshot = '';
    let returnFocus = null;
    let retryAction = null;

    function announce(message = '', error = false, action = null, label = 'Atualizar') {
        get('message').textContent = message;
        feedback.dataset.error = String(error);
        retryAction = action;
        retry.hidden = !action;
        retry.textContent = label;
    }

    function syncButtons() {
        const locked = writing || !form.hidden || expired;
        for (const button of [active, history, add, ...list.querySelectorAll('.wf-task-edit, .wf-task-complete')]) {
            button.disabled = locked || button.closest('[data-age="done"]') !== null;
        }
        get('prev').disabled = locked || offset === 0;
        get('next').disabled = locked || offset + pageSize >= total;
        get('cancel').disabled = writing;
        submit.disabled = writing;
        title.readOnly = note.readOnly = writing;
        form.setAttribute('aria-busy', String(writing));
    }

    function closeEditor() {
        form.reset();
        form.hidden = true;
        title.setCustomValidity('');
        form.closest('.wf-task')?.classList.remove('is-editing');
        get('editor-place').append(form);
        get('editor-place').after(feedback);
        add.setAttribute('aria-expanded', 'false');
        editing = null;
        token = '';
        syncButtons();
        returnFocus?.focus({ preventScroll: true });
        returnFocus = null;
    }

    function expireSession() {
        expired = true;
        requestId++;
        closeEditor();
        list.replaceChildren();
        snapshot = '';
        get('count').hidden = get('pages').hidden = get('empty').hidden = true;
        announce('A sessão mudou. Recarregue a página para conferir a conta.', true,
            () => location.reload(), 'Recarregar');
    }

    async function request(data, showHistory = viewingHistory, start = offset) {
        const params = new URLSearchParams({ tarefas_rapidas: '1' });
        if (data) {
            data.set('csrf', root.dataset.csrf);
            data.set('user_id', root.dataset.userId);
        } else {
            params.set('user_id', root.dataset.userId);
            params.set('history', showHistory ? '1' : '0');
            params.set('offset', String(start));
        }
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 15000);
        try {
            const response = await fetch('./?' + params, {
                method: data ? 'POST' : 'GET', body: data, cache: 'no-store',
                credentials: 'same-origin', signal: controller.signal,
            });
            if (response.redirected || response.status === 401 || response.status === 403) {
                expireSession();
                throw new Error();
            }
            const json = await response.json();
            if (!response.ok || !json.ok) {
                const error = new Error(json.error || 'Não foi possível atualizar a tarefa.');
                error.status = response.status;
                throw error;
            }
            return json;
        } finally {
            clearTimeout(timeout);
        }
    }

    function openEditor(task, trigger) {
        if (writing || expired || !form.hidden) return;
        requestId++;
        announce();
        list.removeAttribute('aria-busy');
        editing = task;
        returnFocus = trigger;
        title.value = task?.title || '';
        note.value = task?.note || '';
        submit.querySelector('span').textContent = task ? 'Salvar' : 'Criar tarefa';
        if (task) {
            const row = trigger.closest('.wf-task');
            row.classList.add('is-editing');
            row.append(form, feedback);
        } else {
            add.setAttribute('aria-expanded', 'true');
        }
        form.hidden = false;
        syncButtons();
        title.focus();
    }

    function ageOf(task, now) {
        if (task.completedAt) return ['done', 'Concluída'];
        const days = Math.floor((now - Date.parse(task.createdAt)) / 86400000);
        if (days >= 2) return ['late', days + ' dias'];
        return days === 1 ? ['day', '1 dia'] : ['new', 'Recente'];
    }

    function makeRow(task, age) {
        const row = document.getElementById('wf-task-template').content.firstElementChild.cloneNode(true);
        row.dataset.id = task.id;
        row.dataset.age = age[0];
        row.querySelector('.wf-task-age').textContent = age[1];
        row.querySelector('.wf-task-title').textContent = task.title;
        const obs = row.querySelector('.wf-task-note');
        obs.hidden = !task.note;
        obs.textContent = task.note;
        row.querySelector('.wf-task-created').textContent =
            task.createdBy + ' · ' + dateFormat.format(new Date(task.createdAt));
        const complete = row.querySelector('.wf-task-complete');
        const edit = row.querySelector('.wf-task-edit');
        if (task.completedAt) {
            const done = row.querySelector('.wf-task-done');
            done.hidden = false;
            done.textContent = 'Concluída por ' + task.completedBy + ' · ' + dateFormat.format(new Date(task.completedAt));
            complete.setAttribute('aria-hidden', 'true');
            complete.disabled = true;
            edit.remove();
        } else {
            complete.title = 'Concluir tarefa';
            complete.setAttribute('aria-label', 'Concluir ' + task.title);
            complete.addEventListener('click', () => save('complete', task, row));
            edit.setAttribute('aria-label', 'Editar ' + task.title);
            edit.addEventListener('click', () => openEditor(task, edit));
        }
        return row;
    }

    function render(data) {
        const ages = data.tasks.map((task) => ageOf(task, Date.parse(data.now)));
        const next = JSON.stringify([data.tasks, ages, data.total, data.activeCount, viewingHistory, offset]);
        if (next === snapshot) return;
        const focus = document.activeElement;
        const focusedId = focus.closest('.wf-task')?.dataset.id;
        const rows = data.tasks.map((task, i) => makeRow(task, ages[i]));
        list.replaceChildren(...rows);
        list.setAttribute('aria-label', viewingHistory ? 'Tarefas concluídas' : 'Tarefas abertas');
        active.setAttribute('aria-pressed', String(!viewingHistory));
        history.setAttribute('aria-pressed', String(viewingHistory));
        total = data.total;
        get('count').textContent = data.activeCount;
        get('count').hidden = false;
        get('empty').hidden = total > 0;
        get('empty').querySelector('svg').removeAttribute('hidden');
        get('empty-title').textContent = viewingHistory ? 'Histórico vazio' : 'Tudo em dia!';
        get('empty-detail').textContent = viewingHistory ? 'Nenhuma tarefa concluída ainda.' : 'Nenhuma tarefa aberta.';
        get('range').textContent = (offset + 1) + '–' + (offset + rows.length) + ' de ' + total;
        get('pages').hidden = total <= pageSize;
        syncButtons();
        snapshot = next;
        if (focusedId) {
            const row = rows.find((item) => item.dataset.id === focusedId);
            const selector = focus.matches('.wf-task-edit') ? '.wf-task-edit' : '.wf-task-complete';
            (row?.querySelector(selector) || add).focus({ preventScroll: true });
        }
    }

    async function refresh(showHistory = viewingHistory, start = offset, status = '') {
        if (writing || expired || !form.hidden) return;
        const current = ++requestId;
        list.setAttribute('aria-busy', 'true');
        try {
            const data = await request(null, showHistory, start);
            if (current !== requestId) return;
            if (start && start >= data.total) {
                return refresh(showHistory, Math.max(0, Math.ceil(data.total / pageSize) - 1) * pageSize, status);
            }
            viewingHistory = showHistory;
            offset = start;
            render(data);
            announce(status);
        } catch (error) {
            if (expired || current !== requestId) return;
            get('empty').hidden = true;
            snapshot = '';
            announce((status ? status + ' ' : '') + 'Não foi possível carregar a lista.',
                true, () => refresh(showHistory, start));
        } finally {
            if (current === requestId) list.removeAttribute('aria-busy');
        }
    }

    async function reviewConflict() {
        const task = editing;
        const current = ++requestId;
        try {
            const data = await request(null);
            if (current !== requestId || !task || editing !== task || writing) return;
            const latest = data.tasks.find((item) => item.id === task.id);
            if (!latest) {
                announce('A tarefa saiu desta página. Guarde o rascunho e cancele para atualizar a lista.', true);
                return;
            }
            announce('Versão atual — ' + latest.title + (latest.note ? ' · ' + latest.note : '') +
                '. Confira seu rascunho antes de salvar.', true);
            editing = latest;
            submit.disabled = false;
        } catch (error) {
            if (!expired && current === requestId) announce('Não foi possível carregar a versão atual.', true, reviewConflict);
        }
    }

    async function save(action, task, row = null) {
        if (writing || expired || (row && !form.hidden)) return;
        requestId++;
        writing = true;
        announce();
        syncButtons();
        const data = row ? new FormData() : new FormData(form);
        data.set('action', action);
        let result;
        try {
            if (task) {
                data.set('id', task.id);
                data.set('revision', task.revision);
            } else {
                token ||= crypto.randomUUID();
                data.set('token', token);
            }
            result = await request(data);
        } catch (error) {
            writing = false;
            syncButtons();
            if (expired) return;
            const message = error.status ? error.message : 'Não foi possível confirmar a gravação. Tente novamente.';
            if (error.status === 409 && editing) {
                submit.disabled = true;
                announce(message, true, reviewConflict, 'Ver versão atual');
            } else {
                announce(message, true, row ? () => refresh() : null);
            }
            feedback.scrollIntoView({ block: 'nearest' });
            return;
        }
        if (row) {
            row.classList.add('is-completing');
            if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
                await new Promise((resolve) => setTimeout(resolve, 550));
            }
            row.remove();
            get('count').textContent = Math.max(0, total - 1);
            snapshot = '';
        }
        writing = false;
        if (!row) closeEditor();
        syncButtons();
        const message = { create: 'Tarefa criada.', edit: 'Tarefa atualizada.', complete: 'Tarefa concluída.' }[action];
        const xp = result.xpPending ? ' XP pendente.' : (result.xp === 200 ? ' +200 XP para Thiago.' : '');
        const start = action === 'create' ? Math.floor(Number(get('count').textContent) / pageSize) * pageSize : offset;
        await refresh(false, start, message + xp);
    }

    function cancel() {
        if (writing) return;
        closeEditor();
        announce();
        refresh();
    }

    add.addEventListener('click', () => openEditor(null, add));
    active.addEventListener('click', () => refresh(false, 0));
    history.addEventListener('click', () => refresh(true, 0));
    get('prev').addEventListener('click', () => refresh(viewingHistory, offset - pageSize));
    get('next').addEventListener('click', () => refresh(viewingHistory, offset + pageSize));
    retry.addEventListener('click', () => retryAction?.());
    get('cancel').addEventListener('click', cancel);
    title.addEventListener('input', () => title.setCustomValidity(''));
    form.addEventListener('keydown', (event) => {
        if (event.key === 'Escape' && !event.isComposing) {
            event.preventDefault();
            cancel();
        }
    });
    form.addEventListener('submit', (event) => {
        event.preventDefault();
        if (form.hidden || submit.disabled) return;
        if (!title.value.trim()) {
            title.setCustomValidity('Escreva a tarefa.');
            title.reportValidity();
            return;
        }
        save(editing ? 'edit' : 'create', editing);
    });

    function poll() {
        if (document.hidden || expired || writing) return;
        if (form.hidden) refresh();
        else request(null).catch(() => {}); // Revalida a conta sem substituir o rascunho.
    }

    document.addEventListener('visibilitychange', poll);
    window.addEventListener('pageshow', (event) => { if (event.persisted) poll(); });
    setInterval(poll, 45000);
    refresh();
})();
