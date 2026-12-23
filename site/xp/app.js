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
        var inputs = document.querySelectorAll('[data-xp-photo-input]');
        inputs.forEach(function (input) {
            input.addEventListener('change', function () {
                var form = input.closest('form');
                var preview = form ? form.querySelector('[data-xp-photo-preview]') : null;
                var file = input.files && input.files[0] ? input.files[0] : null;

                if (!preview || !file || !file.type.match(/^image\/(jpeg|png|webp)$/)) {
                    if (preview) {
                        preview.hidden = true;
                        preview.innerHTML = '';
                    }
                    return;
                }

                var reader = new FileReader();
                reader.onload = function () {
                    preview.innerHTML = '<img alt="" src="' + String(reader.result).replace(/"/g, '&quot;') + '">';
                    preview.hidden = false;
                };
                reader.readAsDataURL(file);
            });
        });
    }

    function initTrackDrag(track) {
        if (!track || !window.PointerEvent) {
            return;
        }

        var isPointerDown = false;
        var isDragging = false;
        var startX = 0;
        var startScrollLeft = 0;
        var activePointerId = null;
        var lastDragAt = 0;
        var dragThreshold = 6;

        function isInteractiveTarget(target) {
            return !!(target && target.closest && target.closest('a, button, input, select, textarea, label, details, summary'));
        }

        function finishDrag() {
            if (isDragging) {
                lastDragAt = Date.now();
            }

            isPointerDown = false;
            isDragging = false;
            activePointerId = null;
            track.classList.remove('is-drag-ready');
            track.classList.remove('is-dragging');
        }

        track.addEventListener('pointerdown', function (event) {
            if (event.button !== 0 || isInteractiveTarget(event.target)) {
                return;
            }

            isPointerDown = true;
            isDragging = false;
            startX = event.clientX;
            startScrollLeft = track.scrollLeft;
            activePointerId = event.pointerId;
            track.classList.add('is-drag-ready');

            if (track.setPointerCapture) {
                track.setPointerCapture(event.pointerId);
            }
        });

        track.addEventListener('pointermove', function (event) {
            if (!isPointerDown || event.pointerId !== activePointerId) {
                return;
            }

            var deltaX = event.clientX - startX;
            if (!isDragging && Math.abs(deltaX) < dragThreshold) {
                return;
            }

            isDragging = true;
            track.classList.add('is-dragging');
            track.scrollLeft = startScrollLeft - deltaX;
            event.preventDefault();
        });

        track.addEventListener('pointerup', finishDrag);
        track.addEventListener('pointercancel', finishDrag);
        track.addEventListener('lostpointercapture', finishDrag);

        track.addEventListener('click', function (event) {
            if (Date.now() - lastDragAt < 140) {
                event.preventDefault();
                event.stopPropagation();
            }
        }, true);
    }

    function initTrackPaths(track) {
        if (!track || !window.requestAnimationFrame) {
            return;
        }

        var scheduled = false;

        function pathAnchor(level) {
            var art = level.querySelector('.xp-level-art');
            var label = level.querySelector('.xp-level-node strong');
            var artRect = art ? art.getBoundingClientRect() : level.getBoundingClientRect();
            var labelRect = label ? label.getBoundingClientRect() : artRect;
            var isTop = level.matches(':nth-child(odd)');

            return {
                x: artRect.left + (artRect.width / 2),
                y: isTop
                    ? labelRect.bottom + 4
                    : artRect.top + Math.max(6, artRect.height * 0.12)
            };
        }

        function updateTrackPaths() {
            scheduled = false;
            var positions = [];
            var anchors = new Map();
            function anchor(level) {
                if (!anchors.has(level)) anchors.set(level, pathAnchor(level));
                return anchors.get(level);
            }
            Array.prototype.forEach.call(track.querySelectorAll('.xp-path'), function (path) {
                var level = path.closest('[data-xp-level]');
                var previousLevel = level ? level.previousElementSibling : null;

                if (!level || !previousLevel) {
                    return;
                }

                var levelRect = level.getBoundingClientRect();
                var start = anchor(previousLevel);
                var end = anchor(level);
                var deltaX = end.x - start.x;
                var deltaY = end.y - start.y;
                var width = Math.max(1, Math.sqrt((deltaX * deltaX) + (deltaY * deltaY)));
                var angle = Math.atan2(deltaY, deltaX) * (180 / Math.PI);

                positions.push({ path: path, x: start.x - levelRect.left, y: start.y - levelRect.top, width: width, angle: angle });
            });
            positions.forEach(function (position) {
                var path = position.path;
                path.style.setProperty('--xp-path-left', Math.round(position.x) + 'px');
                path.style.setProperty('--xp-path-top', Math.round(position.y) + 'px');
                path.style.setProperty('--xp-path-width', Math.round(position.width) + 'px');
                path.style.setProperty('--xp-path-angle', position.angle.toFixed(2) + 'deg');
                path.classList.add('is-positioned');
            });
        }

        function scheduleTrackPaths() {
            if (scheduled) {
                return;
            }

            scheduled = true;
            window.requestAnimationFrame(updateTrackPaths);
        }

        scheduleTrackPaths();
        if (document.fonts) document.fonts.ready.then(scheduleTrackPaths);
        window.addEventListener('resize', scheduleTrackPaths);

        if (window.ResizeObserver) {
            var observer = new ResizeObserver(scheduleTrackPaths);
            observer.observe(track);
        }

        Array.prototype.forEach.call(track.querySelectorAll('img'), function (image) {
            if (!image.complete) {
                image.addEventListener('load', scheduleTrackPaths, { once: true });
            }
        });
    }

    function initTrackFocus() {
        var track = document.querySelector('[data-xp-track]');
        if (!track) return;
        var summary = document.querySelector('[data-xp-player-summary]');
        var motion = window.matchMedia('(prefers-reduced-motion: reduce)');
        var selected = null;

        initTrackDrag(track);
        initTrackPaths(track);

        function clearFocus() {
            document.querySelectorAll('.xp-level.is-highlighted').forEach(function (node) {
                node.classList.remove('is-highlighted');
            });
            document.querySelectorAll('.xp-game-player[aria-pressed="true"]').forEach(function (button) {
                button.setAttribute('aria-pressed', 'false');
            });
        }

        function focusEmployee(button) {
            var employeeId = button.dataset.xpFocusEmployee;
            var levelNode = track.querySelector('[data-xp-level="' + button.dataset.xpLevelNumber + '"]');
            var entry = document.querySelector('.xp-game-player[data-xp-focus-employee="' + employeeId + '"]');
            clearFocus();
            selected = button;
            if (entry) entry.setAttribute('aria-pressed', 'true');
            if (levelNode) {
                levelNode.classList.add('is-highlighted');
                var left = levelNode.offsetLeft - Math.max(16, (track.clientWidth - levelNode.clientWidth) / 2);
                track.scrollTo({ left: Math.max(0, left), behavior: motion.matches ? 'instant' : 'smooth' });
            }
        }

        function setSummaryText(selector, value) {
            if (!summary) {
                return;
            }

            var node = summary.querySelector(selector);
            if (node) {
                node.textContent = value || '';
            }
        }

        function showPlayerSummary(button) {
            if (!summary || !button) {
                return;
            }

            var progress = button.getAttribute('data-xp-player-progress') || '0';
            var required = button.getAttribute('data-xp-player-required') || '30.000';
            var percentValue = Number(button.getAttribute('data-xp-player-percent-value') || '0');
            var fill = Math.max(0, Math.min(100, percentValue));

            setSummaryText('[data-xp-summary-role]', button.getAttribute('data-xp-player-role') || 'Atendente XP');
            setSummaryText('[data-xp-summary-name]', button.getAttribute('data-xp-player-name') || 'Jogador');
            setSummaryText('[data-xp-summary-level]', button.getAttribute('data-xp-player-level') || 'Nivel 1 -> 2');
            setSummaryText('[data-xp-summary-progress]', progress + '/' + required + ' XP');
            setSummaryText('[data-xp-summary-month]', button.getAttribute('data-xp-player-month') || '0');
            setSummaryText('[data-xp-summary-total]', button.getAttribute('data-xp-player-total') || '0');
            setSummaryText('[data-xp-summary-percent]', button.getAttribute('data-xp-player-percent') || '0%');

            var bar = summary.querySelector('[data-xp-summary-bar]');
            if (bar) {
                bar.style.setProperty('--xp-fill-percent', String(fill) + '%');
            }

            summary.hidden = false;
        }

        document.querySelectorAll('[data-xp-focus-employee]').forEach(function (button) {
            button.addEventListener('click', function () {
                focusEmployee(button);
                showPlayerSummary(button);
            });
        });

        function closeSummary() {
            if (!summary || summary.hidden) return;
            summary.hidden = true;
            clearFocus();
            if (selected) selected.focus({preventScroll:true});
            selected = null;
        }
        if (summary) summary.querySelector('[data-xp-player-summary-close]').addEventListener('click', closeSummary);
        document.addEventListener('keydown', function (event) {
            if (event.key === 'Escape') closeSummary();
        });

        document.querySelectorAll('[data-xp-track-step]').forEach(function (button) {
            button.addEventListener('click', function () {
                if (!track) {
                    return;
                }

                var direction = Number(button.getAttribute('data-xp-track-step') || '1');
                var distance = Math.max(260, track.clientWidth * 0.72);
                track.scrollBy({ left: distance * direction, behavior: motion.matches ? 'instant' : 'smooth' });
            });
        });
    }

    function initTabPosition() {
        if ('scrollRestoration' in window.history) {
            window.history.scrollRestoration = 'manual';
        }

        if (!document.body.classList.contains('is-settings-view') || window.location.hash) {
            return;
        }

        window.scrollTo(0, 0);
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', function () {
            initTabPosition();
            confirmDanger();
            initPhotoPreview();
            initTrackFocus();
        });
    } else {
        initTabPosition();
        confirmDanger();
        initPhotoPreview();
        initTrackFocus();
    }
}());
