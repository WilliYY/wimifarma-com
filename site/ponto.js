'use strict';

const person = document.querySelector('.ponto-person select');
if (person) {
    person.addEventListener('change', () => person.form.requestSubmit());
    person.disabled = false;
}

const dialog = document.getElementById('ponto-day');
const review = document.getElementById('ponto-review');
if (review) {
    review.querySelector('[data-cancel]').addEventListener('click', () => review.close());
    review.showModal();
}

function renderMark(mark) {
    const row = dialog.querySelector('#ponto-mark').content.cloneNode(true);
    row.querySelector('[data-type]').textContent = mark.type;
    row.querySelector('[data-time]').textContent = mark.at.slice(11, 19);
    row.querySelector('[data-adjusted]').hidden = !mark.adjusted;
    const edit = row.querySelector('[data-edit]');
    if (edit) {
        const form = row.querySelector('form');
        form.elements.ponto_batida.value = mark.id;
        form.elements.ponto_expected_at.value = mark.at;
        form.elements.ponto_novo_horario.value = mark.at.slice(0, 19);
        edit.addEventListener('click', () => {
            form.hidden = !form.hidden;
            edit.setAttribute('aria-expanded', String(!form.hidden));
            if (!form.hidden) form.elements.ponto_novo_horario.focus();
        });
    }
    return row;
}

function openDay(day) {
    dialog.querySelector('#ponto-day-label').textContent = day.label;
    dialog.querySelector('[data-total]').textContent = day.total;
    const count = day.marks.length;
    const summary = count === 1 ? '1 batida' : count + ' batidas';
    dialog.querySelector('[data-count]').textContent = day.off ? 'Folga · ' + summary : summary;
    dialog.querySelector('[data-marks]').replaceChildren(...day.marks.map(renderMark));
    const add = dialog.querySelector('.ponto-add');
    if (add) {
        add.reset();
        add.hidden = day.off || day.date > document.body.dataset.today;
        add.elements.ponto_dia.value = day.date;
        add.elements.ponto_entrada.setCustomValidity('');
        const off = dialog.querySelector('.ponto-off-form');
        off.hidden = !day.off && (count > 0 || day.worked);
        off.elements.ponto_dia.value = day.date;
        off.elements.ponto_folga.value = day.off ? '0' : '1';
        off.elements.ponto_folga.textContent = day.off ? 'Remover folga' : 'Marcar folga';
    }
    dialog.showModal();
}

if (dialog) {
    document.querySelector('.ponto-calendar').addEventListener('click', (event) => {
        const day = event.target.closest('[data-day]');
        if (day) openDay(JSON.parse(day.dataset.day));
    });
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
