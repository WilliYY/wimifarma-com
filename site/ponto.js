'use strict';

const person = document.querySelector('.ponto-person select');
if (person) {
    person.addEventListener('change', () => person.form.requestSubmit());
    person.disabled = false;
}

const dialog = document.getElementById('ponto-day');
const review = document.getElementById('ponto-review');
const requests = document.getElementById('ponto-requests');

// Mantém o botão usado no POST, inclusive quando a ação depende dele.
for (const panel of [requests, review]) {
    if (!panel) continue;
    panel.addEventListener('submit', (event) => {
        const question = event.submitter?.dataset.confirm;
        if (panel.hasAttribute('aria-busy') || (question && !window.confirm(question))) {
            event.preventDefault();
            return;
        }
        panel.setAttribute('aria-busy', 'true');
    });
    window.addEventListener('pageshow', () => panel.removeAttribute('aria-busy'));
}

// O calendário trabalha com dias civis da farmácia, inclusive em aparelhos de outro fuso.
function setupDatePicker(form) {
    const input = form.elements.ponto_dia;
    const picker = document.getElementById('ponto-date');
    const trigger = form.querySelector('[data-select-date]');
    if (!picker?.showModal) return () => {};
    const grid = picker.querySelector('[data-date-grid]');
    const caption = picker.querySelector('[data-date-month]');
    const today = input.max;
    const asDate = iso => new Date(iso + 'T12:00:00Z');
    const isoDay = date => date.toISOString().slice(0, 10);
    const shift = (iso, days) => {
        const date = asDate(iso);
        date.setUTCDate(date.getUTCDate() + days);
        return isoDay(date);
    };
    const yesterday = shift(today, -1);
    const format = opts => new Intl.DateTimeFormat('pt-BR', {...opts, timeZone: 'UTC'});
    const month = format({month: 'long', year: 'numeric'});
    const fullDate = format({dateStyle: 'full'});
    const shortDate = format({dateStyle: 'short'});
    const refresh = () => {
        const prefix = input.value === today ? 'Hoje' : input.value === yesterday ? 'Ontem'
            : format({weekday: 'short'}).format(asDate(input.value));
        trigger.querySelector('span').textContent = prefix + ' · ' + shortDate.format(asDate(input.value));
    };
    input.hidden = true;
    trigger.hidden = false;
    form.querySelector('#ponto-data-label').htmlFor = trigger.id;
    let cursor;
    function render(day, focus = true) {
        cursor = day > today ? today : day;
        const first = asDate(cursor.slice(0, 7) + '-01');
        caption.textContent = month.format(first);
        picker.querySelector('[data-month-step="1"]').disabled = cursor.slice(0, 7) === today.slice(0, 7);
        const start = (first.getUTCDay() + 6) % 7;
        const fragment = document.createDocumentFragment();
        const date = new Date(first);
        for (; date.getUTCMonth() === first.getUTCMonth(); date.setUTCDate(date.getUTCDate() + 1)) {
            const n = date.getUTCDate();
            const iso = isoDay(date);
            const button = document.createElement('button');
            button.type = 'button';
            button.dataset.pick = iso;
            button.disabled = iso > today;
            button.tabIndex = iso === cursor ? 0 : -1;
            button.setAttribute('aria-label', fullDate.format(date));
            button.setAttribute('aria-pressed', String(iso === input.value));
            if (iso === today) button.setAttribute('aria-current', 'date');
            if (n === 1) button.style.gridColumnStart = String(start + 1);
            if ([0, 6].includes(date.getUTCDay())) button.className = 'is-weekend';
            button.textContent = n;
            fragment.append(button);
        }
        grid.replaceChildren(fragment);
        if (focus) grid.querySelector('[tabindex="0"]').focus();
    }
    function stepMonth(step, focus) {
        const date = asDate(cursor);
        const number = date.getUTCDate();
        date.setUTCMonth(date.getUTCMonth() + step + 1, 0);
        date.setUTCDate(Math.min(number, date.getUTCDate()));
        if (date.getUTCFullYear() >= 1000) render(isoDay(date), focus);
    }
    function choose(iso) {
        input.value = iso;
        refresh();
        picker.close();
        input.dispatchEvent(new Event('change', {bubbles: true}));
    }
    trigger.addEventListener('click', () => {
        picker.showModal();
        render(input.value);
    });
    picker.querySelector('[data-close]').addEventListener('click', () => picker.close());
    picker.querySelector('[data-today]').addEventListener('click', () => choose(today));
    picker.querySelector('[data-yesterday]').addEventListener('click', () => choose(yesterday));
    for (const button of picker.querySelectorAll('[data-month-step]')) {
        button.addEventListener('click', () => stepMonth(Number(button.dataset.monthStep), false));
    }
    grid.addEventListener('click', event => {
        if (event.target.dataset.pick) choose(event.target.dataset.pick);
    });
    grid.addEventListener('keydown', event => {
        const offsets = {ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7};
        if (event.key in offsets) render(shift(cursor, offsets[event.key]));
        else if (event.key === 'PageUp' || event.key === 'PageDown') stepMonth(event.key === 'PageUp' ? -1 : 1, true);
        else return;
        event.preventDefault();
    });
    return refresh;
}

const months = document.getElementById('ponto-months');
if (months) {
    const yearLabel = months.querySelector('[data-year]');
    const current = new URL(months.querySelector('[aria-current]').href).searchParams.get('mes');
    const setYear = year => {
        yearLabel.textContent = year;
        for (const button of months.querySelectorAll('[data-year-step]')) {
            const target = year + Number(button.dataset.yearStep);
            button.disabled = target < 1000 || target > 9999;
        }
        for (const link of months.querySelectorAll('a')) {
            const url = new URL(link.href);
            const value = year + url.searchParams.get('mes').slice(4);
            url.searchParams.set('mes', value);
            link.href = url.href;
            if (current === value) link.setAttribute('aria-current', 'true');
            else link.removeAttribute('aria-current');
        }
    };
    months.addEventListener('beforetoggle', () => setYear(Number(current.slice(0, 4))));
    for (const button of months.querySelectorAll('[data-year-step]')) {
        button.addEventListener('click', () => setYear(Number(yearLabel.textContent) + Number(button.dataset.yearStep)));
    }
}

function setupSuggestion(form) {
    const fields = form.elements;
    const hint = form.querySelector('#ponto-suggestion');
    const submit = form.querySelector('[type=submit]');
    const refreshDate = setupDatePicker(form);
    const empty = hint.textContent;
    const kinds = {entrada: 'entrada', saida: 'saída'};
    const problems = {
        future: 'Esse horário ainda não chegou. Confira a data e a hora.',
        duplicate: 'Já existe uma batida ou solicitação nesse minuto.',
        off: 'Há uma folga ou feriado nesse período. Confira a data.'
    };
    let manual = false;
    let version = 0;
    let timer, pending, result;
    function stop() {
        version++;
        clearTimeout(timer);
        pending?.abort();
    }
    function explain() {
        const {kind, reason, previous, next} = result;
        const mismatch = manual && kind && fields.ponto_tipo.value !== kind;
        hint.classList.toggle('is-warning', Boolean(problems[reason] || mismatch || ['pending', 'review'].includes(reason)));
        submit.disabled = Boolean(problems[reason]);
        if (problems[reason]) hint.textContent = problems[reason];
        else if (!kinds[kind]) hint.textContent = 'Sugestão indisponível. Selecione entrada ou saída.';
        else if (reason === 'pending') hint.textContent = 'Há outro pedido nesse intervalo. Confira o tipo da batida.';
        else if (mismatch) hint.textContent = 'A sequência indica ' + kinds[kind] + '. Confira sua escolha.';
        else {
            if (!manual) fields.ponto_tipo.value = kind;
            const before = previous ? ' após ' + (kind === 'saida' ? 'a entrada' : 'a saída') + ' de '
                + previous.slice(8,10) + '/' + previous.slice(5,7) + ' às ' + previous.slice(11,16) : '';
            hint.textContent = reason === 'review' && next
                ? 'Sugestão de ' + kinds[kind] + '. A batida de ' + next.slice(8,10) + '/' + next.slice(5,7) + ' às ' + next.slice(11,16) + ' será revisada.'
                : 'Sugestão de ' + kinds[kind] + before + '.';
        }
    }
    function update() {
        stop();
        refreshDate();
        result = null;
        if (!manual) for (const radio of fields.ponto_tipo) radio.checked = false;
        submit.disabled = false;
        hint.classList.remove('is-warning');
        if (!fields.ponto_dia.value || !fields.ponto_hora.value || !fields.ponto_hora.validity.valid) {
            hint.textContent = empty;
            return;
        }
        const requestVersion = version;
        const body = new URLSearchParams({ponto_dia: fields.ponto_dia.value, ponto_hora: fields.ponto_hora.value});
        if (!fields.ponto_pedido.disabled) body.set('ponto_pedido', fields.ponto_pedido.value);
        hint.textContent = 'Conferindo as batidas…';
        timer = setTimeout(async () => {
            const controller = new AbortController();
            pending = controller;
            const timeout = setTimeout(() => controller.abort(), 4500);
            let data;
            try {
                const response = await fetch('/?ponto_sugestao=1', {
                    method: 'POST', body, redirect: 'error', signal: controller.signal,
                    headers: {'X-WF-Home-Session': fields.wf_home_csrf.value}
                });
                if (response.ok) data = await response.json();
            } catch {
                // A seleção manual continua disponível sem a consulta. O POST valida tudo de novo.
            } finally {
                clearTimeout(timeout);
            }
            if (version !== requestVersion) return;
            result = data || {reason: 'unavailable'};
            explain();
        }, 200);
    }
    fields.ponto_hora.addEventListener('input', update);
    fields.ponto_dia.addEventListener('change', update);
    for (const radio of fields.ponto_tipo) {
        radio.addEventListener('click', () => {
            manual = true;
            if (result) explain();
        });
    }
    requests.addEventListener('close', stop);
    return editing => {
        manual = editing;
        update();
    };
}

if (requests) {
    const form = requests.querySelector('[data-request-form]');
    const resetSuggestion = form && setupSuggestion(form);
    const cancel = form?.querySelector('[data-cancel-edit]');
    const title = requests.querySelector('#ponto-requests-title');
    const defaultTitle = title.textContent;
    let selectedDate;
    function setRequest(editor) {
        const editing = Boolean(editor);
        form.reset();
        const fields = form.elements;
        for (const field of ['ponto_pedido', 'ponto_revisao']) {
            fields[field].disabled = !editing;
            fields[field].value = editing ? editor.form.elements[field].value : '';
        }
        fields.ponto_dia.value = editing ? editor.dataset.date : selectedDate;
        if (editing) {
            fields.ponto_hora.value = editor.dataset.time;
            fields.ponto_tipo.value = editor.dataset.kind;
        }
        title.textContent = editing ? 'Editar solicitação' : defaultTitle;
        cancel.hidden = !editing;
        form.querySelector('[type="submit"]').textContent = editing ? 'Salvar alterações' : 'Enviar solicitação';
        resetSuggestion(editing);
        requests.scrollTop = 0;
        fields.ponto_hora.focus({preventScroll: true});
    }
    for (const button of document.querySelectorAll('[data-open-requests]')) {
        button.addEventListener('click', () => {
            requests.showModal();
            requests.scrollTop = 0;
            if (form) {
                selectedDate = button.dataset.requestDay || form.elements.ponto_dia.defaultValue;
                setRequest();
            }
        });
    }
    for (const edit of requests.querySelectorAll('[data-edit-request]')) {
        edit.addEventListener('click', () => setRequest(edit));
    }
    cancel?.addEventListener('click', () => setRequest());
    requests.querySelector('[data-close]').addEventListener('click', () => requests.close());
}

if (review) {
    review.querySelector('[data-cancel]').addEventListener('click', () => review.close());
    review.showModal();
}

function renderMark(mark) {
    const row = dialog.querySelector('#ponto-mark').content.cloneNode(true);
    const type = row.querySelector('[data-type]');
    type.textContent = mark.type;
    type.className = mark.type === 'Entrada' ? 'clock-in' : 'clock-out';
    const time = mark.at.slice(11, 19);
    row.querySelector('[data-time]').textContent = time;
    row.querySelector('[data-period]').textContent = mark.duration;
    row.querySelector('[data-origin]').textContent = mark.origin;
    row.querySelector('[data-adjusted]').hidden = !mark.adjusted;
    const edit = row.querySelector('[data-edit]');
    if (edit) {
        const form = row.querySelector('[data-edit-form]');
        const remove = row.querySelector('.ponto-remove');
        remove.elements.ponto_batida.value = mark.id;
        remove.elements.ponto_expected_at.value = mark.at;
        const description = mark.type.toLowerCase() + ' das ' + time;
        const removeButton = remove.querySelector('button');
        removeButton.title = 'Retirar ' + description + ' · Conferir antes de confirmar';
        removeButton.setAttribute('aria-label', 'Retirar ' + description);
        edit.setAttribute('aria-label', 'Editar ' + description);
        form.elements.ponto_batida.value = mark.id;
        form.elements.ponto_expected_at.value = mark.at;
        form.elements.ponto_expected_revision.value = mark.editRevision;
        form.elements.ponto_novo_horario.value = mark.at.slice(0, 19);
        edit.addEventListener('click', () => {
            form.hidden = !form.hidden;
            edit.setAttribute('aria-expanded', String(!form.hidden));
            edit.querySelector('span').textContent = form.hidden ? 'Editar' : 'Cancelar';
            edit.setAttribute('aria-label', (form.hidden ? 'Editar ' : 'Cancelar edição da ') + description);
            if (!form.hidden) {
                form.elements.ponto_novo_horario.focus();
                form.scrollIntoView({ block: 'nearest' });
            } else {
                form.elements.ponto_novo_horario.value = mark.at.slice(0, 19);
                form.closest('.ponto-record').querySelector('.wf-ponto-feedback')?.remove();
            }
        });
    }
    return row;
}

function openDay(day, editNote = false) {
    dialog.querySelector('.wf-ponto-feedback')?.remove();
    dialog.querySelector('#ponto-day-label').textContent = day.label;
    dialog.querySelector('[data-total]').textContent = day.total;
    const count = day.marks.length;
    const summary = count === 1 ? '1 batida' : count + ' batidas';
    const hasWork = day.worked;
    const offSummary = day.holiday
        ? (hasWork ? 'Feriado · horas das batidas' : 'Feriado remunerado')
        : 'Folga';
    dialog.querySelector('[data-count]').textContent = day.off ? offSummary + ' · ' + summary : summary;
    dialog.querySelector('[data-marks]').replaceChildren(...day.marks.map(renderMark));
    const request = dialog.querySelector('[data-open-requests]');
    if (request) {
        request.hidden = day.off || day.date > document.body.dataset.today;
        request.dataset.requestDay = day.date;
    }
    const note = dialog.querySelector('[data-note]');
    note.textContent = day.note;
    note.hidden = !day.note;
    const notes = dialog.querySelector('.ponto-notes');
    if (notes) {
        const form = notes.querySelector('form');
        notes.open = editNote;
        notes.querySelector('summary').textContent = day.note ? 'Editar observação' : 'Adicionar observação';
        form.elements.ponto_dia.value = day.date;
        form.elements.ponto_revisao.value = day.revision;
        form.elements.observacao.value = day.note;
    }
    const add = dialog.querySelector('.ponto-add');
    if (add) {
        add.reset();
        add.hidden = day.off || day.date > document.body.dataset.today;
        add.elements.ponto_dia.value = day.date;
        add.elements.ponto_entrada.setCustomValidity('');
        const off = dialog.querySelector('.ponto-off-form');
        off.hidden = !day.off && hasWork;
        off.elements.ponto_dia.value = day.date;
        const regular = off.querySelector('[data-off]');
        const holiday = off.querySelector('[data-holiday]');
        const isRegular = day.off && !day.holiday;
        regular.hidden = hasWork && !isRegular;
        regular.value = isRegular ? '0' : '1';
        regular.querySelector('span').textContent = isRegular ? 'Remover folga' : 'Marcar folga · 0h';
        holiday.hidden = hasWork && !day.holiday;
        holiday.value = day.holiday ? '0' : 'feriado';
        holiday.querySelector('span').textContent = day.holiday ? 'Remover feriado' : 'Feriado remunerado · 8h';
    }
    dialog.showModal();
    dialog.scrollTop = 0;
    if (notes && editNote) notes.querySelector('textarea').focus();
}

function restoreRejectedChange(add, retry) {
    const data = JSON.parse(retry.dataset.retry);
    const date = data.day || data.at.slice(0, 10);
    const cell = Array.from(document.querySelectorAll('[data-day]'))
        .find(button => button.querySelector('time').dateTime === date);
    if (!cell) return;
    const day = JSON.parse(cell.dataset.day);
    const index = day.marks.findIndex(mark => mark.id === data.id && mark.at === data.at
        && mark.editRevision === data.revision);
    // Never reuse an old edit if the team member's record has changed.
    if (data.id ? index < 0 : day.off || date > document.body.dataset.today) return;
    cell.focus({preventScroll: true});
    openDay(day);
    const error = retry.querySelector('.wf-ponto-feedback');
    if (data.id) {
        const row = dialog.querySelectorAll('.ponto-record')[index];
        const field = row.querySelector('[name=ponto_novo_horario]');
        row.querySelector('[data-edit]').click();
        field.value = data.value;
        row.querySelector('[data-edit-form]').before(error);
    } else {
        add.elements.ponto_entrada.value = data.entry;
        add.elements.ponto_saida.value = data.exit;
        add.before(error);
    }
    error.scrollIntoView({block: 'nearest'});
}

if (dialog) {
    const calendar = document.querySelector('.ponto-calendar');
    if (location.hash === '#hoje') {
        const today = calendar.querySelector('[aria-current="date"]');
        if (today) {
            today.focus({preventScroll: true});
            openDay(JSON.parse(today.dataset.day));
        }
    }
    calendar.addEventListener('click', (event) => {
        const day = event.target.closest('[data-day]');
        if (day) openDay(JSON.parse(day.dataset.day));
    });
    const notes = dialog.querySelector('.ponto-notes');
    if (notes) {
        calendar.addEventListener('contextmenu', (event) => {
            const button = event.target.closest('[data-day]');
            if (!button || event.shiftKey) return;
            event.preventDefault();
            button.focus({preventScroll: true});
            openDay(JSON.parse(button.dataset.day), true);
        });
        notes.querySelector('[data-clear-note]').addEventListener('click', () => {
            const input = notes.querySelector('textarea');
            input.value = '';
            input.focus();
        });
        notes.addEventListener('toggle', () => {
            if (notes.open) notes.scrollIntoView({block: 'nearest'});
        });
    }
    dialog.querySelector('[data-close]').addEventListener('click', () => dialog.close());
    dialog.addEventListener('click', (event) => {
        if (event.target !== dialog) return;
        const box = dialog.getBoundingClientRect();
        if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) {
            dialog.close();
        }
    });

    const add = dialog.querySelector('.ponto-add');
    if (add) {
        const retry = document.querySelector('[data-retry]');
        if (retry) restoreRejectedChange(add, retry);
        const start = add.elements.ponto_entrada;
        const end = add.elements.ponto_saida;
        add.addEventListener('input', () => start.setCustomValidity(''));
        add.addEventListener('submit', (event) => {
            if (start.value || end.value) {
                if (!start.value || !end.value || start.value < end.value) return;
                start.setCustomValidity('A entrada deve ser anterior à saída.');
            } else {
                start.setCustomValidity('Informe a entrada, a saída ou ambas.');
            }
            event.preventDefault();
            start.reportValidity();
        });
    }
}
