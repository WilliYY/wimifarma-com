(function () {
    function confirmDanger() {
        var buttons = document.querySelectorAll('[data-xp-confirm]');
        buttons.forEach(function (button) {
            button.addEventListener('click', function (event) {
                var message = button.getAttribute('data-xp-confirm') || 'Confirmar acao?';
                if (!window.confirm(message)) {
                    event.preventDefault();
                }
            });
        });
    }

    function initPhotoPreview() {
        document.querySelectorAll('[data-xp-photo-input]').forEach(input => {
            const preview = input.form.querySelector('[data-xp-photo-preview]');
            if (!preview) return;
            input.addEventListener('change', () => {
                const file = input.files[0];
                input.setCustomValidity('');
                preview.hidden = true;
                preview.replaceChildren();
                if (!file) return;
                if (!/^image\/(jpeg|png|webp)$/.test(file.type) || file.size > 3 * 1024 * 1024) {
                    input.setCustomValidity('Escolha uma foto JPG, PNG ou WebP de até 3 MB.');
                    input.reportValidity();
                    return;
                }
                const img = new Image();
                const url = URL.createObjectURL(file);
                img.alt = 'Prévia da foto';
                img.onload = img.onerror = event => {
                    URL.revokeObjectURL(url);
                    if (input.files[0] !== file) return;
                    if (event.type === 'error') {
                        input.setCustomValidity('Não foi possível abrir a foto.');
                        input.reportValidity();
                        return;
                    }
                    preview.replaceChildren(img);
                    preview.hidden = false;
                };
                img.src = url;
            });
        });
    }

    function initTrail() {
        let world = document.querySelector('[data-xp-world]');
        if (!world) return;
        const number = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 2 });
        const fmt = n => number.format(Number(n));
        const get = key => world.querySelector('[data-xp-' + key + ']');
        const text = (key, value) => { get(key).textContent = value; };
        const buttons = () => Array.from(world.querySelectorAll('[data-xp-focus-employee]'));
        const levels = () => Array.from(world.querySelectorAll('[data-xp-level]'));
        let selected;
        let lastUpdate = Date.now();
        let pending = false;
        let frame = 0;

        const regions = () => Array.from(world.querySelectorAll('.xp-region'));
        const reduced = matchMedia('(prefers-reduced-motion: reduce)');
        const motionKey = 'wf-xp-motion-paused';
        let paused = false;
        try { paused = localStorage.getItem(motionKey) === '1'; } catch { /* Session only. */ }
        const motion = () => reduced.matches || paused ? 'instant' : 'smooth';
        const scenery = 'IntersectionObserver' in window && new IntersectionObserver(entries => {
            for (const entry of entries) entry.target.classList.toggle('in-view', entry.isIntersecting);
        }, { rootMargin: '-54px 0px 0px' }); // The sticky map bar covers the first 54px.
        function syncMotion() {
            const button = get('motion');
            if (!button) return;
            button.hidden = reduced.matches || !scenery;
            button.title = paused ? 'Retomar animações' : 'Pausar animações';
            button.setAttribute('aria-label', button.title);
            world.classList.toggle('is-paused', paused);
            world.classList.toggle('is-moving', !paused && !reduced.matches && !document.hidden);
        }
        reduced.addEventListener?.('change', syncMotion);
        document.addEventListener('visibilitychange', syncMotion);
        // Read all region sizes before moving any stops. The direction continues across
        // borders even on mobile, where each region contains an odd number of rows.
        function positionMap() {
            const tracks = Array.from(world.querySelectorAll('[data-xp-track]'));
            const cols = Number(getComputedStyle(tracks[0]).getPropertyValue('--columns')) || 10;
            const sizes = tracks.map(track => ({
                width: track.clientWidth, height: track.clientHeight, top: track.offsetTop,
                bottom: track.parentElement.clientHeight - track.offsetTop - track.clientHeight,
            }));
            const current = Number(selected.dataset.level);
            let rowOffset = 0;
            tracks.forEach((track, index) => {
                const { width, height, top, bottom } = sizes[index];
                const nodes = track.querySelectorAll('[data-xp-level]');
                const rows = Math.ceil(nodes.length / cols);
                const step = height / rows;
                const points = [];
                nodes.forEach((node, i) => {
                    const row = Math.floor(i / cols);
                    const col = (rowOffset + row) % 2 ? cols - 1 - i % cols : i % cols;
                    const shift = cols === 10 ? (col % 2 ? 1 : -1) * Math.max(0, step - 125) * .25 : 0;
                    node.style.gridArea = (row + 1) + ' / ' + (col + 1);
                    node.style.transform = 'translateY(' + shift + 'px)';
                    const x = (col + .5) * width / cols;
                    if (i === 0 && index) points.push(x + ',' + (-top - 1));
                    points.push(x + ',' + ((row + .5) * step + shift - 10));
                    if (i === nodes.length - 1 && index < tracks.length - 1) points.push(x + ',' + (height + bottom + 1));
                });
                rowOffset += rows;
                const routes = track.querySelectorAll('polyline');
                const reached = Math.max(0, current - Number(nodes[0].dataset.xpLevel) + 1);
                const all = points.join(' ');
                routes[0].setAttribute('points', all);
                routes[1].setAttribute('points', all);
                routes[2].setAttribute('points', points.slice(0, reached + (index ? 1 : 0)).join(' '));
            });
            updateNavigation();
        }

        let navigationFrame = 0;
        function updateNavigation() {
            navigationFrame = 0;
            const active = regions().filter(section => section.getBoundingClientRect().top <= innerHeight * .42).pop();
            world.querySelectorAll('[data-xp-jump]').forEach((link, i) => {
                const current = active ? link.hash === '#' + active.id : i === 0;
                if (current) link.setAttribute('aria-current', 'location');
                else link.removeAttribute('aria-current');
            });
        }
        function queueNavigation() {
            if (!navigationFrame) navigationFrame = requestAnimationFrame(updateNavigation);
        }
        document.addEventListener('scroll', queueNavigation, { passive: true, capture: true });
        const observer = new ResizeObserver(() => {
            cancelAnimationFrame(frame);
            frame = requestAnimationFrame(positionMap);
        });

        function locate(player) {
            const target = levels().find(node => node.dataset.xpLevel === player.dataset.level);
            if (!target) return false;
            select(player);
            if (location.hash) history.replaceState(history.state, '', location.pathname + location.search);
            target.focus({ preventScroll: true });
            if (Number(player.dataset.level) <= 10 && innerWidth > 980) {
                document.body.scrollIntoView({ behavior: motion(), block: 'start' });
            } else {
                target.scrollIntoView({ behavior: motion(), block: 'center' });
            }
            return true;
        }

        function select(player) {
            selected = player;
            const p = player.dataset;
            const id = p.xpFocusEmployee;
            const max = p.max === 'true';
            const current = Number(p.level);
            world.dataset.selected = id;
            buttons().forEach(other => other.setAttribute('aria-current', String(other === player)));
            const enlarge = get('enlarge');
            enlarge.replaceChildren(player.querySelector('.xp-portrait').cloneNode(true));
            enlarge.disabled = !p.photo;
            enlarge.setAttribute('aria-label', 'Ampliar foto de ' + p.name);
            text('name', p.name);
            text('rank', '#' + p.rank + ' no ranking' + (id === world.dataset.viewer ? ' · Você' : ''));
            text('current', 'Nível ' + p.level);
            text('percent', fmt(p.percent) + '%');
            text('remaining', max ? 'Nível máximo alcançado' : 'Faltam ' + fmt(p.left) + ' XP para o nível ' + (current + 1));
            text('earned', max ? '' : fmt(p.earned) + ' / ' + fmt(p.required) + ' XP');
            text('month', fmt(p.month));
            text('total', fmt(p.total));
            const bar = world.querySelector('[role=progressbar]');
            bar.style.setProperty('--fill', p.percent + '%');
            bar.setAttribute('aria-valuenow', p.percent);
            for (const node of levels()) {
                const level = Number(node.dataset.xpLevel);
                if (level <= current) node.dataset.state = level === current ? 'current' : 'passed';
                else delete node.dataset.state;
                const visitors = node.querySelector('.xp-visitors');
                if (visitors) {
                    const people = buttons().filter(b => Number(b.dataset.level) === level);
                    people.sort((a, b) => Number(b === selected) - Number(a === selected));
                    const rest = visitors.querySelector('b');
                    visitors.replaceChildren(...people.slice(0, 2).map(b => b.querySelector('.xp-portrait').cloneNode(true)));
                    if (rest) visitors.append(rest);
                }
            }
            for (const link of world.querySelectorAll('.xp-next a')) {
                const url = new URL(link.href);
                url.searchParams.set('player', id);
                link.href = url.href;
            }
            positionMap();
        }

        function openDetail(title) {
            world.querySelector('#xp-dialog-title').textContent = title;
            const detail = get('detail');
            detail.replaceChildren();
            world.querySelector('dialog').showModal();
            return detail;
        }
        function showLevel(node) {
            const n = node.dataset.xpLevel;
            const needed = Number(node.dataset.threshold) - Number(selected.dataset.total);
            const mark = node.dataset.landmark;
            const detail = openDetail('Nível ' + n + (mark ? ' · ' + mark : ''));
            const region = node.closest('.xp-region');
            const scene = document.createElement('div');
            scene.className = 'xp-postcard ' + Array.from(region.classList).find(c => c.startsWith('xp-region-'));
            const island = node.querySelector('.xp-island').cloneNode(true);
            island.querySelector('.xp-visitors')?.remove();
            const caption = document.createElement('span');
            caption.textContent = region.querySelector('h2 span').textContent;
            scene.append(island, caption);
            detail.append(scene);
            const amount = document.createElement('strong');
            amount.textContent = fmt(node.dataset.threshold) + ' XP acumulados';
            const description = document.createElement('p');
            description.textContent = selected.dataset.name + ' · ' + (needed > 0 ? 'Faltam ' + fmt(needed) + ' XP'
                : node.dataset.state === 'current' ? 'Nível atual' : 'Nível conquistado');
            detail.append(amount, description);
            buttons().filter(b => b.dataset.level === n).forEach(player => {
                const pick = document.createElement('button');
                pick.type = 'button';
                pick.textContent = player.dataset.name + ' · ' + fmt(player.dataset.total) + ' XP';
                pick.onclick = () => { world.querySelector('dialog').close(); select(player); };
                detail.append(pick);
            });
        }
        function fullscreenLabel() {
            const button = get('fullscreen');
            button.hidden = !document.fullscreenEnabled;
            const label = document.fullscreenElement ? 'Sair da tela cheia' : 'Tela cheia';
            button.querySelector('span').textContent = button.title = label;
            button.setAttribute('aria-label', label);
        }
        document.addEventListener('fullscreenchange', fullscreenLabel);

        function bind() {
            const players = buttons();
            const current = players.find(b => b.dataset.xpFocusEmployee === world.dataset.selected) || players[0];
            select(current);
            world.querySelectorAll('[data-xp-track]').forEach(track => observer.observe(track));
            if (scenery) world.querySelectorAll('.xp-region, .xp-level').forEach(el => scenery.observe(el));
            const toggle = get('motion');
            if (toggle) toggle.onclick = () => {
                paused = !paused;
                syncMotion();
                try { localStorage.setItem(motionKey, paused ? '1' : '0'); } catch { /* Session only. */ }
            };
            syncMotion();
            get('return').onclick = event => {
                if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
                const own = players.find(b => b.dataset.xpFocusEmployee === world.dataset.viewer);
                if (own && locate(own)) event.preventDefault();
            };
            fullscreenLabel();
            get('fullscreen').onclick = async () => {
                try {
                    if (document.fullscreenElement) await document.exitFullscreen();
                    else await document.documentElement.requestFullscreen();
                } catch { get('fullscreen').hidden = true; }
            };
            get('enlarge').onclick = () => {
                const detail = openDetail(selected.dataset.name);
                const photo = new Image();
                photo.alt = selected.dataset.name;
                photo.onerror = () => { detail.textContent = 'Foto indisponível no momento.'; };
                photo.src = selected.dataset.photo + '?size=full';
                detail.append(photo);
            };
            const dialog = world.querySelector('dialog');
            dialog.onclose = () => { if (!dialog.open) dialog.querySelector('[data-xp-detail]').replaceChildren(); };
            dialog.onclick = event => { if (event.target === dialog) dialog.close(); };
            levels().forEach(node => { node.onclick = () => showLevel(node); });
            players.forEach(player => {
                player.onclick = event => {
                    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
                    if (locate(player)) event.preventDefault();
                };
            });
        }

        // Changed data only. Never replace a dialog, a focused control or the settings forms.
        async function refresh() {
            if (pending || document.hidden || world.querySelector('dialog').open || Date.now() - lastUpdate < 5000) return;
            pending = true;
            lastUpdate = Date.now();
            const url = new URL(location.href);
            url.searchParams.set('player', world.dataset.selected);
            try {
                const response = await fetch(url, { cache: 'no-store', headers: { 'X-XP-Refresh': world.dataset.version } });
                if (response.redirected || [401, 403].includes(response.status)) { location.reload(); return; }
                if (response.status === 204 || !response.ok) return;
                const page = new DOMParser().parseFromString(await response.text(), 'text/html');
                const next = page.querySelector('[data-xp-world]');
                if (!next || next.dataset.viewer !== world.dataset.viewer) { location.reload(); return; }
                if (world.querySelector('dialog').open || url.searchParams.get('player') !== world.dataset.selected) return;
                const before = selected.dataset;
                const active = document.activeElement;
                const focus = active.dataset.xpLevel || active.dataset.xpFocusEmployee;
                const key = active.dataset.xpLevel ? 'level' : 'focus-employee';
                observer.disconnect();
                if (scenery) scenery.disconnect();
                world.replaceWith(next);
                world = next;
                bind();
                if (active.hasAttribute('data-xp-motion')) get('motion')?.focus({ preventScroll: true });
                if (focus && /^\d+$/.test(focus)) world.querySelector('[data-xp-' + key + '="' + focus + '"]')?.focus({ preventScroll: true });
                if (before.xpFocusEmployee === selected.dataset.xpFocusEmployee && Number(selected.dataset.level) > Number(before.level)) {
                    const notice = world.querySelector('.xp-announcement');
                    notice.textContent = '★ ' + selected.dataset.name + ' alcançou o nível ' + selected.dataset.level + '!';
                    notice.classList.add('is-up');
                    setTimeout(() => notice.classList.remove('is-up'), 3500);
                }
            } catch { /* Keep the last confirmed state through temporary network loss. */ }
            finally { pending = false; }
        }
        bind();
        // Links from the former paginated trail still land on the requested stop.
        const start = Number(new URLSearchParams(location.search).get('start'));
        if (!location.hash && start > 1 && start <= 100 && Number.isInteger(start)) {
            world.querySelector('[data-xp-level="' + start + '"]')?.scrollIntoView({ block: 'center' });
        }
        setInterval(refresh, 60000);
        window.addEventListener('focus', refresh);
        document.addEventListener('visibilitychange', refresh);
    }

    document.addEventListener('error', event => {
        const image = event.target;
        if (image instanceof HTMLImageElement && image.closest('.xp-portrait,.xp-avatar-frame,.xp-admin-avatar')) image.hidden = true;
    }, true);
    document.querySelectorAll('.xp-portrait img').forEach(img => {
        if (img.complete && !img.naturalWidth) img.hidden = true;
    });

    function initTabPosition() {
        if ('scrollRestoration' in window.history) {
            window.history.scrollRestoration = 'manual';
        }

        if (!document.body.classList.contains('is-settings-view') || window.location.hash) {
            return;
        }

        window.scrollTo(0, 0);
    }

    initTabPosition();
    confirmDanger();
    initPhotoPreview();
    initTrail();
}());
