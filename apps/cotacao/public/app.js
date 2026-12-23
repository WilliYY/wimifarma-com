(() => {
  const config = window.COTACAO_CONFIG || {};
  const basePath = config.basePath || '/cotacao';
  const csrf = document.querySelector('meta[name="csrf-token"]')?.content || '';

  const table = document.getElementById('sheetTable');
  const sheetWrap = document.getElementById('sheetWrap');
  const searchInput = document.getElementById('searchInput');
  const cellAddress = document.getElementById('cellAddress');
  const cellPreview = document.getElementById('cellPreview');
  const rowCountBadge = document.getElementById('rowCountBadge');
  const historyButton = document.getElementById('historyButton');
  const presenceCount = document.getElementById('presenceCount');
  const presenceList = document.getElementById('presenceList');
  const saveStatus = document.getElementById('saveStatus');
  const contextMenu = document.getElementById('contextMenu');
  const filterMenu = document.getElementById('filterMenu');
  const exportCsvButton = document.getElementById('exportCsvButton');
  const undoButton = document.getElementById('undoButton');
  const redoButton = document.getElementById('redoButton');
  const eraserButton = document.getElementById('eraserButton');
  const rulesButton = document.getElementById('rulesButton');
  const paletteToggleButton = document.getElementById('paletteToggleButton');
  const paintPalette = document.getElementById('paintPalette');
  const addRowsFooterButton = document.getElementById('addRowsFooterButton');
  const rulesDialog = document.getElementById('rulesDialog');
  const historyDialog = document.getElementById('historyDialog');
  const historyHint = document.getElementById('historyHint');
  const historyList = document.getElementById('historyList');
  const ruleColumn = document.getElementById('ruleColumn');
  const ruleOperator = document.getElementById('ruleOperator');
  const ruleValue = document.getElementById('ruleValue');
  const ruleBg = document.getElementById('ruleBg');
  const ruleTimestamp = document.getElementById('ruleTimestamp');
  const addRuleButton = document.getElementById('addRuleButton');
  const rulesList = document.getElementById('rulesList');
  const diagnosticsButton = document.getElementById('diagnosticsButton');
  const diagnosticsDialog = document.getElementById('diagnosticsDialog');
  const diagnosticsOutput = document.getElementById('diagnosticsOutput');
  const refreshDiagnosticsButton = document.getElementById('refreshDiagnosticsButton');
  const googleExportButton = document.getElementById('googleExportButton');
  const googleImportButton = document.getElementById('googleImportButton');
  const createBackupButton = document.getElementById('createBackupButton');
  const backupSelect = document.getElementById('backupSelect');
  const restoreBackupButton = document.getElementById('restoreBackupButton');
  const rowHeights = new Map();
  let resizeGuide = null;
  let resizeBadge = null;

  const FIXED_KEYS = ['ean', 'produto', 'quantidade', 'categoria'];
  const WINNER_KEY = 'quem_ganhou';
  const CATEGORY_KEY = 'categoria';
  const FILTERABLE_KEYS = ['produto', 'categoria', WINNER_KEY];
  const findSimilarProductRowIds = window.WimiProductSimilarity?.findSimilarProductRowIds
    || (() => new Set());
  const COLOR_NORMALIZATION_CONTEXT = document.createElement('canvas').getContext('2d');
  const VISIBLE_COLOR_CACHE = new Map();
  let visibleColorProbeCell = null;
  const CATEGORY_FILTER_INVISIBLE_CHARS = /[\u0000-\u001f\u007f\u00a0\u1680\u180e\u2000-\u200d\u2028\u2029\u202f\u205f\u2060\u3000\ufeff]/g;
  const RULE_OPERATORS = [
    ['contains', 'Contem'],
    ['equals', 'Igual'],
    ['starts', 'Comeca com']
  ];
  const ANIMALS = [
    'Capivara', 'Tatu', 'Arara', 'Lhama', 'Onca', 'Tamandua', 'Coruja',
    'Raposa', 'Baleia', 'Panda', 'Lontra', 'Falcao', 'Pinguim', 'Gato'
  ];
  const COLORS = ['Azul', 'Verde', 'Rosa', 'Roxo', 'Dourado', 'Prata', 'Vermelho', 'Preto'];
  const REMOTE_COLORS = ['#2563eb', '#16a34a', '#db2777', '#7c3aed', '#ea580c', '#0891b2', '#dc2626', '#4f46e5'];
  const ACTIVE_EDIT_AUTOSAVE_DELAY_MS = 1200;
  const REPEATABLE_ACTIONS = Object.freeze({
    'cell-value': {
      label: 'valor',
      canRepeat: canRepeatCellValue,
      run: repeatCellValue
    },
    'paste-values': {
      label: 'colagem',
      canRepeat: canRepeatPasteValues,
      run: repeatPasteValues
    },
    'apply-color': {
      label: 'cor',
      canRepeat: canRepeatSelectionStyle,
      run: repeatApplyColor
    },
    'erase-format': {
      label: 'limpeza de cor',
      canRepeat: canRepeatSelectionStyle,
      run: repeatEraseFormat
    }
  });

  const state = {
    quote: null,
    columns: [],
    rows: [],
    rules: [],
    styles: [],
    presence: [],
    lastEventId: 0,
    snapshotEventId: 0,
    highestObservedEventId: 0,
    localMutationVersion: 0,
    snapshotPending: false,
    snapshotInFlight: false,
    cellEventIds: new Map(),
    localCellRevisions: new Map(),
    unsavedCellDrafts: new Map(),
    draftRecoveryItems: new Map(),
    pendingRemoteCells: new Map(),
    pendingBatchCellSaves: new Map(),
    deltaInFlight: false,
    lastDeltaAt: null,
    search: '',
    filters: {
      produto: null,
      categoria: null,
      [WINNER_KEY]: null
    },
    colorFilters: {
      produto: null,
      categoria: null,
      [WINNER_KEY]: null
    },
    activeCell: null,
    anchorCell: null,
    selectedRange: null,
    selectionScope: null,
    editing: null,
    pendingCommit: null,
    dragging: false,
    resizing: null,
    fillDragging: null,
    fillPreviewRange: null,
    fillPreviewCell: null,
    headerDragging: null,
    renamingColumn: null,
    connectedOnce: false,
    heartbeatTimer: null,
    refreshTimer: null,
    pinnedRows: new Set(),
    searchBeforeFocus: '',
    context: null,
    paintColor: null,
    eraser: false,
    headerSelectTimer: null,
    columnAutosizeJobs: new Map(),
    pendingCellSaves: new Map(),
    pendingBatchSaves: 0,
    pendingRowInserts: new Set(),
    deferredRemoteRowIds: new Set(),
    deferredRemoteFullRender: false,
    sheetAutosizeJob: null,
    cellHistory: [],
    cellHistoryTarget: null,
    history: [],
    future: [],
    lastRepeatableAction: null,
    repeatFeedbackTimer: null,
    repeatInFlight: false,
    conflicts: new Map()
  };

  function makeClientId() {
    let id = sessionStorage.getItem('cotacao_client_id');
    if (!id) {
      id = crypto.randomUUID ? crypto.randomUUID() : `client-${Date.now()}-${Math.random().toString(16).slice(2)}`;
      sessionStorage.setItem('cotacao_client_id', id);
    }
    return id;
  }

  const clientId = makeClientId();

  function hashString(value) {
    let hash = 0;
    const text = String(value || '');
    for (let index = 0; index < text.length; index += 1) {
      hash = ((hash << 5) - hash) + text.charCodeAt(index);
      hash |= 0;
    }
    return Math.abs(hash);
  }

  function animalName(item) {
    const seed = hashString(item.clientId || item.username || item.userId);
    const animal = ANIMALS[seed % ANIMALS.length];
    const color = COLORS[Math.floor(seed / ANIMALS.length) % COLORS.length];
    return `${animal} ${color}${item.clientId === clientId ? ' (voce)' : ''}`;
  }

  function presenceColor(item) {
    const seed = hashString(item?.clientId || item?.username || item?.userId);
    return REMOTE_COLORS[seed % REMOTE_COLORS.length];
  }

  function presenceAnimal(item) {
    return animalName(item).replace(' (voce)', '');
  }

  function esc(value) {
    return String(value ?? '')
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;')
      .replaceAll("'", '&#039;');
  }

  function status(text, mode = 'ok') {
    saveStatus.textContent = text;
    saveStatus.dataset.mode = mode;
  }

  function rememberEventId(value) {
    const eventId = Number(value || 0);
    if (Number.isFinite(eventId) && eventId > state.highestObservedEventId) {
      state.highestObservedEventId = eventId;
    }
  }

  async function api(path, options = {}) {
    if (state.sessionInvalid) {
      throw new Error('A sessao mudou. Copie os rascunhos e entre novamente pela Home.');
    }
    const headers = {
      Accept: 'application/json',
      ...(options.headers || {})
    };
    if (options.body && !(options.body instanceof FormData)) {
      headers['Content-Type'] = 'application/json';
    }
    if (!['GET', 'HEAD'].includes(String(options.method || 'GET').toUpperCase())) {
      headers['X-CSRF-Token'] = csrf;
    }
    const response = await fetch(`${basePath}${path}`, { ...options, cache: 'no-store', headers });
    if (response.status === 401 || response.status === 419) invalidateTabSession();
    const contentType = response.headers.get('content-type') || '';
    const data = contentType.includes('application/json') ? await response.json() : await response.text();
    if (!response.ok) {
      const error = new Error(data?.error || 'Falha na cotacao.');
      error.status = response.status;
      error.data = data;
      throw error;
    }
    return data;
  }

  function editableColumns() {
    return state.columns.filter((column) => column.options?.computed !== true);
  }

  function distributorColumns() {
    return state.columns.filter(isDistributorColumn);
  }

  function isDistributorColumn(column) {
    return column
      && column.locked !== true
      && (column.options?.kind === 'distributor'
        || String(column.key || '').startsWith('fornecedor_')
        || String(column.key || '').startsWith('distribuidora_'));
  }

  function isFilterableColumn(column) {
    return Boolean(column && (FILTERABLE_KEYS.includes(column.key) || isDistributorColumn(column)));
  }

  function filterableColumnKeys() {
    return state.columns.filter(isFilterableColumn).map((column) => column.key);
  }

  function rowById(rowId) {
    return state.rows.find((row) => row.id === rowId);
  }

  function colByKey(columnKey) {
    return state.columns.find((column) => column.key === columnKey);
  }

  function orderColumns(columns) {
    return (columns || []).slice().sort((left, right) => (
      Number(left.position || 0) - Number(right.position || 0)
      || String(left.label || '').localeCompare(String(right.label || ''))
    ));
  }

  function replaceColumn(column) {
    if (!column?.key) return false;
    const index = state.columns.findIndex((item) => item.key === column.key);
    if (index === -1) {
      state.columns = orderColumns([...state.columns, column]);
      return true;
    }
    state.columns[index] = { ...state.columns[index], ...column };
    state.columns = orderColumns(state.columns);
    return true;
  }

  function repairSelectionAfterColumnChange() {
    const firstEditable = state.columns.find((column) => column.options?.computed !== true) || state.columns[0] || null;
    if (state.activeCell && !colByKey(state.activeCell.columnKey)) {
      state.activeCell = firstEditable && rowById(state.activeCell.rowId)
        ? { rowId: state.activeCell.rowId, columnKey: firstEditable.key }
        : null;
      state.anchorCell = state.activeCell;
      state.selectedRange = null;
      state.selectionScope = null;
    }
    if (state.anchorCell && !colByKey(state.anchorCell.columnKey)) {
      state.anchorCell = state.activeCell;
    }
    if (state.selectionScope?.columnKey && !colByKey(state.selectionScope.columnKey)) {
      state.selectionScope = null;
      state.selectedRange = null;
    }
  }

  function setColumnsFromServer(columns) {
    if (!Array.isArray(columns) || !columns.length) return false;
    state.columns = orderColumns(columns);
    repairSelectionAfterColumnChange();
    return true;
  }

  function cellKey(rowId, columnKey) {
    return `${rowId}:${columnKey}`;
  }

  function rowNumber(rowId) {
    const index = state.rows.findIndex((row) => row.id === rowId);
    return index >= 0 ? index + 1 : null;
  }

  function presenceLocation(item) {
    const column = colByKey(item?.columnKey);
    const row = rowNumber(item?.rowId);
    if (!column || !row) return 'online';
    const visible = getVisibleRows().some((visibleRow) => visibleRow.id === item.rowId);
    return `${column.label} linha ${row}${visible ? '' : ' fora do filtro atual'}`;
  }

  function presenceTooltip(item) {
    const name = presenceAnimal(item);
    const location = presenceLocation(item);
    if (location === 'online') return `${name} online`;
    return `${name} ${item.editing ? 'editando' : 'selecionou'} ${location}`;
  }

  function remotePresenceItems() {
    return state.presence
      .filter((item) => item?.clientId && item.clientId !== clientId && item.rowId && item.columnKey)
      .filter((item) => rowById(item.rowId) && colByKey(item.columnKey))
      .sort((a, b) => presenceAnimal(a).localeCompare(presenceAnimal(b)));
  }

  function remoteCellLabel(items) {
    if (!items.length) return '';
    const first = items.find((item) => item.editing) || items[0];
    const suffix = items.length > 1 ? ` +${items.length - 1}` : '';
    return `${presenceAnimal(first)}${suffix}${items.some((item) => item.editing) ? ' editando' : ''}`;
  }

  function remoteCellTitle(items) {
    return items.map(presenceTooltip).join('\n');
  }

  function clampColumnWidth(width) {
    const number = Number(width);
    if (!Number.isFinite(number)) return 160;
    return Math.max(84, Math.min(620, Math.round(number)));
  }

  function isTextEntryTarget(target) {
    const node = target instanceof Element ? target : null;
    if (!node) return false;
    if (node.closest('dialog')) return true;
    if (node.closest('.sheet-cell')) return false;
    return Boolean(node.closest('input, textarea, select, [contenteditable="true"]'));
  }

  function pushHistory(action) {
    state.history.push(action);
    state.future = [];
    updateUndoButtons();
  }

  function cloneFilter(filter) {
    return filter ? Array.from(filter) : null;
  }

  function restoreFilter(values, columnKey = null) {
    if (!Array.isArray(values)) return null;
    return new Set(columnKey ? values.map((value) => filterValueKey(columnKey, value)) : values);
  }

  function clearPinnedRows() {
    state.pinnedRows.clear();
  }

  function pinRowsForCurrentFilter(rows) {
    if (!hasActiveViewFilter()) return;
    (rows || []).forEach((row) => {
      if (row?.id) state.pinnedRows.add(row.id);
    });
  }

  function valueOf(row, column) {
    if (!row || !column) return '';
    if (column.key === WINNER_KEY || column.options?.computed === true) {
      return computeWinner(row).label;
    }
    return String(row.values?.[column.key] ?? '');
  }

  function normalizeCategoryFilterLabel(value) {
    return String(value ?? '')
      .replace(CATEGORY_FILTER_INVISIBLE_CHARS, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function filterValueKey(columnKey, value) {
    const text = String(value ?? '');
    if (columnKey !== CATEGORY_KEY) return text;
    return normalizeCategoryFilterLabel(text).toLocaleLowerCase('pt-BR');
  }

  function filterValueLabel(columnKey, value) {
    const text = String(value ?? '');
    if (columnKey !== CATEGORY_KEY) return text;
    return normalizeCategoryFilterLabel(text);
  }

  function preferredFilterLabel(current, next, key) {
    const currentText = String(current ?? '');
    const nextText = String(next ?? '');
    if (!currentText) return nextText;
    if (!nextText) return currentText;
    if (nextText === key && currentText !== key) return nextText;
    if (nextText.length < currentText.length) return nextText;
    return currentText;
  }

  function columnLabel(columnKey) {
    return colByKey(columnKey)?.label || columnKey;
  }

  function operatorLabel(operator) {
    if (operator === 'equals') return 'igual a';
    if (operator === 'starts') return 'comeca com';
    return 'contem';
  }

  function ruleColumnOptions(selectedKey = 'categoria') {
    return editableColumns()
      .map((column) => `<option value="${esc(column.key)}" ${column.key === selectedKey ? 'selected' : ''}>${esc(column.label)}</option>`)
      .join('');
  }

  function ruleOperatorOptions(selectedOperator = 'contains') {
    return RULE_OPERATORS
      .map(([value, label]) => `<option value="${esc(value)}" ${value === selectedOperator ? 'selected' : ''}>${esc(label)}</option>`)
      .join('');
  }

  function readRuleRow(row) {
    return {
      columnKey: row.querySelector('[data-rule-field="columnKey"]')?.value || 'categoria',
      operator: row.querySelector('[data-rule-field="operator"]')?.value || 'contains',
      value: row.querySelector('[data-rule-field="value"]')?.value || '',
      background: row.querySelector('[data-rule-field="background"]')?.value || '#fff7ed',
      showTimestamp: row.querySelector('[data-rule-field="showTimestamp"]')?.checked === true,
      color: '#111827',
      clientId
    };
  }

  function winnerOptionRank(value) {
    const text = String(value || '');
    if (text === 'Sem vencedor') return 2;
    if (text.startsWith('Empate:')) return 1;
    return 0;
  }

  function winnerFilterOptions() {
    const counts = new Map();
    state.rows.forEach((row) => {
      const label = computeWinner(row).label;
      counts.set(label, (counts.get(label) || 0) + 1);
    });
    return Array.from(counts, ([value, count]) => ({ value, count }))
      .sort((a, b) => winnerOptionRank(a.value) - winnerOptionRank(b.value) || a.value.localeCompare(b.value));
  }

  function filterOptions(columnKey) {
    if (columnKey === WINNER_KEY) return winnerFilterOptions();
    const column = colByKey(columnKey);
    const counts = new Map();
    state.rows.forEach((row) => {
      const rawValue = valueOf(row, column);
      const value = filterValueKey(columnKey, rawValue);
      const label = filterValueLabel(columnKey, rawValue);
      const current = counts.get(value);
      if (current) {
        current.count += 1;
        current.label = preferredFilterLabel(current.label, label, value);
        return;
      }
      counts.set(value, { value, label, count: 1 });
    });
    return Array.from(counts.values())
      .sort((a, b) => String(a.label || a.value).localeCompare(String(b.label || b.value)));
  }

  function normalizeColorValue(value) {
    const color = String(value || '').trim().toLowerCase();
    if (!color || color === 'transparent') return '';
    if (!globalThis.CSS?.supports?.('color', color) || !COLOR_NORMALIZATION_CONTEXT) return '';

    COLOR_NORMALIZATION_CONTEXT.fillStyle = '#000000';
    COLOR_NORMALIZATION_CONTEXT.fillStyle = color;
    const normalized = String(COLOR_NORMALIZATION_CONTEXT.fillStyle || '').trim().toLowerCase();
    if (!normalized || normalized === 'transparent' || normalized === 'rgba(0, 0, 0, 0)') return '';
    if (/^#[0-9a-f]{6}$/.test(normalized)) return normalized;
    if (/^#[0-9a-f]{3}$/.test(normalized)) {
      return `#${normalized.slice(1).split('').map((part) => `${part}${part}`).join('')}`;
    }

    const rgba = normalized.match(/^rgba?\(\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)(?:\s*,\s*(\d+(?:\.\d+)?))?\s*\)$/);
    if (!rgba) return '';
    const channels = rgba.slice(1, 4).map((part) => Math.max(0, Math.min(255, Math.round(Number(part)))));
    const alpha = rgba[4] === undefined ? 1 : Math.max(0, Math.min(1, Number(rgba[4])));
    if (alpha <= 0) return '';
    if (alpha < 1) return `rgba(${channels.join(',')},${Number(alpha.toFixed(3))})`;
    return `#${channels.map((part) => part.toString(16).padStart(2, '0')).join('')}`;
  }

  function getVisibleColorProbeCell() {
    if (visibleColorProbeCell?.isConnected) return visibleColorProbeCell;
    const table = document.createElement('table');
    table.className = 'sheet-table';
    table.setAttribute('aria-hidden', 'true');
    table.style.cssText = 'position:fixed;left:-10000px;top:-10000px;visibility:hidden;pointer-events:none';
    const tbody = document.createElement('tbody');
    const row = document.createElement('tr');
    visibleColorProbeCell = document.createElement('td');
    row.append(visibleColorProbeCell);
    tbody.append(row);
    table.append(tbody);
    document.body.append(table);
    return visibleColorProbeCell;
  }

  function visibleCellColorKey(row, column, styles, winner = computeWinner(row)) {
    if (!row || !column) return '__none__';
    const style = mergedStyle(row, column, styles);
    const isWinnerPrice = winner.keys.includes(column.key);
    const tone = String(column.options?.tone || '');
    const cacheKey = JSON.stringify([tone, style.background || '', isWinnerPrice]);
    if (VISIBLE_COLOR_CACHE.has(cacheKey)) return VISIBLE_COLOR_CACHE.get(cacheKey);

    const probe = getVisibleColorProbeCell();
    probe.className = ['sheet-cell', tone, isWinnerPrice ? 'is-best-price' : ''].filter(Boolean).join(' ');
    probe.style.background = '';
    if (style.background) probe.style.background = style.background;
    const visibleColor = normalizeColorValue(window.getComputedStyle(probe).backgroundColor);
    const explicitColor = normalizeColorValue(style.background);
    const result = !explicitColor && !isWinnerPrice && visibleColor === '#ffffff'
      ? '__none__'
      : (visibleColor || '__none__');
    VISIBLE_COLOR_CACHE.set(cacheKey, result);
    return result;
  }

  function colorFilterOptions(columnKey) {
    const column = colByKey(columnKey);
    if (!column) return [];
    const styles = styleMap();
    const counts = new Map();
    state.rows.forEach((row) => {
      const value = visibleCellColorKey(row, column, styles);
      counts.set(value, (counts.get(value) || 0) + 1);
    });
    return Array.from(counts, ([value, count]) => ({ value, count }))
      .sort((a, b) => (a.value === '__none__' ? 1 : b.value === '__none__' ? -1 : a.value.localeCompare(b.value)));
  }

  function parsePrice(value) {
    const raw = String(value ?? '').trim();
    if (!raw) return null;
    const cleaned = raw.replace(/[^\d,.-]/g, '');
    if (!cleaned || cleaned === '-' || cleaned === ',' || cleaned === '.') return null;
    const normalized = cleaned.includes(',') ? cleaned.replace(/\./g, '').replace(',', '.') : cleaned;
    const number = Number(normalized);
    return Number.isFinite(number) && number > 0 ? number : null;
  }

  function computeWinner(row) {
    let best = null;
    let winners = [];
    distributorColumns().forEach((column) => {
      const price = parsePrice(row.values?.[column.key]);
      if (price === null) return;
      if (best === null || price < best) {
        best = price;
        winners = [column];
        return;
      }
      if (price === best) winners.push(column);
    });
    if (!winners.length) return { label: 'Sem vencedor', keys: [] };
    if (winners.length > 1) return { label: `Empate: ${winners.map((column) => column.label).join(', ')}`, keys: winners.map((column) => column.key) };
    return { label: winners[0].label, keys: [winners[0].key] };
  }

  function rowMatchesView(row, styles) {
    const term = state.search.trim().toLowerCase();
    if (term) {
      const haystack = [
        ...state.columns.map((column) => valueOf(row, column)),
        computeWinner(row).label
      ].join(' ').toLowerCase();
      if (!haystack.includes(term)) return false;
    }
    const filterKeys = filterableColumnKeys();
    for (const key of filterKeys) {
      const filter = state.filters[key];
      if (!filter) continue;
      const column = colByKey(key);
      const rawValue = key === WINNER_KEY ? computeWinner(row).label : valueOf(row, column);
      const value = filterValueKey(key, rawValue);
      if (!filter.has(value)) return false;
    }
    if (!filterKeys.some(key => state.colorFilters[key])) return true;
    styles ||= styleMap();
    const winner = computeWinner(row);
    for (const key of filterKeys) {
      const filter = state.colorFilters[key];
      if (!filter) continue;
      const column = colByKey(key);
      if (!column) continue;
      const value = visibleCellColorKey(row, column, styles, winner);
      if (!filter.has(value)) return false;
    }
    return true;
  }

  function collapsedTail(rows, styles, activeId) {
    const marked = new Set(styles.map(style => style.rowId).filter(Boolean));
    let end = rows.length;
    while (end > 0) {
      const row = rows[end - 1];
      if (marked.has(row.id) || row.id === activeId ||
          Object.values(row.values || {}).some(value => String(value ?? '').trim())) break;
      end -= 1;
    }
    return new Set(rows.slice(end + 5).map(row => row.id));
  }

  function getVisibleRows() {
    const rows = state.collapsed?.size ? state.rows.filter(row => !state.collapsed.has(row.id)) : state.rows;
    if (!hasActiveViewFilter()) return rows;
    const styles = styleMap();
    return rows.filter((row) => {
      if (state.pinnedRows.has(row.id)) return true;
      return rowMatchesView(row, styles);
    });
  }

  function sortRowsByPosition() {
    state.rows.sort((a, b) => (
      Number(a.position || 0) - Number(b.position || 0)
      || String(a.id || '').localeCompare(String(b.id || ''))
    ));
  }

  function applyRowPositions(positions) {
    if (!Array.isArray(positions) || !positions.length) return false;
    let changed = false;
    positions.forEach((item) => {
      const row = rowById(item?.id);
      const position = Number(item?.position);
      if (!row || !Number.isFinite(position)) return;
      if (Number(row.position) !== position) {
        row.position = position;
        changed = true;
      }
    });
    if (changed) sortRowsByPosition();
    return changed;
  }

  function rememberEditedRowInFilteredView(row) {
    if (!row || !hasActiveViewFilter()) return;
    if (!rowMatchesView(row)) {
      state.pinnedRows.add(row.id);
    }
  }

  function normalizePastedValue(column, value) {
    const text = String(value ?? '').replace(/\u00a0/g, ' ').trim();
    if (!text) return '';
    if (isDistributorColumn(column)) {
      const number = parsePrice(text);
      if (number !== null) {
        return number.toLocaleString('pt-BR', { maximumFractionDigits: 4 });
      }
    }
    return text;
  }

  function selectedMatrixTsv() {
    if (!state.activeCell) return '';
    const rows = gridRows();
    const anchor = coordsFor((state.anchorCell || state.activeCell).rowId, (state.anchorCell || state.activeCell).columnKey, rows);
    const active = coordsFor(state.activeCell.rowId, state.activeCell.columnKey, rows);
    if (anchor.row < 0 || active.row < 0 || anchor.col < 0 || active.col < 0) return '';
    const startRow = Math.min(anchor.row, active.row);
    const endRow = Math.max(anchor.row, active.row);
    const startCol = Math.min(anchor.col, active.col);
    const endCol = Math.max(anchor.col, active.col);
    const lines = [];
    for (let rowIndex = startRow; rowIndex <= endRow; rowIndex += 1) {
      const row = rows[rowIndex];
      const values = [];
      for (let colIndex = startCol; colIndex <= endCol; colIndex += 1) {
        values.push(valueOf(row, state.columns[colIndex]).replace(/\r?\n/g, ' '));
      }
      lines.push(values.join('\t'));
    }
    return lines.join('\n');
  }

  function applySearchValue(value) {
    state.search = String(value || '');
    if (searchInput) searchInput.value = state.search;
    clearPinnedRows();
    renderTable();
    updatePresence(false);
  }

  function applyFilterValue(columnKey, values, colorValues = null) {
    state.filters[columnKey] = restoreFilter(values, columnKey);
    state.colorFilters[columnKey] = restoreFilter(colorValues);
    clearPinnedRows();
    renderTable();
    updatePresence(false);
  }

  function nonEmptyRowCount(rows = getVisibleRows()) {
    return rows.filter((row) => Object.values(row.values || {}).some((value) => String(value ?? '').trim() !== '')).length;
  }

  function hasActiveViewFilter() {
    if (String(state.search || '').trim()) return true;
    return filterableColumnKeys().some((key) => state.filters[key] || state.colorFilters[key]);
  }

  function gridRows() {
    return getVisibleRows();
  }

  function styleMap() {
    const map = new Map();
    state.styles.forEach((style) => map.set(style.styleKey, style));
    return map;
  }

  function styleForHistory(style) {
    const normalized = normalizeStyleRequest(style, style?.background);
    if (!normalized?.styleKey || !normalizeColorValue(normalized.background)) return null;
    return {
      styleKey: normalized.styleKey,
      scope: normalized.scope,
      rowId: normalized.rowId,
      columnKey: normalized.columnKey,
      background: normalizeColorValue(normalized.background),
      color: normalizeColorValue(style?.color)
    };
  }

  function uniqueHistoryStyles(styles = []) {
    const unique = new Map();
    styles.forEach((style) => {
      const record = styleForHistory(style);
      if (record) unique.set(record.styleKey, record);
    });
    return Array.from(unique.values());
  }

  function historyStylesForTargets(targets = []) {
    const styles = styleMap();
    const keys = new Set();
    targets.forEach((target) => {
      const normalized = normalizeStyleRequest(target, target?.background);
      if (normalized?.styleKey) keys.add(normalized.styleKey);
    });
    return Array.from(keys)
      .map((key) => styleForHistory(styles.get(key)))
      .filter(Boolean);
  }

  function historyStyleSignature(styles = []) {
    return uniqueHistoryStyles(styles)
      .map((style) => `${style.styleKey}|${style.background}|${style.color || ''}`)
      .sort()
      .join('\n');
  }

  function styleHistoryAction(before = [], after = []) {
    const beforeStyles = uniqueHistoryStyles(before);
    const afterStyles = uniqueHistoryStyles(after);
    if (historyStyleSignature(beforeStyles) === historyStyleSignature(afterStyles)) return null;
    return { type: 'styles', before: beforeStyles, after: afterStyles };
  }

  function styleTargetsFromKeys(keys = []) {
    return Array.from(new Set(keys))
      .map((key) => {
        const [scope, rowId = '', columnKey = ''] = String(key || '').split(':');
        return normalizeStyleRequest({ scope, rowId: rowId || null, columnKey: columnKey || null });
      })
      .filter(Boolean);
  }

  function ruleStyle(row, column) {
    for (const rule of state.rules.filter((item) => item.enabled !== false)) {
      const ruleColumnKey = rule.column_key || rule.columnKey;
      if (ruleColumnKey !== column.key) continue;
      const current = valueOf(row, column).toLowerCase();
      const expected = String(rule.value || '').toLowerCase();
      if (!expected) continue;
      const operator = String(rule.operator || 'contains');
      const matched = operator === 'equals'
        ? current === expected
        : operator === 'starts'
          ? current.startsWith(expected)
          : current.includes(expected);
      if (matched) {
        const showTimestamp = rule.show_timestamp === true || rule.showTimestamp === true;
        return {
          background: rule.background,
          title: showTimestamp ? formatRuleTimestamp(rule) : ''
        };
      }
    }
    return {};
  }

  function formatRuleTimestamp(rule) {
    const raw = rule.created_at || rule.createdAt;
    if (!raw) return '';
    const date = new Date(raw);
    const formatted = Number.isNaN(date.getTime())
      ? String(raw)
      : new Intl.DateTimeFormat('pt-BR', {
        dateStyle: 'short',
        timeStyle: 'short'
      }).format(date);
    return `Data/hora: ${formatted}`;
  }

  function mergedStyle(row, column, map) {
    const merged = { ...ruleStyle(row, column) };
    const candidates = [
      `column::${column.key}`,
      `row:${row.id}:`,
      `cell:${row.id}:${column.key}`
    ]
      .map((key, index) => ({ style: map.get(key), index }))
      .filter((item) => item.style)
      .sort((a, b) => {
        const left = Date.parse(a.style.updatedAt || a.style.updated_at || '') || 0;
        const right = Date.parse(b.style.updatedAt || b.style.updated_at || '') || 0;
        return left - right || a.index - b.index;
      });
    candidates.forEach(({ style }) => {
      if (style.background) merged.background = style.background;
    });
    return merged;
  }

  function clearEditingVisuals() {
    table.querySelectorAll('.sheet-input.is-editing').forEach((input) => {
      input.classList.remove('is-editing');
      input.readOnly = true;
      autosizeInput(input);
      input.blur();
    });
  }

  function coordsFor(rowId, columnKey, rows = state.rows) {
    return {
      row: rows.findIndex((row) => row.id === rowId),
      col: state.columns.findIndex((column) => column.key === columnKey)
    };
  }

  function cellAt(rowIndex, colIndex, rows = state.rows) {
    const row = rows[Math.max(0, Math.min(rowIndex, rows.length - 1))];
    const column = state.columns[Math.max(0, Math.min(colIndex, state.columns.length - 1))];
    return row && column ? { rowId: row.id, columnKey: column.key } : null;
  }

  function selectedCells(options = {}) {
    if (!state.activeCell) return [];
    const includeComputed = options.includeComputed === true;
    const rows = gridRows();
    const anchorCell = state.anchorCell || state.activeCell;
    const anchor = coordsFor(anchorCell.rowId, anchorCell.columnKey, rows);
    const active = coordsFor(state.activeCell.rowId, state.activeCell.columnKey, rows);
    if (anchor.row < 0 || active.row < 0 || anchor.col < 0 || active.col < 0) return [];
    const startRow = Math.min(anchor.row, active.row);
    const endRow = Math.max(anchor.row, active.row);
    const startCol = Math.min(anchor.col, active.col);
    const endCol = Math.max(anchor.col, active.col);
    const cells = [];
    for (let rowIndex = startRow; rowIndex <= endRow; rowIndex += 1) {
      for (let colIndex = startCol; colIndex <= endCol; colIndex += 1) {
        const cell = cellAt(rowIndex, colIndex, rows);
        if (cell && (includeComputed || colByKey(cell.columnKey)?.options?.computed !== true)) {
          cells.push(cell);
        }
      }
    }
    return cells;
  }

  /**
   * @typedef {'cell-value'|'paste-values'|'apply-color'|'erase-format'} RepeatableActionType
   * @typedef {{type: RepeatableActionType, label: string, payload: Record<string, unknown>, createdAt: number}} RepeatableAction
   * @typedef {{activeCell: {rowId: string, columnKey: string} | null, cells: Array<{rowId: string, columnKey: string}>, selectionScope: Record<string, unknown> | null}} RepeatContext
   */

  function clonePlain(value) {
    return JSON.parse(JSON.stringify(value ?? null));
  }

  function repeatableActionLabel(action) {
    return String(action?.label || REPEATABLE_ACTIONS[action?.type]?.label || 'acao');
  }

  function rememberRepeatableAction(action) {
    const handler = REPEATABLE_ACTIONS[action?.type];
    if (!handler) return;
    state.lastRepeatableAction = {
      type: action.type,
      label: String(action.label || handler.label),
      payload: clonePlain(action.payload || {}),
      createdAt: Date.now()
    };
  }

  function rememberCellValueAction(value, options = {}) {
    const text = String(value ?? '');
    if (options.repeatable === false || options.history === false || !text.trim()) return;
    rememberRepeatableAction({
      type: 'cell-value',
      label: 'valor',
      payload: { value: text }
    });
  }

  function matrixHasOnlyMeaningfulValues(matrix) {
    return Array.isArray(matrix)
      && matrix.length > 0
      && matrix.every((line) => Array.isArray(line)
        && line.length > 0
        && line.every((value) => String(value ?? '').trim() !== ''));
  }

  function rememberPasteValuesAction(matrix, options = {}) {
    if (options.repeatable === false || !matrixHasOnlyMeaningfulValues(matrix)) return;
    rememberRepeatableAction({
      type: 'paste-values',
      label: 'colagem',
      payload: { matrix: clonePlain(matrix) }
    });
  }

  function rememberColorAction(color, options = {}) {
    const normalized = normalizeColorValue(color);
    if (options.repeatable === false || !normalized) return;
    rememberRepeatableAction({
      type: 'apply-color',
      label: 'cor',
      payload: { color: normalized }
    });
  }

  function rememberEraseFormatAction(options = {}) {
    if (options.repeatable === false) return;
    rememberRepeatableAction({
      type: 'erase-format',
      label: 'limpeza de cor',
      payload: {}
    });
  }

  function repeatFeedback(text, mode = 'warn') {
    const safeMode = mode === 'ok' ? 'repeat-ok' : mode === 'error' ? 'repeat-error' : 'repeat-warn';
    status(`F4: ${text}`, safeMode);
    if (state.repeatFeedbackTimer) window.clearTimeout(state.repeatFeedbackTimer);
    state.repeatFeedbackTimer = window.setTimeout(() => {
      state.repeatFeedbackTimer = null;
      updatePendingSaveStatus();
    }, 1800);
  }

  function currentRepeatContext() {
    return {
      activeCell: state.activeCell ? { ...state.activeCell } : null,
      cells: selectedCells(),
      selectionScope: state.selectionScope ? clonePlain(state.selectionScope) : null
    };
  }

  function activeRepeatTarget(context) {
    const active = context?.activeCell;
    if (!active) return null;
    const row = rowById(active.rowId);
    const column = colByKey(active.columnKey);
    if (!row || !column || column.options?.computed === true) return null;
    return { row, column, rowId: active.rowId, columnKey: active.columnKey };
  }

  function canRepeatCellValue(action, context) {
    if (!activeRepeatTarget(context)) {
      return { ok: false, reason: 'selecao atual nao aceita valor' };
    }
    if (!String(action?.payload?.value ?? '').trim()) {
      return { ok: false, reason: 'acao anterior nao tem valor seguro' };
    }
    return { ok: true };
  }

  async function repeatCellValue(action, context) {
    const target = activeRepeatTarget(context);
    await setCellValue(target.rowId, target.columnKey, String(action.payload.value ?? ''), { repeatable: false });
  }

  function parseClipboardMatrix(text) {
    return String(text || '')
      .replace(/\r/g, '')
      .split('\n')
      .filter((line, index, all) => line !== '' || index < all.length - 1)
      .map((line) => line.split('\t'));
  }

  function matrixFromRepeatAction(action) {
    const matrix = action?.payload?.matrix;
    if (!Array.isArray(matrix)) return [];
    return matrix.map((line) => (Array.isArray(line) ? line.map((value) => String(value ?? '')) : []));
  }

  function matrixChangesAtActiveCell(matrix, context) {
    if (!activeRepeatTarget(context) || !matrixHasOnlyMeaningfulValues(matrix)) {
      return { ok: false, reason: 'selecao atual nao aceita a colagem', changes: [] };
    }
    const rows = gridRows();
    const start = coordsFor(context.activeCell.rowId, context.activeCell.columnKey, rows);
    if (start.row < 0 || start.col < 0) {
      return { ok: false, reason: 'selecao atual nao esta na grade', changes: [] };
    }
    const changes = [];
    for (let rowOffset = 0; rowOffset < matrix.length; rowOffset += 1) {
      const line = matrix[rowOffset] || [];
      for (let colOffset = 0; colOffset < line.length; colOffset += 1) {
        const row = rows[start.row + rowOffset];
        const column = state.columns[start.col + colOffset];
        if (!row || !column || column.options?.computed === true) {
          return { ok: false, reason: 'a colagem nao cabe na selecao atual', changes: [] };
        }
        changes.push({
          rowId: row.id,
          columnKey: column.key,
          value: normalizePastedValue(column, line[colOffset])
        });
      }
    }
    return changes.length
      ? { ok: true, changes }
      : { ok: false, reason: 'sem celulas validas para repetir', changes: [] };
  }

  function canRepeatPasteValues(action, context) {
    return matrixChangesAtActiveCell(matrixFromRepeatAction(action), context);
  }

  async function repeatPasteValues(action, context) {
    const result = matrixChangesAtActiveCell(matrixFromRepeatAction(action), context);
    if (!result.ok) return;
    await saveCellsBatch(result.changes, { optimistic: true, render: 'rows', repeatable: false });
  }

  function canRepeatSelectionStyle(_action, context) {
    if (context?.selectionScope) return { ok: true };
    if (context?.cells?.length) return { ok: true };
    return { ok: false, reason: 'selecao atual nao aceita formatacao' };
  }

  async function repeatApplyColor(action) {
    const color = normalizeColorValue(action?.payload?.color);
    if (!color) return;
    await applyColorToSelection(color, { repeatable: false });
  }

  async function repeatEraseFormat() {
    await eraseSelection({ repeatable: false });
  }

  async function repeatLastAction() {
    if (state.repeatInFlight) {
      repeatFeedback('aguarde a repeticao anterior terminar');
      return;
    }
    const action = state.lastRepeatableAction;
    if (!action) {
      repeatFeedback('nenhuma acao para repetir');
      return;
    }
    const handler = REPEATABLE_ACTIONS[action.type];
    if (!handler) {
      repeatFeedback('acao anterior nao e repetivel');
      return;
    }
    const context = currentRepeatContext();
    const compatibility = handler.canRepeat(action, context);
    if (!compatibility.ok) {
      repeatFeedback(compatibility.reason || 'acao incompativel com a selecao atual');
      return;
    }
    state.repeatInFlight = true;
    try {
      await handler.run(action, context);
      repeatFeedback(`repetiu ${repeatableActionLabel(action)}`, 'ok');
    } catch (error) {
      console.error(error);
      repeatFeedback(error.message || 'erro ao repetir acao', 'error');
    } finally {
      state.repeatInFlight = false;
    }
  }

  function selectedCellMatrix(rows = gridRows()) {
    if (!state.selectedRange) return [];
    const matrix = [];
    for (let rowIndex = state.selectedRange.startRow; rowIndex <= state.selectedRange.endRow; rowIndex += 1) {
      const line = [];
      for (let colIndex = state.selectedRange.startCol; colIndex <= state.selectedRange.endCol; colIndex += 1) {
        const row = rows[rowIndex];
        const column = state.columns[colIndex];
        line.push(row && column ? { row, column, rowIndex, colIndex } : null);
      }
      matrix.push(line);
    }
    return matrix;
  }

  function selectionContains(rowId, columnKey) {
    if (!rowId || !columnKey || !state.selectedRange) return false;
    const rows = gridRows();
    const coords = coordsFor(rowId, columnKey, rows);
    if (coords.row < 0 || coords.col < 0) return false;
    return coords.row >= state.selectedRange.startRow
      && coords.row <= state.selectedRange.endRow
      && coords.col >= state.selectedRange.startCol
      && coords.col <= state.selectedRange.endCol;
  }

  function setSelection(rowId, columnKey, extend = false) {
    const target = { rowId, columnKey };
    state.selectionScope = null;
    if (!extend || !state.anchorCell) {
      state.anchorCell = target;
    }
    state.activeCell = target;
    const rows = gridRows();
    const anchor = coordsFor(state.anchorCell.rowId, state.anchorCell.columnKey, rows);
    const active = coordsFor(rowId, columnKey, rows);
    state.selectedRange = {
      startRow: Math.min(anchor.row, active.row),
      endRow: Math.max(anchor.row, active.row),
      startCol: Math.min(anchor.col, active.col),
      endCol: Math.max(anchor.col, active.col)
    };
    updateSelectionClasses();
    updatePresence(false);
  }

  function keepActiveCellInView() {
    if (!sheetWrap || !state.activeCell) return;
    const active = table.querySelector(`[data-row-id="${state.activeCell.rowId}"][data-column-key="${state.activeCell.columnKey}"]`);
    if (!active) return;

    const margin = 10;
    const headerHeight = table.tHead?.offsetHeight || 0;
    const rowHeaderWidth = table.querySelector('th.corner')?.offsetWidth || 0;
    const activeRect = active.getBoundingClientRect();
    const wrapRect = sheetWrap.getBoundingClientRect();
    const minTop = wrapRect.top + headerHeight + margin;
    const maxBottom = wrapRect.bottom - margin;
    const minLeft = wrapRect.left + rowHeaderWidth + margin;
    const maxRight = wrapRect.right - margin;
    let nextTop = sheetWrap.scrollTop;
    let nextLeft = sheetWrap.scrollLeft;

    if (activeRect.top < minTop) {
      nextTop += activeRect.top - minTop;
    } else if (activeRect.bottom > maxBottom) {
      nextTop += activeRect.bottom - maxBottom;
    }

    if (activeRect.left < minLeft) {
      nextLeft += activeRect.left - minLeft;
    } else if (activeRect.right > maxRight) {
      nextLeft += activeRect.right - maxRight;
    }

    nextTop = Math.max(0, nextTop);
    nextLeft = Math.max(0, nextLeft);
    if (nextTop !== sheetWrap.scrollTop || nextLeft !== sheetWrap.scrollLeft) {
      sheetWrap.scrollTo({
        top: nextTop,
        left: nextLeft,
        behavior: 'auto'
      });
    }
  }

  function selectColumn(columnKey) {
    selectColumnRange(columnKey, columnKey);
  }

  function selectColumnRange(anchorColumnKey, targetColumnKey) {
    const rows = gridRows();
    const anchorIndex = state.columns.findIndex((column) => column.key === anchorColumnKey);
    const targetIndex = state.columns.findIndex((column) => column.key === targetColumnKey);
    if (anchorIndex < 0 || targetIndex < 0 || !rows.length) return;
    const startCol = Math.min(anchorIndex, targetIndex);
    const endCol = Math.max(anchorIndex, targetIndex);
    state.selectionScope = startCol === endCol
      ? { type: 'column', columnKey: state.columns[startCol].key }
      : { type: 'column-range', startCol, endCol };
    state.anchorCell = { rowId: rows[0].id, columnKey: state.columns[anchorIndex].key };
    state.activeCell = { rowId: rows[rows.length - 1].id, columnKey: state.columns[targetIndex].key };
    state.selectedRange = {
      startRow: 0,
      endRow: rows.length - 1,
      startCol,
      endCol
    };
    updateSelectionClasses();
    updatePresence(false);
  }

  function selectRow(rowId) {
    selectRowRange(rowId, rowId);
  }

  function selectRowRange(anchorRowId, targetRowId) {
    const rows = gridRows();
    const anchorIndex = rows.findIndex((row) => row.id === anchorRowId);
    const targetIndex = rows.findIndex((row) => row.id === targetRowId);
    if (anchorIndex < 0 || targetIndex < 0 || !state.columns.length) return;
    const startRow = Math.min(anchorIndex, targetIndex);
    const endRow = Math.max(anchorIndex, targetIndex);
    state.selectionScope = startRow === endRow
      ? { type: 'row', rowId: rows[startRow].id }
      : { type: 'row-range', startRow, endRow };
    state.anchorCell = { rowId: rows[anchorIndex].id, columnKey: state.columns[0].key };
    state.activeCell = { rowId: rows[targetIndex].id, columnKey: state.columns[state.columns.length - 1].key };
    state.selectedRange = {
      startRow,
      endRow,
      startCol: 0,
      endCol: state.columns.length - 1
    };
    updateSelectionClasses();
    updatePresence(false);
  }

  function columnLetter(index) {
    let name = '';
    for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) {
      name = String.fromCharCode(65 + (n - 1) % 26) + name;
    }
    return name;
  }

  function updateCellBar() {
    const { row, col } = coordsFor(state.activeCell?.rowId, state.activeCell?.columnKey);
    const valid = row >= 0 && col >= 0;
    cellAddress.textContent = valid ? columnLetter(col) + (row + 1) : '—';
    const editing = valid && state.editing?.rowId === state.activeCell.rowId
      && state.editing.columnKey === state.activeCell.columnKey;
    cellPreview.value = editing ? state.editing.input.value : valid ? valueOf(state.rows[row], state.columns[col]) : '';
  }

  function updateSelectionClasses() {
    updateCellBar();
    table.querySelectorAll('.is-selected, .is-active-cell, .is-active-row-header, .is-selected-header, .is-selected-row, .is-fill-preview').forEach((node) => {
      node.classList.remove('is-selected', 'is-active-cell', 'is-active-row-header', 'is-selected-header', 'is-selected-row', 'is-fill-preview');
    });
    table.querySelectorAll('.fill-handle').forEach((node) => node.remove());
    selectedCells({ includeComputed: true }).forEach((cell) => {
      const td = table.querySelector(`[data-row-id="${cell.rowId}"][data-column-key="${cell.columnKey}"]`);
      if (td) td.classList.add('is-selected');
    });
    if (state.selectionScope?.type === 'column') {
      const header = table.querySelector(`th[data-column-key="${state.selectionScope.columnKey}"]`);
      if (header) header.classList.add('is-selected-header');
    } else if (state.selectionScope?.type === 'column-range') {
      for (let index = state.selectionScope.startCol; index <= state.selectionScope.endCol; index += 1) {
        const header = table.querySelector(`th[data-column-key="${state.columns[index]?.key}"]`);
        if (header) header.classList.add('is-selected-header');
      }
    }
    if (state.selectionScope?.type === 'row') {
      const rowHeader = table.querySelector(`.row-index[data-row-id="${state.selectionScope.rowId}"]`);
      if (rowHeader) rowHeader.classList.add('is-selected-row');
    } else if (state.selectionScope?.type === 'row-range') {
      const rows = gridRows();
      for (let index = state.selectionScope.startRow; index <= state.selectionScope.endRow; index += 1) {
        const rowHeader = table.querySelector(`.row-index[data-row-id="${rows[index]?.id}"]`);
        if (rowHeader) rowHeader.classList.add('is-selected-row');
      }
    }
    if (state.activeCell) {
      const active = table.querySelector(`[data-row-id="${state.activeCell.rowId}"][data-column-key="${state.activeCell.columnKey}"]`);
      if (active) {
        active.classList.add('is-active-cell');
        const handle = document.createElement('span');
        handle.className = 'fill-handle';
        active.appendChild(handle);
      }
      const rowHeader = table.querySelector(`.row-index[data-row-id="${state.activeCell.rowId}"]`);
      if (rowHeader) rowHeader.classList.add('is-active-row-header');
    }
    updateFillPreviewClasses();
    updateRemotePresenceClasses();
  }

  function clearFillPreview() {
    state.fillPreviewRange = null;
    state.fillPreviewCell = null;
    table.querySelectorAll('.is-fill-preview').forEach((node) => node.classList.remove('is-fill-preview'));
  }

  function updateFillPreviewClasses() {
    table.querySelectorAll('.is-fill-preview').forEach((node) => node.classList.remove('is-fill-preview'));
    const range = state.fillPreviewRange;
    if (!range) return;
    const rows = gridRows();
    for (let rowIndex = range.startRow; rowIndex <= range.endRow; rowIndex += 1) {
      const row = rows[rowIndex];
      if (!row) continue;
      for (let colIndex = range.startCol; colIndex <= range.endCol; colIndex += 1) {
        const column = state.columns[colIndex];
        if (!column) continue;
        const td = table.querySelector(`[data-row-id="${row.id}"][data-column-key="${column.key}"]`);
        if (td) td.classList.add('is-fill-preview');
      }
    }
  }

  function updateFillPreview(targetCell) {
    const nextRange = fillTargetRange(targetCell);
    const previous = state.fillPreviewRange;
    state.fillPreviewCell = nextRange ? targetCell : null;
    const sameRange = previous && nextRange
      && previous.startRow === nextRange.startRow
      && previous.endRow === nextRange.endRow
      && previous.startCol === nextRange.startCol
      && previous.endCol === nextRange.endCol;
    if (sameRange) return;
    state.fillPreviewRange = nextRange;
    updateFillPreviewClasses();
  }

  function markConflictCell(rowId, columnKey) {
    const td = table.querySelector(`[data-row-id="${rowId}"][data-column-key="${columnKey}"]`);
    if (td) td.classList.add('has-conflict');
  }

  function updateRemotePresenceClasses() {
    table.querySelectorAll('.remote-presence-badge').forEach((node) => node.remove());
    table.querySelectorAll('.has-remote-presence, .is-remote-editing').forEach((td) => {
      td.classList.remove('has-remote-presence', 'is-remote-editing');
      td.style.removeProperty('--remote-color');
      td.removeAttribute('data-remote-user');
      const baseTitle = td.dataset.baseTitle || '';
      if (baseTitle) {
        td.setAttribute('title', baseTitle);
      } else {
        td.removeAttribute('title');
      }
    });

    const grouped = new Map();
    remotePresenceItems().forEach((item) => {
      const key = cellKey(item.rowId, item.columnKey);
      grouped.set(key, [...(grouped.get(key) || []), item]);
    });

    grouped.forEach((items) => {
      const first = items.find((item) => item.editing) || items[0];
      const td = table.querySelector(`[data-row-id="${first.rowId}"][data-column-key="${first.columnKey}"]`);
      if (!td) return;
      const label = remoteCellLabel(items);
      const remoteTitle = remoteCellTitle(items);
      const baseTitle = td.dataset.baseTitle || '';
      td.classList.add('has-remote-presence');
      if (items.some((item) => item.editing)) td.classList.add('is-remote-editing');
      td.style.setProperty('--remote-color', presenceColor(first));
      td.dataset.remoteUser = label;
      td.setAttribute('title', [baseTitle, remoteTitle].filter(Boolean).join('\n'));
      const badge = document.createElement('span');
      badge.className = 'remote-presence-badge';
      badge.textContent = label;
      td.appendChild(badge);
    });
  }

  function updateRenderedCell(rowId, columnKey, value) {
    if (state.activeCell?.rowId === rowId) updateCellBar();
    const input = table.querySelector(`[data-row-id="${rowId}"][data-column-key="${columnKey}"] .sheet-input`);
    if (input && !input.classList.contains('is-editing')) {
      input.value = value;
      autosizeInput(input);
    }
  }

  function headerFilterButton(column) {
    if (!isFilterableColumn(column)) return '';
    const active = state.filters[column.key] || state.colorFilters[column.key] ? ' is-active' : '';
    return `<button type="button" class="filter-button${active}" data-filter-column="${esc(column.key)}" title="Filtro" aria-label="Filtrar ${esc(column.label)}"></button>`;
  }

  function updateColumnHeader(columnKey, options = {}) {
    const column = colByKey(columnKey);
    const header = table.querySelector(`th[data-column-key="${columnKey}"]`);
    if (!column || !header || (header.querySelector('.column-title-editor') && options.force !== true)) return;
    const width = clampColumnWidth(column.width || 160);
    header.style.width = `${width}px`;
    header.innerHTML = `<span class="column-letter">${columnLetter(state.columns.indexOf(column))}</span><span class="column-title">${esc(column.label)}</span>${headerFilterButton(column)}
      <button type="button" class="resize-handle" data-resize-column="${esc(column.key)}" aria-label="Redimensionar ${esc(column.label)}" title="Arraste para ajustar ou clique duas vezes para adequar ao conteúdo"></button>`;
    updateSelectionClasses();
  }

  function applyRemoteColumnChange(payload = {}) {
    const type = payload.type || '';
    if (['column_created', 'column_moved', 'column_deleted', 'column_restored'].includes(type)) {
      if (!setColumnsFromServer(payload.columns)) return false;
      if (state.editing && !colByKey(state.editing.columnKey)) {
        rememberUnsavedDraft(state.editing.rowId, state.editing.columnKey, state.editing.input.value, state.editing.originalValue);
        updatePendingSaveStatus();
      }
      renderTable();
      return true;
    }
    if (type === 'column_renamed') {
      if (!replaceColumn(payload.column)) return false;
      updateColumnHeader(payload.column.key);
      return true;
    }
    if (type === 'column_resized') {
      const column = payload.column || null;
      if (column) replaceColumn(column);
      const columnKey = payload.columnKey || column?.key;
      const width = clampColumnWidth(payload.width || column?.width);
      if (!columnKey || !colByKey(columnKey)) return false;
      applyColumnWidth(columnKey, width);
      return true;
    }
    return false;
  }

  function renderCellHtml(row, column, styles, winner = computeWinner(row)) {
    const value = valueOf(row, column);
    const style = mergedStyle(row, column, styles);
    const isWinnerPrice = winner.keys.includes(column.key);
    const isComputed = column.options?.computed === true;
    const conflict = state.conflicts.has(cellKey(row.id, column.key));
    const classes = [
      'sheet-cell',
      column.options?.tone || '',
      isWinnerPrice ? 'is-best-price' : '',
      isComputed ? 'is-computed' : '',
      conflict ? 'has-conflict' : ''
    ].filter(Boolean).join(' ');
    const styleText = [
      style.background ? `background:${style.background}` : '',
      style.color ? `color:${style.color}` : '',
      `width:${clampColumnWidth(column.width || 160)}px`,
      `min-width:${clampColumnWidth(column.width || 160)}px`,
      `max-width:${clampColumnWidth(column.width || 160)}px`
    ].filter(Boolean).join(';');
    const baseTitle = style.title || '';
    const title = baseTitle ? ` title="${esc(baseTitle)}"` : '';
    return `<td class="${classes}" data-row-id="${esc(row.id)}" data-column-key="${esc(column.key)}" data-base-title="${esc(baseTitle)}" style="${styleText}"${title}>
      <textarea class="sheet-input" readonly rows="1" wrap="soft" ${isComputed ? 'tabindex="-1"' : ''}>${esc(value)}</textarea>
    </td>`;
  }

  function renderRowHtml(row, sourceIndex, styles = styleMap()) {
    const height = rowHeights.get(String(row.id));
    const winner = computeWinner(row);
    const cells = state.columns
      .map((column) => renderCellHtml(row, column, styles, winner))
      .join('');
    return `<tr data-row-id="${esc(row.id)}">
      <th class="row-index" data-row-id="${esc(row.id)}"${height ? ' style="--row-height:' + height + 'px"' : ''}>${sourceIndex}
        <div class="row-resize-handle" title="Arraste para ajustar a altura. Clique duas vezes para restaurar." role="separator" aria-label="Altura da linha ${sourceIndex}" aria-orientation="horizontal" aria-valuemin="42" aria-valuemax="400" aria-valuenow="${height || defaultRowHeight()}" tabindex="0"></div>
      </th>
      ${cells}
    </tr>`;
  }

  function updateRowCountBadge(rows = getVisibleRows()) {
    const count = nonEmptyRowCount(rows);
    rowCountBadge.textContent = count === 1 ? '1 item' : count + ' itens';
  }

  function refreshSimilarProductHighlights() {
    const markedRowIds = findSimilarProductRowIds(state.rows);
    table.querySelectorAll('.sheet-cell[data-column-key="produto"]').forEach((cell) => {
      cell.classList.toggle('has-similar-product', markedRowIds.has(cell.dataset.rowId));
    });
  }

  function refreshRenderedRow(rowId, context = {}) {
    if (state.editing?.rowId === rowId) {
      deferRemoteRender([rowId]);
      return;
    }
    const row = rowById(rowId);
    const existing = context.existing || table.querySelector(`tr[data-row-id="${rowId}"]`);
    const visibleRows = context.visibleRows || getVisibleRows();
    const styles = context.styles || styleMap();
    if (!row) {
      if (existing) existing.remove();
      if (!context.deferFinalUpdates) {
        refreshSimilarProductHighlights();
        updateRowCountBadge(visibleRows);
        updateSelectionClasses();
      }
      return;
    }
    const isVisible = visibleRows.some((item) => item.id === rowId);
    if (!isVisible) {
      if (existing) existing.remove();
      if (!context.deferFinalUpdates) {
        refreshSimilarProductHighlights();
        updateRowCountBadge(visibleRows);
        updateSelectionClasses();
      }
      return;
    }
    const sourceIndex = state.rows.findIndex((item) => item.id === rowId) + 1;
    if (!existing) {
      renderTable();
      return;
    }
    if (context.replacements) {
      existing.insertAdjacentHTML('afterend', renderRowHtml(row, sourceIndex, styles));
      context.replacements.push(existing.nextElementSibling);
      existing.remove();
      return;
    }
    existing.outerHTML = renderRowHtml(row, sourceIndex, styles);
    const rendered = table.querySelector(`tr[data-row-id="${rowId}"]`);
    if (rendered) bindCellHover(rendered);
    autosizeSheetInputs(rendered || table);
    if (!context.deferFinalUpdates) {
      refreshSimilarProductHighlights();
      updateRowCountBadge(visibleRows);
      updateSelectionClasses();
    }
  }

  function refreshRenderedRows(rowIds) {
    const ids = Array.from(rowIds);
    if (!ids.length) return;
    const visibleRows = getVisibleRows();
    const styles = styleMap();
    let needsFullRender = false;
    const tbody = table.tBodies?.[0];
    const byId = ids.length > 1 && tbody
      ? new Map(Array.from(tbody.rows, element => [element.dataset.rowId, element]))
      : null;
    const replacements = byId ? [] : null;
    ids.forEach((rowId) => {
      const row = rowById(rowId);
      const existing = byId ? byId.get(rowId) : table.querySelector(`tr[data-row-id="${rowId}"]`);
      const isVisible = row && visibleRows.some((item) => item.id === rowId);
      if (isVisible && !existing) {
        needsFullRender = true;
        return;
      }
      refreshRenderedRow(rowId, { visibleRows, styles, existing, replacements, deferFinalUpdates: true });
    });
    if (replacements?.length) {
      replacements.forEach(element => bindCellHover(element));
      autosizeSheetInputs(replacements);
    }
    if (needsFullRender) {
      renderTable();
      return;
    }
    refreshSimilarProductHighlights();
    updateRowCountBadge(visibleRows);
    updateSelectionClasses();
  }

  function appendRenderedRows(rows) {
    const addedRows = (rows || []).filter((row) => rowById(row.id));
    if (!addedRows.length) return;
    const tbody = table.tBodies?.[0];
    if (!tbody || hasActiveViewFilter()) {
      refreshSimilarProductHighlights();
      updateRowCountBadge();
      updateSelectionClasses();
      return;
    }
    const styles = styleMap();
    const html = addedRows
      .map((row) => renderRowHtml(row, state.rows.findIndex((item) => item.id === row.id) + 1, styles))
      .join('');
    tbody.insertAdjacentHTML('beforeend', html);
    const appendedIds = new Set(addedRows.map((row) => row.id));
    const appended = Array.from(tbody.rows).filter(element => appendedIds.has(element.dataset.rowId));
    appended.forEach(element => bindCellHover(element));
    autosizeSheetInputs(appended);
    refreshSimilarProductHighlights();
    updateRowCountBadge();
    updateSelectionClasses();
  }

  function renderTable() {
    if (state.editing) {
      deferRemoteRender([], { full: true });
      return;
    }
    const visibleRows = getVisibleRows();
    if (!visibleRows.some(row => row.id === state.activeCell?.rowId)) {
      const column = colByKey(state.activeCell?.columnKey) || state.columns[0];
      state.activeCell = visibleRows.length && column ? { rowId: visibleRows[0].id, columnKey: column.key } : null;
      state.anchorCell = state.activeCell;
      state.selectionScope = null;
      state.selectedRange = null;
    }
    const styles = styleMap();
    const colgroup = [
      '<col style="width:52px;min-width:52px;max-width:52px">',
      ...state.columns.map((column) => {
        const width = clampColumnWidth(column.width || 160);
        return `<col data-column-key="${esc(column.key)}" style="width:${width}px;min-width:${width}px;max-width:${width}px">`;
      })
    ].join('');
    const head = state.columns.map((column, index) => (
      `<th data-column-key="${esc(column.key)}" style="width:${clampColumnWidth(column.width || 160)}px">
        <span class="column-letter">${columnLetter(index)}</span><span class="column-title">${esc(column.label)}</span>${headerFilterButton(column)}
        <button type="button" class="resize-handle" data-resize-column="${esc(column.key)}" aria-label="Redimensionar ${esc(column.label)}" title="Arraste para ajustar ou clique duas vezes para adequar ao conteúdo"></button>
      </th>`
    )).join('');
    const body = visibleRows
      .map((row) => renderRowHtml(row, state.rows.findIndex((item) => item.id === row.id) + 1, styles))
      .join('');
    table.innerHTML = `<colgroup>${colgroup}</colgroup><thead><tr><th class="corner">#</th>${head}</tr></thead><tbody>${body}</tbody>`;
    refreshSimilarProductHighlights();
    updateRowCountBadge(visibleRows);
    updateSelectionClasses();
    bindCellHover();
    scheduleSheetAutosize();
  }

  function autosizeInput(input) {
    if (!input || !input.isConnected) return;
    input.style.height = 'auto';
    input.style.height = `${Math.max(42, input.scrollHeight)}px`;
  }

  function scheduleAutosizeInput(input) {
    if (!input || input.dataset.autosizeQueued === '1') return;
    input.dataset.autosizeQueued = '1';
    window.requestAnimationFrame(() => {
      input.dataset.autosizeQueued = '';
      autosizeInput(input);
    });
  }

  function autosizeInputs(inputs) {
    // Reset, measure, then write. Alternating the three per cell forces a table layout each time.
    const connected = inputs.filter(input => input.isConnected);
    for (const input of connected) input.style.height = 'auto';
    const heights = connected.map(input => input.value ? Math.max(42, input.scrollHeight) : 42);
    connected.forEach((input, index) => { input.style.height = heights[index] + 'px'; });
  }

  function autosizeSheetInputs(root = table) {
    const roots = Array.isArray(root) ? root : [root];
    autosizeInputs(roots.flatMap(element => Array.from(element.querySelectorAll('.sheet-input'))));
  }

  function autosizeInFrames(inputs, job, done) {
    const batchSize = 240;
    let index = 0;
    const run = () => {
      if (job.cancelled) return;
      autosizeInputs(inputs.slice(index, index + batchSize));
      index += batchSize;
      if (index < inputs.length) window.requestAnimationFrame(run);
      else done();
    };
    run();
  }

  function scheduleColumnAutosize(columnKey) {
    if (!columnKey) {
      scheduleSheetAutosize();
      return;
    }
    const previousJob = state.columnAutosizeJobs.get(columnKey);
    if (previousJob) previousJob.cancelled = true;
    const job = { cancelled: false };
    state.columnAutosizeJobs.set(columnKey, job);
    window.requestAnimationFrame(() => {
      if (job.cancelled) return;
      const inputs = Array.from(table.querySelectorAll(`td.sheet-cell[data-column-key="${columnKey}"] .sheet-input`));
      autosizeInFrames(inputs, job, () => state.columnAutosizeJobs.delete(columnKey));
    });
  }

  function scheduleSheetAutosize(root = table) {
    if (state.sheetAutosizeJob) state.sheetAutosizeJob.cancelled = true;
    const job = { cancelled: false };
    state.sheetAutosizeJob = job;
    window.requestAnimationFrame(() => {
      if (job.cancelled) return;
      const inputs = Array.from((root || table).querySelectorAll('.sheet-input'));
      autosizeInFrames(inputs, job, () => { state.sheetAutosizeJob = null; });
    });
  }

  function bindCellHover(root = table) {
    root.querySelectorAll('td.sheet-cell').forEach((td) => {
      td.addEventListener('mouseenter', () => {
        if (!state.dragging || !state.anchorCell) return;
        setSelection(td.dataset.rowId, td.dataset.columnKey, true);
      });
    });
  }

  function renderPresence() {
    const count = state.presence.length || 1;
    presenceCount.textContent = `${count} pessoa${count === 1 ? '' : 's'} usando`;
    presenceList.innerHTML = state.presence
      .map((item) => {
        const you = item.clientId === clientId ? ' is-you' : '';
        const title = `${presenceTooltip(item)}${item.username ? ` - ${item.username}` : ''}`;
        return `<span class="presence-pill${you}" style="--presence-color:${esc(presenceColor(item))}" title="${esc(title)}">${esc(animalName(item))}</span>`;
      })
      .join('');
    updateRemotePresenceClasses();
  }

  function renderRules() {
    ruleColumn.innerHTML = ruleColumnOptions(ruleColumn.value || 'categoria');
    ruleOperator.innerHTML = ruleOperatorOptions(ruleOperator.value || 'contains');
    rulesList.innerHTML = state.rules.length
      ? state.rules.map((rule) => {
        const columnKey = rule.column_key || rule.columnKey || 'categoria';
        const operator = rule.operator || 'contains';
        const background = rule.background || '#fff7ed';
        return `<div class="rule-row" data-rule-id="${esc(rule.id)}">
          <label>Coluna
            <select data-rule-field="columnKey">${ruleColumnOptions(columnKey)}</select>
          </label>
          <label>Operador
            <select data-rule-field="operator">${ruleOperatorOptions(operator)}</select>
          </label>
          <label>Valor
            <input data-rule-field="value" type="text" value="${esc(rule.value || '')}">
          </label>
          <label>Fundo
            <input data-rule-field="background" type="color" value="${esc(background)}">
          </label>
          <label class="rule-check">
            <input data-rule-field="showTimestamp" type="checkbox" ${(rule.show_timestamp === true || rule.showTimestamp === true) ? 'checked' : ''}>
            <span>Data/hora</span>
          </label>
          <div class="rule-actions">
            <button type="button" class="rule-save" data-rule-save="${esc(rule.id)}">Salvar</button>
            <button type="button" class="rule-delete" data-rule-delete="${esc(rule.id)}">Apagar</button>
          </div>
        </div>`;
      }).join('')
      : '<p class="empty-note">Nenhuma regra criada.</p>';
  }

  function formatDateTime(value) {
    if (!value) return '';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return String(value);
    return new Intl.DateTimeFormat('pt-BR', {
      dateStyle: 'short',
      timeStyle: 'short'
    }).format(date);
  }

  function selectedHistoryTarget() {
    if (!state.activeCell) return null;
    const row = rowById(state.activeCell.rowId);
    const column = colByKey(state.activeCell.columnKey);
    if (!row || !column) return null;
    return { row, column };
  }

  function renderHistoryItems(data) {
    const history = Array.isArray(data.history) ? data.history : [];
    state.cellHistory = history;
    state.cellHistoryTarget = {
      rowId: data.rowId,
      columnKey: data.columnKey,
      canRestore: data.canRestore === true
    };
    if (!history.length) {
      historyList.innerHTML = '<p class="empty-note">Nenhuma alteracao registrada para esta celula.</p>';
      return;
    }
    historyList.innerHTML = history.map((item, index) => {
      const previous = item.previousValue === '' ? '(vazio)' : item.previousValue;
      const current = item.value === '' ? '(vazio)' : item.value;
      const restoreButton = data.canRestore && item.restorable !== false
        ? `<button type="button" data-history-restore="${index}">Restaurar anterior</button>`
        : '';
      const overwrite = item.overwroteRemote ? '<span class="history-flag">ultimo salvamento venceu</span>' : '';
      return `<article class="history-row">
        <div class="history-meta">
          <strong>${esc(item.username || 'Sistema')}</strong>
          <span>${esc(formatDateTime(item.createdAt))}</span>
          ${overwrite}
        </div>
        <div class="history-values">
          <span><b>Antes</b>${esc(previous)}</span>
          <span><b>Depois</b>${esc(current)}</span>
        </div>
        <div class="history-actions">${restoreButton}</div>
      </article>`;
    }).join('');
  }

  async function openCellHistory() {
    const target = selectedHistoryTarget();
    if (!historyDialog || !historyHint || !historyList) return;
    state.cellHistory = [];
    state.cellHistoryTarget = null;
    if (!target) {
      historyHint.textContent = 'Selecione uma celula da grade para consultar o historico.';
      historyList.innerHTML = '<p class="empty-note">Nenhuma celula selecionada.</p>';
      historyDialog.showModal();
      return;
    }
    const rowNumberText = rowNumber(target.row.id) || target.row.position || '?';
    historyHint.textContent = `${target.column.label} - linha ${rowNumberText}`;
    historyList.innerHTML = '<p class="empty-note">Carregando historico...</p>';
    historyDialog.showModal();
    try {
      const data = await api(`/api/cells/${encodeURIComponent(target.row.id)}/${encodeURIComponent(target.column.key)}/history`);
      renderHistoryItems(data);
    } catch (error) {
      historyList.innerHTML = `<p class="empty-note">${esc(error.message || 'Nao foi possivel carregar o historico.')}</p>`;
    }
  }

  async function restoreHistoryItem(index) {
    const item = state.cellHistory[Number(index)];
    const target = state.cellHistoryTarget;
    if (!item || !target?.canRestore) return;
    await setCellValue(target.rowId, target.columnKey, item.previousValue);
    historyDialog?.close();
  }

  async function bootstrap() {
    status('Carregando...', 'busy');
    const data = await api('/api/bootstrap');
    state.quote = data.quote;
    state.columns = data.columns || [];
    state.rows = data.rows || [];
    state.rules = data.rules || [];
    state.styles = data.styles || [];
    state.collapsed = collapsedTail(state.rows, state.styles);
    state.presence = data.presence || [];
    state.lastEventId = Number(data.lastEventId || 0);
    state.snapshotEventId = state.lastEventId;
    state.highestObservedEventId = state.lastEventId;
    if (!state.activeCell && state.rows[0] && state.columns[0]) {
      setSelection(state.rows[0].id, state.columns[0].key);
    }
    renderPresence();
    renderRules();
    renderTable();
    status('Sincronizado');
    socketConnect();
  }

  function applyRemoteCellUpdate(payload) {
    const row = rowById(payload.rowId);
    if (!row) return false;
    const key = cellKey(payload.rowId, payload.columnKey);
    const eventId = Number(payload.eventId || 0);
    if (eventId && eventId <= Math.max(state.snapshotEventId || 0, state.cellEventIds.get(key) || 0)) return false;
    if (state.pendingCellSaves.has(key) || state.pendingBatchCellSaves.has(key) || state.unsavedCellDrafts.has(key)) {
      const pending = state.pendingRemoteCells.get(key);
      if (!pending || Number(pending.eventId || 0) < eventId) state.pendingRemoteCells.set(key, payload);
      deferRemoteRender([payload.rowId]);
      return false;
    }
    if (eventId) state.cellEventIds.set(key, eventId);
    state.collapsed?.delete(payload.rowId);
    if (state.editing && state.editing.rowId === payload.rowId && state.editing.columnKey === payload.columnKey) {
      row.values = { ...(row.values || {}), [payload.columnKey]: payload.value };
      row.version = Math.max(Number(row.version || 0), Number(payload.version || 0));
      row.updatedAt = payload.updatedAt;
      state.conflicts.set(key, {
        currentValue: payload.value,
        attemptedValue: state.editing.input?.value || '',
        updatedAt: payload.updatedAt
      });
      status('Outra pessoa editou esta celula', 'warn');
      markConflictCell(payload.rowId, payload.columnKey);
      deferRemoteRender([payload.rowId]);
      return false;
    }
    row.values = { ...(row.values || {}), [payload.columnKey]: payload.value };
    row.version = Math.max(Number(row.version || 0), Number(payload.version || 0));
    rememberEditedRowInFilteredView(row);
    state.conflicts.delete(key);
    if (state.editing) {
      deferRemoteRender([payload.rowId]);
      updateRenderedCell(payload.rowId, payload.columnKey, payload.value);
      return false;
    }
    return true;
  }

  function applyRemoteCellsUpdate(cells) {
    let needsRender = false;
    const rowIds = new Set();
    (cells || []).forEach((cell) => {
      if (!cell?.rowId || !cell?.columnKey) return;
      if (cell?.rowId && rowById(cell.rowId)) rowIds.add(cell.rowId);
      if (applyRemoteCellUpdate(cell)) {
        needsRender = true;
      }
    });
    applyRemoteCellsUpdate.rowIds = rowIds;
    if (state.editing && rowIds.size) deferRemoteRender(rowIds);
    return needsRender || (state.editing && rowIds.size > 0);
  }

  function applyRemoteRowsAdded(rows, positions = []) {
    if (!Array.isArray(rows) || !rows.length) return false;
    const addedRows = [];
    rows.forEach((row) => {
      if (!state.rows.some((item) => item.id === row.id)) {
        state.rows.push(row);
        addedRows.push(row);
      }
    });
    applyRemoteRowsAdded.addedRows = addedRows;
    const positionsChanged = applyRowPositions(positions);
    if (!addedRows.length) return positionsChanged;
    sortRowsByPosition();
    return true;
  }

  function applyRemoteRowDeleted(rowId) {
    if (!rowId) return false;
    state.collapsed?.delete(rowId);
    if (state.editing?.rowId === rowId) {
      rememberUnsavedDraft(rowId, state.editing.columnKey, state.editing.input.value, state.editing.originalValue);
      updatePendingSaveStatus();
    }
    const before = state.rows.length;
    state.rows = state.rows.filter((row) => row.id !== rowId);
    if (state.activeCell?.rowId === rowId) {
      state.activeCell = null;
      state.anchorCell = null;
      state.selectedRange = null;
    }
    return state.rows.length !== before;
  }

  function applyRemoteStyleUpdated(style) {
    if (!style?.styleKey) return false;
    if (style.rowId) state.collapsed?.delete(style.rowId);
    state.styles = state.styles.filter((item) => item.styleKey !== style.styleKey);
    state.styles.push(style);
    return true;
  }

  function applyRemoteStylesUpdated(styles) {
    let changed = false;
    (styles || []).forEach((style) => {
      if (applyRemoteStyleUpdated(style)) changed = true;
    });
    return changed;
  }

  function applyRemoteStyleDeleted(styleKey) {
    if (!styleKey) return false;
    const before = state.styles.length;
    state.styles = state.styles.filter((item) => item.styleKey !== styleKey);
    return state.styles.length !== before;
  }

  function applyRemoteStylesDeleted(styleKeys) {
    const keys = new Set((styleKeys || []).filter(Boolean));
    if (!keys.size) return false;
    const before = state.styles.length;
    state.styles = state.styles.filter((item) => !keys.has(item.styleKey));
    return state.styles.length !== before;
  }

  function rowsForStyleChanges(styles = [], styleKeys = []) {
    const rowIds = new Set();
    let needsFullRender = false;
    styles.forEach((style) => {
      if (style?.scope === 'cell' || style?.scope === 'row') {
        if (style.rowId) rowIds.add(style.rowId);
        return;
      }
      needsFullRender = true;
    });
    styleKeys.forEach((styleKey) => {
      const [scope, rowId] = String(styleKey || '').split(':');
      if (scope === 'cell' || scope === 'row') {
        if (rowId) rowIds.add(rowId);
        return;
      }
      needsFullRender = true;
    });
    return { rowIds, needsFullRender };
  }

  function applyRemoteRuleChange(payload) {
    const mode = payload.mode || '';
    const rule = Array.isArray(payload.rules) ? payload.rules[0] : payload.rule;
    if ((mode === 'created' || mode === 'updated') && rule?.id) {
      state.rules = state.rules.filter((item) => String(item.id) !== String(rule.id));
      state.rules.push(rule);
      renderRules();
      return true;
    }
    if (mode === 'deleted' && payload.id) {
      state.rules = state.rules.filter((item) => String(item.id) !== String(payload.id));
      renderRules();
      return true;
    }
    return false;
  }

  function applyDeltaEvents(events) {
    let needsRender = false;
    let needsFullRender = false;
    const changedRowIds = new Set();
    for (const event of events || []) {
      rememberEventId(event.id);
      if (event.clientId === clientId) continue;
      const payload = event.payload || {};
      if (event.type === 'cell_updated') {
        const cellChanged = applyRemoteCellUpdate({ ...payload, eventId: event.id, clientId: event.clientId });
        const styleChanged = applyRemoteStylesDeleted(payload.clearedStyleKeys || []);
        if (cellChanged || styleChanged) {
          needsRender = true;
          changedRowIds.add(payload.rowId);
        }
      } else if (event.type === 'cells_batch_updated') {
        const cellsChanged = applyRemoteCellsUpdate((payload.cells || []).map((cell) => ({ ...cell, eventId: event.id })));
        const stylesChanged = applyRemoteStylesDeleted(payload.clearedStyleKeys || []);
        if (cellsChanged || stylesChanged) {
          needsRender = true;
          (applyRemoteCellsUpdate.rowIds || new Set()).forEach((rowId) => changedRowIds.add(rowId));
          rowsForStyleChanges([], payload.clearedStyleKeys || []).rowIds.forEach((rowId) => changedRowIds.add(rowId));
        }
      } else if (event.type === 'rows_added' || event.type === 'rows_inserted') {
        if (applyRemoteRowsAdded(payload.rows || [], payload.positions || [])) needsFullRender = true;
      } else if (event.type === 'row_deleted') {
        if (applyRemoteRowDeleted(payload.rowId || event.rowId)) needsFullRender = true;
      } else if (event.type === 'style_updated') {
        if (applyRemoteStyleUpdated(payload.style)) {
          const styleRows = rowsForStyleChanges([payload.style]);
          if (styleRows.needsFullRender) needsFullRender = true;
          styleRows.rowIds.forEach((rowId) => changedRowIds.add(rowId));
          needsRender = true;
        }
      } else if (event.type === 'styles_batch_updated') {
        if (applyRemoteStylesUpdated(payload.styles || [])) {
          const styleRows = rowsForStyleChanges(payload.styles || []);
          if (styleRows.needsFullRender) needsFullRender = true;
          styleRows.rowIds.forEach((rowId) => changedRowIds.add(rowId));
          needsRender = true;
        }
      } else if (event.type === 'style_deleted') {
        if (applyRemoteStyleDeleted(payload.styleKey)) {
          const styleRows = rowsForStyleChanges([], [payload.styleKey]);
          if (styleRows.needsFullRender) needsFullRender = true;
          styleRows.rowIds.forEach((rowId) => changedRowIds.add(rowId));
          needsRender = true;
        }
      } else if (event.type === 'styles_batch_deleted') {
        if (applyRemoteStylesDeleted(payload.styleKeys || [])) {
          const styleRows = rowsForStyleChanges([], payload.styleKeys || []);
          if (styleRows.needsFullRender) needsFullRender = true;
          styleRows.rowIds.forEach((rowId) => changedRowIds.add(rowId));
          needsRender = true;
        }
      } else if (event.type === 'rule_created' || event.type === 'rule_updated') {
        if (applyRemoteRuleChange({ mode: event.type === 'rule_created' ? 'created' : 'updated', rules: [payload.rule] })) needsFullRender = true;
      } else if (event.type === 'rule_deleted') {
        if (applyRemoteRuleChange({ mode: 'deleted', id: payload.id })) needsFullRender = true;
      } else if (event.type.startsWith('encomenda_reminder_')) {
        continue;
      } else if (event.type.startsWith('column_')) {
        if (!applyRemoteColumnChange({ ...payload, type: event.type })) return false;
      } else if (event.type === 'backup_created' || event.type === 'google_sheets_exported') {
        continue;
      } else {
        return false;
      }
    }
    needsRender = needsRender || needsFullRender;
    if (needsRender) {
      if (state.editing) {
        deferRemoteRender(changedRowIds, { full: needsFullRender });
      } else if (needsFullRender) {
        renderTable();
      } else {
        refreshRenderedRows(changedRowIds);
      }
    }
    return true;
  }

  function invalidateTabSession() {
    if (state.sessionInvalid) return;
    state.sessionInvalid = true;
    const editing = state.editing;
    if (editing?.input) {
      clearEditAutosaveTimer(editing);
      if (hasDirtyActiveEdit(editing)) {
        rememberUnsavedDraft(editing.rowId, editing.columnKey, editing.input.value, editing.originalValue);
      }
      editing.input.readOnly = true;
    }
    for (const timer of ['heartbeatTimer', 'refreshTimer', 'sessionCheckTimer']) {
      if (state[timer]) window.clearInterval(state[timer]);
      state[timer] = null;
    }
    state.socket?.removeAllListeners();
    state.socket?.disconnect();
    state.socket = null;
    updateDraftRecoveryPanel();
    const dialog = document.createElement('dialog');
    const message = document.createElement('p');
    message.textContent = 'A sessão mudou ou expirou. Confira a conta na Home e abra a Cotação novamente. Se houver rascunhos, copie-os antes de fechar esta aba.';
    dialog.appendChild(message);
    let recovery = document.getElementById('draftRecoveryPanel');
    if (!recovery) {
      recovery = document.createElement('details');
      recovery.id = 'draftRecoveryPanel';
      recovery.open = true;
      const summary = document.createElement('summary');
      summary.textContent = 'Rascunhos nao salvos. Selecione o texto para recuperar.';
      recovery.appendChild(summary);
    }
    dialog.appendChild(recovery);
    const link = document.createElement('a');
    link.href = '/';
    link.target = '_blank';
    link.rel = 'noopener';
    link.textContent = 'Abrir a Home em outra aba';
    dialog.appendChild(link);
    dialog.addEventListener('cancel', (event) => event.preventDefault());
    document.body.appendChild(dialog);
    updateDraftRecoveryPanel();
    dialog.showModal();
    status('Sessao alterada. Rascunhos preservados nesta aba.', 'error');
  }

  async function checkTabSession() {
    if (state.sessionInvalid) return false;
    if (state.sessionCheckInFlight) return state.sessionCheckInFlight;
    state.sessionCheckInFlight = (async () => {
      const controller = new AbortController();
      const timeout = window.setTimeout(() => controller.abort(), 5000);
      try {
        const response = await fetch(`${basePath}/api/session`, {
          cache: 'no-store', credentials: 'same-origin', signal: controller.signal,
          headers: { Accept: 'application/json', 'X-CSRF-Token': csrf }
        });
        if (response.status === 401 || response.status === 403) {
          invalidateTabSession();
          return false;
        }
        if (!response.ok) return false;
        const data = await response.json();
        if (!data.ok || Number(data.userId) !== Number(config.user?.id) || data.csrfValid !== true) {
          invalidateTabSession();
          return false;
        }
        return true;
      } catch {
        return false;
      } finally {
        window.clearTimeout(timeout);
        state.sessionCheckInFlight = null;
      }
    })();
    return state.sessionCheckInFlight;
  }

  function socketConnect() {
    if (state.sessionInvalid || state.socket || !state.quote?.id) return;
    if (!state.sessionCheckTimer) {
      const resume = async (event) => {
        if (document.visibilityState !== 'visible' || !await checkTabSession()) return;
        // A server disconnect disables Socket.IO's automatic retry. Use only a verified session.
        const socket = state.socket;
        if (socket?.disconnected && !socket.active && !state.sessionInvalid) socket.connect();
        if (event?.type === 'visibilitychange' && !state.sessionInvalid) {
          updatePresence();
          if (!state.editing && !hasPendingSaves()) syncEvents().catch(console.error);
        }
      };
      state.sessionCheckTimer = window.setInterval(resume, 30000);
      document.addEventListener('visibilitychange', resume);
      window.addEventListener('focus', resume);
      window.addEventListener('online', resume);
    }
    if (!window.io) return;
    const socket = window.io({ path: `${basePath}/socket.io` });
    state.socket = socket;
    socket.on('connect', () => {
      socket.emit('join', { quoteId: state.quote.id, clientId });
      updatePresence(false);
      status('Sincronizado');
      if (state.connectedOnce && !state.editing && !hasPendingSaves()) {
        syncEvents().catch(console.error);
      }
      state.connectedOnce = true;
      if (!state.heartbeatTimer) {
        state.heartbeatTimer = window.setInterval(() => updatePresence(), 10000);
      }
      if (!state.refreshTimer) {
        state.refreshTimer = window.setInterval(() => {
          if (!state.editing && !hasPendingSaves() && document.visibilityState === 'visible') {
            syncEvents().catch(console.error);
          }
        }, 60000);
      }
    });
    socket.on('disconnect', () => {
      status('Reconectando...', 'busy');
    });
    socket.on('connect_error', () => {
      status('Reconectando...', 'busy');
      void checkTabSession();
    });
    socket.on('presence:update', (presence) => {
      state.presence = Array.isArray(presence) ? presence : [];
      renderPresence();
    });
    socket.on('cell:update', (payload) => {
      rememberEventId(payload.eventId);
      if (payload.clientId === clientId) return;
      const cellChanged = applyRemoteCellUpdate(payload);
      const styleChanged = applyRemoteStylesDeleted(payload.clearedStyleKeys || []);
      if ((cellChanged || styleChanged) && !state.editing) refreshRenderedRows(new Set([payload.rowId]));
    });
    socket.on('cells:update', (payload) => {
      rememberEventId(payload.eventId);
      if (payload.clientId === clientId) return;
      const cellsChanged = applyRemoteCellsUpdate((payload.cells || []).map((cell) => ({ ...cell, eventId: payload.eventId })));
      const stylesChanged = applyRemoteStylesDeleted(payload.clearedStyleKeys || []);
      if ((cellsChanged || stylesChanged) && !state.editing) {
        const rowIds = new Set(applyRemoteCellsUpdate.rowIds || []);
        rowsForStyleChanges([], payload.clearedStyleKeys || []).rowIds.forEach((rowId) => rowIds.add(rowId));
        refreshRenderedRows(rowIds);
      }
    });
    socket.on('rows:added', (payload) => {
      rememberEventId(payload.eventId);
      if (payload.clientId === clientId) return;
      if (applyRemoteRowsAdded(payload.rows, payload.positions || [])) {
        if (payload.mode === 'insert') renderTable();
        else appendRenderedRows(applyRemoteRowsAdded.addedRows || payload.rows);
      }
    });
    socket.on('row:deleted', (payload) => {
      rememberEventId(payload.eventId);
      if (applyRemoteRowDeleted(payload.rowId)) renderTable();
    });
    socket.on('columns:changed', (payload = {}) => {
      rememberEventId(payload.eventId);
      if (payload.clientId === clientId) return;
      if (!applyRemoteColumnChange(payload)) reloadSheet();
    });
    socket.on('column:resized', (payload = {}) => {
      rememberEventId(payload.eventId);
      if (payload.clientId === clientId) return;
      applyRemoteColumnChange({ ...payload, type: 'column_resized' });
    });
    socket.on('rules:update', (payload = {}) => {
      rememberEventId(payload.eventId);
      if (!applyRemoteRuleChange(payload)) reloadSheet();
      else renderTable();
    });
    socket.on('sheet:reload', (payload = {}) => {
      rememberEventId(payload.eventId);
      reloadSheet();
    });
    socket.on('style:update', (payload) => {
      rememberEventId(payload.eventId);
      if (payload.clientId === clientId) return;
      if (applyRemoteStyleUpdated(payload.style)) {
        const affected = rowsForStyleChanges([payload.style]);
        if (affected.needsFullRender) renderTable();
        else refreshRenderedRows(affected.rowIds);
      }
    });
    socket.on('styles:update', (payload) => {
      rememberEventId(payload.eventId);
      if (payload.clientId === clientId) return;
      if (applyRemoteStylesUpdated(payload.styles || [])) {
        const affected = rowsForStyleChanges(payload.styles || []);
        if (affected.needsFullRender) renderTable();
        else refreshRenderedRows(affected.rowIds);
      }
    });
    socket.on('style:delete', (payload) => {
      rememberEventId(payload.eventId);
      if (payload.clientId === clientId) return;
      if (applyRemoteStyleDeleted(payload.styleKey)) {
        const affected = rowsForStyleChanges([], [payload.styleKey]);
        if (affected.needsFullRender) renderTable();
        else refreshRenderedRows(affected.rowIds);
      }
    });
    socket.on('styles:delete', (payload) => {
      rememberEventId(payload.eventId);
      if (payload.clientId === clientId) return;
      if (applyRemoteStylesDeleted(payload.styleKeys || [])) {
        const affected = rowsForStyleChanges([], payload.styleKeys || []);
        if (affected.needsFullRender) renderTable();
        else refreshRenderedRows(affected.rowIds);
      }
    });
  }

  async function reloadSheet() {
    if (state.editing || hasUnsavedWork() || state.snapshotInFlight) {
      state.snapshotPending = true;
      return false;
    }
    const mutationVersion = state.localMutationVersion;
    const observedEventId = state.highestObservedEventId;
    state.snapshotInFlight = true;
    let data;
    try {
      data = await api('/api/bootstrap');
    } finally {
      state.snapshotInFlight = false;
    }
    if (state.editing || hasUnsavedWork() || mutationVersion !== state.localMutationVersion
      || observedEventId !== state.highestObservedEventId) {
      state.snapshotPending = true;
      return false;
    }
    state.columns = data.columns || [];
    state.rows = data.rows || [];
    state.rules = data.rules || [];
    state.styles = data.styles || [];
    state.presence = data.presence || [];
    state.lastEventId = Number(data.lastEventId || 0);
    state.snapshotEventId = state.lastEventId;
    state.highestObservedEventId = Math.max(state.highestObservedEventId, state.lastEventId);
    state.cellEventIds.clear();
    state.collapsed = collapsedTail(state.rows, state.styles, state.activeCell?.rowId);
    state.snapshotPending = false;
    renderPresence();
    renderRules();
    renderTable();
    updatePendingSaveStatus();
  }

  async function syncEvents(options = {}) {
    const fallback = options.fallback !== false;
    if (!state.quote?.id || state.deltaInFlight) return false;
    if (state.snapshotPending && !state.editing && !hasUnsavedWork()) return reloadSheet();
    if (!state.lastEventId) {
      if (fallback) await reloadSheet();
      return false;
    }
    state.deltaInFlight = true;
    try {
      const data = await api(`/api/events?after=${encodeURIComponent(state.lastEventId)}`);
      if (data.requiresSnapshot) {
        if (fallback) await reloadSheet();
        return true;
      }
      const applied = applyDeltaEvents(data.events || []);
      if (!applied) {
        if (fallback) await reloadSheet();
        return true;
      }
      state.lastEventId = Math.max(state.lastEventId, Number(data.latestEventId || 0));
      rememberEventId(state.lastEventId);
      state.lastDeltaAt = new Date().toISOString();
      return true;
    } catch (error) {
      console.warn('[cotacao] delta sync failed', error);
      if (fallback) await reloadSheet();
      return false;
    } finally {
      state.deltaInFlight = false;
    }
  }

  function updatePresence(editing = Boolean(state.editing)) {
    if (!state.socket?.connected || !state.quote?.id) return;
    state.socket.emit('presence:update', {
      rowId: state.activeCell?.rowId || null,
      columnKey: state.activeCell?.columnKey || null,
      filter: {
        search: state.search,
        produto: state.filters.produto ? Array.from(state.filters.produto) : null,
        categoria: state.filters.categoria ? Array.from(state.filters.categoria) : null,
        ganhador: state.filters[WINNER_KEY] ? Array.from(state.filters[WINNER_KEY]) : null,
        colors: Object.fromEntries(FILTERABLE_KEYS.map((key) => [key, state.colorFilters[key] ? Array.from(state.colorFilters[key]) : null]))
      },
      editing
    });
  }

  function updateDraftRetryControl() {
    let button = document.getElementById('retryCellSaves');
    if (!button && state.unsavedCellDrafts.size) {
      button = document.createElement('button');
      button.id = 'retryCellSaves';
      button.type = 'button';
      button.textContent = 'Tentar salvar novamente';
      button.addEventListener('click', () => retryUnsavedDrafts().catch(console.error));
      saveStatus.parentNode?.insertBefore(button, saveStatus.nextSibling);
    }
    if (button) {
      button.hidden = state.unsavedCellDrafts.size === 0;
      button.disabled = hasPendingSaves();
    }
    updateDraftRecoveryPanel();
  }

  function updateDraftRecoveryPanel() {
    let panel = document.getElementById('draftRecoveryPanel');
    if (!panel && state.unsavedCellDrafts.size) {
      panel = document.createElement('details');
      panel.id = 'draftRecoveryPanel';
      panel.open = true;
      const summary = document.createElement('summary');
      summary.textContent = 'Rascunhos nao salvos. Selecione o texto para recuperar.';
      panel.appendChild(summary);
      sheetWrap.before(panel);
    }
    if (!panel) return;
    panel.hidden = state.unsavedCellDrafts.size === 0;
    state.draftRecoveryItems.forEach((item, key) => {
      if (!state.unsavedCellDrafts.has(key)) {
        item.container.remove();
        state.draftRecoveryItems.delete(key);
      }
    });
    state.unsavedCellDrafts.forEach((draft, key) => {
      let item = state.draftRecoveryItems.get(key);
      if (!item) {
        const container = document.createElement('div');
        const label = document.createElement('label');
        const title = document.createElement('span');
        title.textContent = `${draft.name} / ${draft.columnLabel} / ${draft.rowId}`;
        const output = document.createElement('textarea');
        output.readOnly = true;
        output.rows = 3;
        output.setAttribute('aria-label', `Rascunho de ${draft.columnLabel} em ${draft.name}`);
        label.appendChild(title);
        label.appendChild(output);
        const discard = document.createElement('button');
        discard.type = 'button';
        discard.textContent = 'Descartar rascunho';
        discard.addEventListener('click', () => discardUnsavedDraft(key));
        container.appendChild(label);
        container.appendChild(discard);
        panel.appendChild(container);
        item = { container, output, discard };
        state.draftRecoveryItems.set(key, item);
      }
      if (item.output.value !== draft.value) item.output.value = draft.value;
      item.discard.disabled = hasPendingSaves();
    });
  }

  function discardUnsavedDraft(key) {
    const draft = state.unsavedCellDrafts.get(key);
    if (!draft || hasPendingSaves() || !window.confirm('Descartar este rascunho nao salvo? Copie o texto antes de continuar.')) return;
    state.unsavedCellDrafts.delete(key);
    state.snapshotPending = true;
    if (state.editing?.rowId === draft.rowId && state.editing.columnKey === draft.columnKey) cancelEdit();
    const remote = state.pendingRemoteCells.get(key);
    if (remote) {
      state.pendingRemoteCells.delete(key);
      if (applyRemoteCellUpdate(remote)) refreshRenderedRows(new Set([draft.rowId]));
    }
    updatePendingSaveStatus();
    flushDeferredRemoteRender();
  }

  function rememberUnsavedDraft(rowId, columnKey, value, expectedValue) {
    const key = cellKey(rowId, columnKey);
    const previous = state.unsavedCellDrafts.get(key);
    state.unsavedCellDrafts.set(key, {
      rowId, columnKey, value: String(value ?? ''),
      name: previous?.name || rowById(rowId)?.values?.produto || `Linha ${rowId}`,
      columnLabel: previous?.columnLabel || colByKey(columnKey)?.label || columnKey,
      expectedValue: previous?.expectedValue ?? expectedValue
    });
  }

  async function retryUnsavedDrafts() {
    if (hasPendingSaves()) return;
    for (const key of Array.from(state.unsavedCellDrafts.keys())) {
      const draft = state.unsavedCellDrafts.get(key);
      if (!draft) continue;
      if (!rowById(draft.rowId) || !colByKey(draft.columnKey)) {
        status('Rascunho preservado. A linha ou coluna foi removida.', 'error');
        continue;
      }
      const editing = state.editing;
      const value = editing?.rowId === draft.rowId && editing.columnKey === draft.columnKey
        ? editing.input.value : draft.value;
      await setCellValue(draft.rowId, draft.columnKey, value, { expectedValue: draft.expectedValue });
    }
    updatePendingSaveStatus();
    flushDeferredRemoteRender();
  }

  function updatePendingSaveStatus() {
    updateDraftRetryControl();
    const pending = state.pendingCellSaves.size + state.pendingBatchSaves;
    if (pending > 0) {
      status(pending === 1 ? 'Salvando...' : 'Salvando alteracoes...', 'busy');
      return;
    }
    if (state.unsavedCellDrafts.size) {
      status(`${state.unsavedCellDrafts.size} alteracao(oes) nao salva(s). Tente novamente.`, 'error');
      return;
    }
    if (state.snapshotPending || state.snapshotInFlight) {
      status('Conferindo dados confirmados...', 'busy');
      return;
    }
    if (hasDirtyActiveEdit()) {
      if (saveStatus.dataset.mode !== 'error' && saveStatus.dataset.mode !== 'warn') {
        status('Alteracoes nao salvas', 'unsaved');
      }
      return;
    }
    if (saveStatus.dataset.mode !== 'error' && saveStatus.dataset.mode !== 'warn') {
      status('Sincronizado');
    }
  }

  function hasPendingSaves() {
    return state.pendingCellSaves.size > 0 || state.pendingBatchSaves > 0;
  }

  function activeEditPersistedValue(editing = state.editing) {
    if (!editing) return '';
    const row = rowById(editing.rowId);
    if (!row) return String(editing.originalValue ?? '');
    return String(row.values?.[editing.columnKey] ?? '');
  }

  function hasDirtyActiveEdit(editing = state.editing) {
    if (!editing?.input) return false;
    return String(editing.input.value ?? '') !== activeEditPersistedValue(editing);
  }

  function hasUnsavedWork() {
    return hasPendingSaves() || hasDirtyActiveEdit() || state.unsavedCellDrafts.size > 0;
  }

  function clearEditAutosaveTimer(editing = state.editing) {
    if (!editing?.autosaveTimer) return;
    window.clearTimeout(editing.autosaveTimer);
    editing.autosaveTimer = null;
  }

  function scheduleActiveEditAutosave(editing = state.editing) {
    if (!editing?.input) return;
    clearEditAutosaveTimer(editing);
    editing.autosaveTimer = window.setTimeout(() => {
      flushActiveEditAutosave().catch(console.error);
    }, ACTIVE_EDIT_AUTOSAVE_DELAY_MS);
  }

  function markActiveEditDirty(input) {
    const editing = state.editing;
    if (!editing || editing.input !== input) return;
    state.localMutationVersion += 1;
    const key = cellKey(editing.rowId, editing.columnKey);
    state.localCellRevisions.set(key, (state.localCellRevisions.get(key) || 0) + 1);
    if (!hasDirtyActiveEdit(editing)) {
      clearEditAutosaveTimer(editing);
      updatePendingSaveStatus();
      return;
    }
    if (!hasPendingSaves()) {
      status('Alteracoes nao salvas', 'unsaved');
    }
    scheduleActiveEditAutosave(editing);
  }

  async function flushActiveEditAutosave() {
    const editing = state.editing;
    if (!editing?.input) return false;
    clearEditAutosaveTimer(editing);
    const row = rowById(editing.rowId);
    const column = colByKey(editing.columnKey);
    if (!row || !column || column.options?.computed === true) return false;
    const value = String(editing.input.value ?? '');
    if (value === activeEditPersistedValue(editing)) {
      updatePendingSaveStatus();
      return false;
    }
    const saveOptions = { render: false };
    if (state.conflicts.has(cellKey(editing.rowId, editing.columnKey))) {
      saveOptions.expectedValue = editing.originalValue;
    }
    const saveTask = setCellValue(editing.rowId, editing.columnKey, value, saveOptions);
    editing.autosaveTask = saveTask;
    try {
      await saveTask;
      deferRemoteRender([editing.rowId]);
      if (!state.editing) flushDeferredRemoteRender();
      if (state.editing === editing) {
        editing.originalValue = value;
      }
      return true;
    } catch (error) {
      console.error(error);
      return false;
    } finally {
      if (state.editing === editing && editing.autosaveTask === saveTask) {
        editing.autosaveTask = null;
      }
      updatePendingSaveStatus();
    }
  }

  function deferRemoteRender(rowIds = [], options = {}) {
    Array.from(rowIds || []).forEach((rowId) => {
      if (rowId) state.deferredRemoteRowIds.add(rowId);
    });
    if (options.full === true) {
      state.deferredRemoteFullRender = true;
    }
  }

  function clearDeferredRemoteRender() {
    state.deferredRemoteRowIds.clear();
    state.deferredRemoteFullRender = false;
  }

  function flushDeferredRemoteRender() {
    if (state.editing) return;
    if (state.snapshotPending && !hasUnsavedWork()) {
      reloadSheet().catch(console.error);
      return;
    }
    if (state.deferredRemoteFullRender) {
      clearDeferredRemoteRender();
      renderTable();
      return;
    }
    const rowIds = new Set(state.deferredRemoteRowIds);
    clearDeferredRemoteRender();
    if (rowIds.size) refreshRenderedRows(rowIds);
  }

  function applyLocalCellValue(row, columnKey, value, options = {}) {
    const key = cellKey(row.id, columnKey);
    const draft = state.unsavedCellDrafts.get(key);
    if (draft) draft.value = String(value ?? '');
    state.localCellRevisions.set(key, (state.localCellRevisions.get(key) || 0) + 1);
    state.localMutationVersion += 1;
    row.values = { ...(row.values || {}), [columnKey]: value };
    state.conflicts.delete(cellKey(row.id, columnKey));
    rememberEditedRowInFilteredView(row);
    if (options.render !== false) refreshRenderedRow(row.id);
  }

  async function setCellValue(rowId, columnKey, value, options = {}) {
    const key = cellKey(rowId, columnKey);
    const draftAtIntent = state.unsavedCellDrafts.get(key);
    const column = colByKey(columnKey);
    if (column?.options?.computed === true) return;
    let row = rowById(rowId);
    if (!row || !column) {
      if (!state.unsavedCellDrafts.has(key) || state.unsavedCellDrafts.get(key) === draftAtIntent) {
        rememberUnsavedDraft(rowId, columnKey, value, options.expectedValue);
      }
      updatePendingSaveStatus();
      throw new Error('Linha ou coluna removida. Rascunho preservado.');
    }
    let pendingSameCell = state.pendingCellSaves.get(key) || state.pendingBatchCellSaves.get(key);
    while (pendingSameCell) {
      await pendingSameCell.catch(() => {});
      row = rowById(rowId);
      if (!row || !colByKey(columnKey)) {
        if (!state.unsavedCellDrafts.has(key) || state.unsavedCellDrafts.get(key) === draftAtIntent) {
          rememberUnsavedDraft(rowId, columnKey, value, options.expectedValue);
        }
        updatePendingSaveStatus();
        throw new Error('Linha ou coluna removida. Rascunho preservado.');
      }
      pendingSameCell = state.pendingCellSaves.get(key) || state.pendingBatchCellSaves.get(key);
    }
    const before = String(row.values?.[columnKey] ?? '');
    const after = String(value ?? '');
    if (before === after && !state.unsavedCellDrafts.has(key)) return;
    const expectedValue = Object.hasOwn(options, 'expectedValue')
      ? String(options.expectedValue ?? '')
      : before;
    applyLocalCellValue(row, columnKey, after, { render: options.render !== false });
    const draftAtSend = state.unsavedCellDrafts.get(key);
    status('Salvando...', 'busy');
    const saveTask = (async () => {
      const data = await api('/api/cells', {
        method: 'PATCH',
        body: JSON.stringify({ rowId, columnKey, value: after, expectedValue, clientId })
      });
      const currentRow = rowById(rowId);
      if (currentRow) {
        if (Number(data.version || 0) >= Number(currentRow.version || 0)) {
          currentRow.version = data.version;
          currentRow.updatedAt = data.updatedAt;
        }
        state.conflicts.delete(key);
      }
      if (Number(data.eventId || 0)) state.cellEventIds.set(key, Math.max(state.cellEventIds.get(key) || 0, Number(data.eventId)));
      if (currentRow && colByKey(columnKey)
        && state.unsavedCellDrafts.get(key) === draftAtSend) state.unsavedCellDrafts.delete(key);
      const clearedStyles = historyStylesForTargets(styleTargetsFromKeys(data.clearedStyleKeys || []));
      if (applyRemoteStylesDeleted(data.clearedStyleKeys || []) && currentRow) {
        refreshRenderedRows(new Set([rowId]));
      }
      rememberEventId(data.eventId);
      if (options.history !== false && (before !== after || clearedStyles.length)) {
        pushHistory({ type: 'cell', rowId, columnKey, before, after, clearedStyles });
      }
      rememberCellValueAction(after, options);
      return data;
    })();
    state.pendingCellSaves.set(key, saveTask);
    state.pendingCommit = saveTask;
    updatePendingSaveStatus();
    try {
      const saved = await saveTask;
      if (saved?.overwroteRemote === true) {
        status('Ultimo salvamento venceu outra alteracao. Historico guardou o valor anterior.', 'warn');
      } else if (!hasDirtyActiveEdit()) {
        status('Sincronizado');
      }
    } catch (error) {
      const currentRow = rowById(rowId);
      if (!state.unsavedCellDrafts.has(key) || state.unsavedCellDrafts.get(key) === draftAtSend) {
        if (currentRow) {
          const editing = state.editing;
          const draftValue = editing?.rowId === rowId && editing.columnKey === columnKey
            ? editing.input.value : currentRow.values?.[columnKey] ?? after;
          rememberUnsavedDraft(rowId, columnKey, draftValue, expectedValue);
        } else {
          rememberUnsavedDraft(rowId, columnKey, after, expectedValue);
        }
      }
      if (error.status === 409 && error.data?.conflict) {
        state.conflicts.set(cellKey(rowId, columnKey), error.data.conflict);
        status('Conflito visual nesta celula', 'warn');
        markConflictCell(rowId, columnKey);
        throw error;
      }
      status(error.message || 'Erro ao salvar', 'error');
      throw error;
    } finally {
      if (state.pendingCellSaves.get(key) === saveTask) {
        state.pendingCellSaves.delete(key);
      }
      if (state.pendingCommit === saveTask) {
        state.pendingCommit = null;
      }
      const remote = state.pendingRemoteCells.get(key);
      if (remote && !state.unsavedCellDrafts.has(key)) {
        state.pendingRemoteCells.delete(key);
        if (applyRemoteCellUpdate(remote)) refreshRenderedRows(new Set([rowId]));
      }
      updatePendingSaveStatus();
      if (state.snapshotPending && !state.editing && !hasUnsavedWork()) flushDeferredRemoteRender();
    }
  }

  async function saveCellsBatch(changes, options = {}) {
    const unique = new Map();
    changes.forEach((change) => {
      if (!change?.rowId || !change?.columnKey) return;
      unique.set(cellKey(change.rowId, change.columnKey), change);
    });
    let pendingSameCells = Array.from(unique.keys())
      .map((key) => state.pendingCellSaves.get(key) || state.pendingBatchCellSaves.get(key))
      .filter(Boolean);
    while (pendingSameCells.length) {
      await Promise.allSettled(pendingSameCells);
      pendingSameCells = Array.from(unique.keys())
        .map((key) => state.pendingCellSaves.get(key) || state.pendingBatchCellSaves.get(key))
        .filter(Boolean);
    }
    const prepared = Array.from(unique.values()).map((change) => {
      const column = colByKey(change.columnKey);
      const row = rowById(change.rowId);
      if (!row || !column) {
        rememberUnsavedDraft(change.rowId, change.columnKey, change.value, change.before);
        updatePendingSaveStatus();
        throw new Error('Linha ou coluna removida. Rascunho do lote preservado.');
      }
      if (column.options?.computed === true) return null;
      const before = String(row.values?.[change.columnKey] ?? '');
      const after = String(change.value ?? '');
      if (before === after && !state.unsavedCellDrafts.has(cellKey(change.rowId, change.columnKey))) return null;
      return {
        rowId: change.rowId,
        columnKey: change.columnKey,
        value: after,
        expectedValue: before,
        before,
        after,
        revision: state.localCellRevisions.get(cellKey(change.rowId, change.columnKey)) || 0
      };
    }).filter(Boolean);
    if (!prepared.length) return;
    if (prepared.length > 1000) {
      let confirmed = 0;
      state.pendingBatchSaves += 1;
      try {
        while (confirmed < prepared.length) {
          const chunk = prepared.slice(confirmed, confirmed + 1000);
          await saveCellsBatch(chunk, options);
          confirmed += chunk.length;
        }
      } catch (error) {
        const confirmedKeys = new Set(error.confirmedCellKeys || []);
        prepared.slice(confirmed).forEach((change) => {
          const key = cellKey(change.rowId, change.columnKey);
          if (confirmedKeys.has(key)) return;
          if ((state.localCellRevisions.get(key) || 0) !== change.revision) return;
          rememberUnsavedDraft(change.rowId, change.columnKey, change.after, change.before);
        });
        updatePendingSaveStatus();
        throw error;
      } finally {
        state.pendingBatchSaves = Math.max(0, state.pendingBatchSaves - 1);
        updatePendingSaveStatus();
      }
      return;
    }
    const affectedRowIds = new Set(prepared.map((change) => change.rowId));
    const acknowledged = new Set();
    const optimistic = options.optimistic === true;
    if (optimistic) {
      prepared.forEach((change) => {
        const row = rowById(change.rowId);
        if (row) applyLocalCellValue(row, change.columnKey, change.after, { render: false });
      });
      refreshRenderedRows(affectedRowIds);
    }
    prepared.forEach((change) => {
      if (state.unsavedCellDrafts.has(cellKey(change.rowId, change.columnKey))) {
        rememberUnsavedDraft(change.rowId, change.columnKey, change.after, change.before);
      }
      change.revision = state.localCellRevisions.get(cellKey(change.rowId, change.columnKey)) || 0;
      change.draftAtSend = state.unsavedCellDrafts.get(cellKey(change.rowId, change.columnKey));
    });
    state.pendingBatchSaves += 1;
    updatePendingSaveStatus();
    status('Salvando lote...', 'busy');
    let batchTask = null;
    try {
      batchTask = api('/api/cells/batch', {
        method: 'PATCH',
        body: JSON.stringify({
          changes: prepared.map(({ rowId, columnKey, value, expectedValue }) => ({ rowId, columnKey, value, expectedValue })),
          clientId
        })
      });
      prepared.forEach((change) => state.pendingBatchCellSaves.set(cellKey(change.rowId, change.columnKey), batchTask));
      const data = await batchTask;
      const clearedStyles = historyStylesForTargets(styleTargetsFromKeys(data.clearedStyleKeys || []));
      applyRemoteStylesDeleted(data.clearedStyleKeys || []);
      const preparedByKey = new Map(prepared.map(item => [cellKey(item.rowId, item.columnKey), item]));
      (data.cells || []).forEach((cell) => {
        const key = cellKey(cell.rowId, cell.columnKey);
        const change = preparedByKey.get(key);
        if (!change) return;
        acknowledged.add(key);
        const row = rowById(cell.rowId);
        if (!row || !colByKey(cell.columnKey)) return;
        const eventId = Number(cell.eventId || data.eventId || 0);
        if (eventId && eventId < (state.cellEventIds.get(key) || 0)) return;
        if (eventId) state.cellEventIds.set(key, eventId);
        if ((state.localCellRevisions.get(key) || 0) === change.revision) {
          row.values = { ...(row.values || {}), [cell.columnKey]: cell.value };
        }
        if (state.unsavedCellDrafts.get(key) === change.draftAtSend) state.unsavedCellDrafts.delete(key);
        if (Number(cell.version || 0) >= Number(row.version || 0)) {
          row.version = cell.version;
          row.updatedAt = cell.updatedAt;
        }
        state.conflicts.delete(cellKey(cell.rowId, cell.columnKey));
        rememberEditedRowInFilteredView(row);
      });
      const historyCells = (data.cells || []).filter((cell) => Object.hasOwn(cell, 'previousValue')
        && String(cell.previousValue ?? '') !== String(cell.value ?? ''));
      if (options.history !== false && historyCells.length) {
        pushHistory({
          type: 'batch',
          changes: historyCells.map((cell) => ({
            rowId: cell.rowId,
            columnKey: cell.columnKey,
            before: cell.previousValue,
            after: cell.value
          })),
          clearedStyles
        });
      }
      rememberEventId(data.eventId);
      if (acknowledged.size !== prepared.length) {
        throw new Error('O servidor nao confirmou todas as celulas. Alteracoes restantes preservadas para tentar novamente.');
      }
      if ((data.cells || []).some((cell) => cell?.overwroteRemote === true)) {
        status('Lote salvou por cima de alteracoes recentes. Historico guardou os valores anteriores.', 'warn');
      } else {
        status('Sincronizado');
      }
      if (optimistic || options.render === 'rows') refreshRenderedRows(affectedRowIds);
      else renderTable();
    } catch (error) {
      error.confirmedCellKeys = Array.from(acknowledged);
      prepared.forEach((change) => {
        const key = cellKey(change.rowId, change.columnKey);
        if (acknowledged.has(key)) return;
        const row = rowById(change.rowId);
        const value = (state.localCellRevisions.get(key) || 0) === change.revision
          ? change.after : row?.values?.[change.columnKey] ?? change.after;
        rememberUnsavedDraft(change.rowId, change.columnKey, value, change.before);
      });
      if (error.status === 409 && error.data?.conflict) {
        const conflict = error.data.conflict;
        state.conflicts.set(cellKey(conflict.rowId, conflict.columnKey), conflict);
        markConflictCell(conflict.rowId, conflict.columnKey);
      }
      status(error.message || 'Erro ao salvar lote', 'error');
      throw error;
    } finally {
      prepared.forEach((change) => {
        const key = cellKey(change.rowId, change.columnKey);
        if (state.pendingBatchCellSaves.get(key) === batchTask) state.pendingBatchCellSaves.delete(key);
        const remote = state.pendingRemoteCells.get(key);
        if (remote && !state.unsavedCellDrafts.has(key)) {
          state.pendingRemoteCells.delete(key);
          if (applyRemoteCellUpdate(remote)) refreshRenderedRows(new Set([change.rowId]));
        }
      });
      state.pendingBatchSaves = Math.max(0, state.pendingBatchSaves - 1);
      updatePendingSaveStatus();
    }
  }

  function applyEditSelection(input, mode = 'all', range = {}) {
    if (!input) return;
    const length = input.value.length;
    if (mode === 'all') {
      input.select();
      return;
    }
    if (mode === 'end') {
      input.setSelectionRange(length, length);
      return;
    }
    if (mode === 'start') {
      input.setSelectionRange(0, 0);
      return;
    }
    const rawStart = Number.isInteger(range.start) ? range.start : length;
    const rawEnd = Number.isInteger(range.end) ? range.end : rawStart;
    const start = Math.max(0, Math.min(rawStart, length));
    const end = Math.max(0, Math.min(rawEnd, length));
    input.setSelectionRange(start, end);
  }

  function arrowMoveForKey(key) {
    if (key === 'ArrowUp') return { row: -1, col: 0 };
    if (key === 'ArrowDown') return { row: 1, col: 0 };
    if (key === 'ArrowLeft') return { row: 0, col: -1 };
    if (key === 'ArrowRight') return { row: 0, col: 1 };
    return null;
  }

  function shouldCommitEditWithArrow(event) {
    if (!state.editing || state.editing.navigationMode !== 'grid') return false;
    if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return false;
    return Boolean(arrowMoveForKey(event.key));
  }

  async function beginEdit(rowId, columnKey, initialText = null, options = {}) {
    state.localMutationVersion += 1;
    if (state.editing && (state.editing.rowId !== rowId || state.editing.columnKey !== columnKey)) {
      commitEdit();
    } else {
      const pendingSameCell = state.pendingCellSaves.get(cellKey(rowId, columnKey));
      if (pendingSameCell) await pendingSameCell.catch(() => {});
    }
    const column = colByKey(columnKey);
    const row = rowById(rowId);
    if (!row || !column || column.options?.computed === true) return;
    setSelection(rowId, columnKey);
    const td = table.querySelector(`[data-row-id="${rowId}"][data-column-key="${columnKey}"]`);
    const input = td?.querySelector('.sheet-input');
    if (!input) return;
    const originalValue = String(row.values?.[columnKey] ?? '');
    const navigationMode = options.navigationMode || (initialText === null ? 'text' : 'grid');
    state.editing = { rowId, columnKey, originalValue, input, navigationMode };
    input.readOnly = false;
    input.classList.add('is-editing');
    input.value = initialText === null ? originalValue : String(initialText);
    autosizeInput(input);
    input.focus();
    const selectionMode = initialText === null ? (options.selectionMode || 'all') : 'end';
    applyEditSelection(input, selectionMode, options.selectionRange || {});
    updatePresence(true);
  }

  function commitEdit(move = null, options = {}) {
    if (!state.editing) {
      if (options.waitForSave && state.pendingCommit) return state.pendingCommit;
      return Promise.resolve();
    }
    const editing = state.editing;
    state.editing = null;
    clearEditAutosaveTimer(editing);
    const input = editing.input;
    const value = input?.value ?? editing.originalValue;
    if (input) {
      input.readOnly = true;
      input.classList.remove('is-editing');
      autosizeInput(input);
      input.blur();
    }
    const saveOptions = {};
    if (state.conflicts.has(cellKey(editing.rowId, editing.columnKey))) {
      saveOptions.expectedValue = editing.originalValue;
    }
    const commitPromise = setCellValue(editing.rowId, editing.columnKey, value, saveOptions)
      .catch((error) => {
        console.error(error);
      });
    if (!state.editing) {
      clearEditingVisuals();
      updatePresence(false);
      if (move) moveActive(move.row, move.col, false);
      flushDeferredRemoteRender();
    }
    return options.waitForSave ? commitPromise : Promise.resolve();
  }

  function cancelEdit() {
    if (!state.editing) return;
    const editing = state.editing;
    state.editing = null;
    clearEditAutosaveTimer(editing);
    if (editing.input) {
      editing.input.value = editing.originalValue;
      editing.input.readOnly = true;
      editing.input.classList.remove('is-editing');
      editing.input.blur();
    }
    updatePresence(false);
    renderTable();
    clearDeferredRemoteRender();
  }

  function moveActive(rowDelta, colDelta, extend = false) {
    if (!state.activeCell) return;
    const rows = gridRows();
    const coords = coordsFor(state.activeCell.rowId, state.activeCell.columnKey, rows);
    const cell = cellAt(coords.row + rowDelta, coords.col + colDelta, rows);
    if (cell) {
      setSelection(cell.rowId, cell.columnKey, extend);
      keepActiveCellInView();
    }
  }

  async function applyHistoryAction(action, direction) {
    if (action.type === 'batch') {
      await saveCellsBatch(action.changes.map((change) => ({
        rowId: change.rowId,
        columnKey: change.columnKey,
        value: direction === 'undo' ? change.before : change.after
      })), { history: false, optimistic: true, render: 'rows' });
      if (direction === 'undo' && action.clearedStyles?.length) {
        await restoreStylesFromHistory(action.clearedStyles, []);
      }
    } else if (action.type === 'column-delete') {
      if (direction === 'undo') await restoreDeletedColumn(action.columnKey);
      else await deleteColumn(action.columnKey, { history: false });
    } else if (action.type === 'filter') {
      applyFilterValue(
        action.columnKey,
        direction === 'undo' ? action.before : action.after,
        direction === 'undo' ? action.beforeColor : action.afterColor
      );
    } else if (action.type === 'search') {
      applySearchValue(direction === 'undo' ? action.before : action.after);
    } else if (action.type === 'styles') {
      await restoreStylesFromHistory(
        direction === 'undo' ? action.before : action.after,
        direction === 'undo' ? action.after : action.before
      );
    } else {
      await setCellValue(
        action.rowId,
        action.columnKey,
        direction === 'undo' ? action.before : action.after,
        { history: false }
      );
      if (direction === 'undo' && action.clearedStyles?.length) {
        await restoreStylesFromHistory(action.clearedStyles, []);
      }
    }
  }

  async function moveHistory(direction) {
    if (state.movingHistory || state.sessionInvalid) return;
    const source = direction === 'undo' ? state.history : state.future;
    const target = direction === 'undo' ? state.future : state.history;
    const index = source.length - 1;
    const action = source[index];
    if (!action) return;
    state.movingHistory = true;
    updateUndoButtons();
    try {
      await applyHistoryAction(action, direction);
      source.splice(index, 1);
      target.push(action);
    } catch (error) {
      status('A alteração não foi confirmada por inteiro. Confira a seleção e os rascunhos antes de repetir.', 'error');
      throw error;
    } finally {
      state.movingHistory = false;
      updateUndoButtons();
    }
  }

  function undo() { return moveHistory('undo'); }
  function redo() { return moveHistory('redo'); }

  function updateUndoButtons() {
    undoButton.disabled = state.movingHistory || state.history.length === 0;
    redoButton.disabled = state.movingHistory || state.future.length === 0;
  }

  async function addRows(anchorRowId, placement, count) {
    const anchor = String(anchorRowId || '');
    const direction = placement === 'above' ? 'above' : 'below';
    const total = Math.max(1, Math.min(Number(count || 1), 50));
    if (!anchor) {
      status('Selecione uma linha para inserir.', 'error');
      return [];
    }
    const insertKey = `${anchor}:${direction}:${total}`;
    if (state.pendingRowInserts.has(insertKey)) {
      status('Linha ja esta sendo adicionada...', 'busy');
      return [];
    }
    state.pendingRowInserts.add(insertKey);
    status('Adicionando linhas...', 'busy');
    try {
      const data = await api('/api/rows/insert', {
        method: 'POST',
        body: JSON.stringify({ anchorRowId: anchor, placement: direction, count: total, clientId })
      });
      data.rows.forEach((row) => {
        if (!state.rows.some((item) => item.id === row.id)) state.rows.push(row);
      });
      pinRowsForCurrentFilter(data.rows);
      applyRowPositions(data.positions || []);
      sortRowsByPosition();
      rememberEventId(data.eventId);
      renderTable();
      status('Sincronizado');
      return data.rows;
    } finally {
      state.pendingRowInserts.delete(insertKey);
    }
  }

  async function appendRows(count) {
    status('Adicionando linhas...', 'busy');
    const confirmed = [];
    state.pendingBatchSaves += 1;
    try {
      // Reuse old empty rows only when they follow the current end of the grid.
      if (state.collapsed?.size) {
        let start = state.rows.length;
        while (start && state.collapsed.has(state.rows[start - 1].id)) start -= 1;
        for (const row of state.rows.slice(start, start + count)) {
          state.collapsed.delete(row.id);
          confirmed.push(row);
        }
        if (confirmed.length) appendRenderedRows(confirmed);
      }
      while (confirmed.length < count) {
        const size = Math.min(200, count - confirmed.length);
        const existing = new Set(state.rows.map(row => row.id));
        const data = await api('/api/rows', {
          method: 'POST',
          body: JSON.stringify({ count: size, clientId })
        });
        const ids = new Set(data.rows?.map(row => row?.id));
        if (data.rows?.length !== size || ids.size !== size ||
            data.rows.some(row => !row?.id || existing.has(row.id))) {
          throw new Error('Confirmação incompleta. Confira as linhas antes de tentar novamente.');
        }
        // The socket may already have delivered some of this batch.
        const current = new Set(state.rows.map(row => row.id));
        const added = data.rows.filter(row => !current.has(row.id));
        state.rows.push(...added);
        confirmed.push(...data.rows);
        sortRowsByPosition();
        rememberEventId(data.eventId);
        appendRenderedRows(added);
      }
      return confirmed;
    } finally {
      state.pendingBatchSaves -= 1;
      updatePendingSaveStatus();
    }
  }

  async function pasteMatrix(text, options = {}) {
    if (!state.activeCell) return;
    const matrix = parseClipboardMatrix(text);
    if (!matrix.length) return;
    const rows = gridRows();
    const start = coordsFor(state.activeCell.rowId, state.activeCell.columnKey, rows);
    if (start.row < 0 || start.col < 0) return;
    const columns = state.columns.slice(start.col);
    if (matrix.some(line => line.length > columns.length)) {
      throw new Error('Faltam colunas para colar a lista inteira.');
    }
    // Keep the original row IDs even if another operator inserts a row while we wait.
    const targetRows = rows.slice(start.row, start.row + matrix.length);
    const neededRows = matrix.length - targetRows.length;
    if (neededRows > 0) {
      if (hasActiveViewFilter()) throw new Error('Remova o filtro para colar mais linhas.');
      const added = await appendRows(neededRows);
      const current = new Set(state.rows.map(row => row.id));
      if (targetRows.some(row => !current.has(row.id)) || added.some(row => !current.has(row.id))) {
        throw new Error('As linhas mudaram. Confira a seleção antes de colar.');
      }
      if (columns.some((column, index) => state.columns[start.col + index]?.key !== column.key)) {
        throw new Error('As colunas mudaram. Confira a seleção antes de colar.');
      }
      for (const row of added) targetRows.push(row);
    }
    const changes = [];
    for (let rowOffset = 0; rowOffset < matrix.length; rowOffset += 1) {
      for (let colOffset = 0; colOffset < matrix[rowOffset].length; colOffset += 1) {
        const column = columns[colOffset];
        if (column.options?.computed === true) continue;
        changes.push({
          rowId: targetRows[rowOffset].id,
          columnKey: column.key,
          value: normalizePastedValue(column, matrix[rowOffset][colOffset])
        });
      }
    }
    await saveCellsBatch(changes, { optimistic: true, render: 'rows' });
    if (changes.length) rememberPasteValuesAction(matrix, options);
  }

  async function deleteSelectedValues() {
    await saveCellsBatch(
      selectedCells().map((cell) => ({ ...cell, value: '' })),
      { optimistic: true, render: 'rows' }
    );
  }

  async function setStyle(target, background, options = {}) {
    const normalized = normalizeStyleRequest(target, background);
    if (!normalized) return null;
    const before = options.history === false ? [] : historyStylesForTargets([normalized]);
    const body = { ...normalized, clientId };
    const data = await api('/api/styles', { method: 'PUT', body: JSON.stringify(body) });
    applyRemoteStyleUpdated(data.style);
    rememberEventId(data.eventId);
    if (options.history !== false) {
      const action = styleHistoryAction(before, [data.style]);
      if (action) pushHistory(action);
    }
    return data.style;
  }

  async function deleteStyle(target, options = {}) {
    const normalized = normalizeStyleRequest(target);
    if (!normalized) return null;
    const before = options.history === false ? [] : historyStylesForTargets([normalized]);
    const data = await api('/api/styles', { method: 'DELETE', body: JSON.stringify({ ...normalized, clientId }) });
    applyRemoteStyleDeleted(data.styleKey);
    rememberEventId(data.eventId);
    if (options.history !== false) {
      const action = styleHistoryAction(before, []);
      if (action) pushHistory(action);
    }
    return data.styleKey;
  }

  function styleKeyForTarget(target) {
    return `${target.scope}:${target.rowId || ''}:${target.columnKey || ''}`;
  }

  function normalizeStyleRequest(target, background = '') {
    if (!target?.scope) return null;
    const style = {
      scope: target.scope,
      rowId: target.rowId || null,
      columnKey: target.columnKey || null,
      background: String(background || '').trim().toLowerCase(),
      color: normalizeColorValue(target.color)
    };
    if (style.scope === 'row' && !style.rowId) return null;
    if (style.scope === 'column' && !style.columnKey) return null;
    if (style.scope === 'cell' && (!style.rowId || !style.columnKey)) return null;
    style.styleKey = styleKeyForTarget(style);
    return style;
  }

  async function saveStylesBatch(stylesToSave, options = {}) {
    const unique = new Map();
    (stylesToSave || []).forEach((target) => {
      const style = normalizeStyleRequest(target, target?.background);
      if (!style) return;
      if (!normalizeColorValue(style.background)) return;
      unique.set(styleKeyForTarget(style), style);
    });
    const styles = Array.from(unique.values());
    if (!styles.length) return [];
    const before = options.history === false ? [] : historyStylesForTargets(styles);
    state.pendingBatchSaves += 1;
    updatePendingSaveStatus();
    const savedStyles = [];
    try {
      for (let offset = 0; offset < styles.length; offset += 1000) {
        const chunk = styles.slice(offset, offset + 1000);
        const data = await api('/api/styles/batch', {
          method: 'PUT',
          body: JSON.stringify({ styles: chunk, clientId })
        });
        const acknowledged = new Map((Array.isArray(data.styles) ? data.styles : []).map((style) => [style.styleKey, style]));
        if (!Array.isArray(data.styles) || data.styles.length !== chunk.length || acknowledged.size !== chunk.length
          || chunk.some((style) => {
            const saved = acknowledged.get(style.styleKey);
            return !saved || saved.background !== style.background || saved.color !== style.color;
          })) {
          throw new Error('Confirmacao incompleta do lote de cores.');
        }
        applyRemoteStylesUpdated(data.styles);
        rememberEventId(data.eventId);
        savedStyles.push(...data.styles);
      }
      return savedStyles;
    } catch (error) {
      status(error.message || 'Erro ao salvar cores', 'error');
      throw error;
    } finally {
      if (options.history !== false && savedStyles.length) {
        const savedKeys = new Set(savedStyles.map((style) => style.styleKey));
        const action = styleHistoryAction(before.filter((style) => savedKeys.has(style.styleKey)), savedStyles);
        if (action) pushHistory(action);
      }
      state.pendingBatchSaves = Math.max(0, state.pendingBatchSaves - 1);
      updatePendingSaveStatus();
    }
  }

  async function setStylesBatch(targets, background, options = {}) {
    const styles = [];
    (targets || []).forEach((target) => {
      const style = normalizeStyleRequest(target, background);
      if (style) styles.push(style);
    });
    return saveStylesBatch(styles, options);
  }

  async function deleteStylesBatch(targets, options = {}) {
    const unique = new Map();
    (targets || []).forEach((target) => {
      const normalized = normalizeStyleRequest(target);
      if (!normalized) return;
      unique.set(styleKeyForTarget(normalized), normalized);
    });
    const normalizedTargets = Array.from(unique.values());
    if (!normalizedTargets.length) return [];
    const before = options.history === false ? [] : historyStylesForTargets(normalizedTargets);
    state.pendingBatchSaves += 1;
    updatePendingSaveStatus();
    const deletedStyleKeys = [];
    try {
      for (let offset = 0; offset < normalizedTargets.length; offset += 1000) {
        const chunk = normalizedTargets.slice(offset, offset + 1000);
        const data = await api('/api/styles/batch', {
          method: 'DELETE',
          body: JSON.stringify({ targets: chunk, clientId })
        });
        const acknowledged = new Set(Array.isArray(data.styleKeys) ? data.styleKeys : []);
        if (!Array.isArray(data.styleKeys) || data.styleKeys.length !== chunk.length || acknowledged.size !== chunk.length
          || chunk.some((target) => !acknowledged.has(target.styleKey))) {
          throw new Error('Confirmacao incompleta da remocao de cores.');
        }
        applyRemoteStylesDeleted(data.styleKeys);
        rememberEventId(data.eventId);
        deletedStyleKeys.push(...data.styleKeys);
      }
      return deletedStyleKeys;
    } catch (error) {
      status(error.message || 'Erro ao apagar cores', 'error');
      throw error;
    } finally {
      if (options.history !== false && deletedStyleKeys.length) {
        const deletedKeys = new Set(deletedStyleKeys);
        const action = styleHistoryAction(before.filter((style) => deletedKeys.has(style.styleKey)), []);
        if (action) pushHistory(action);
      }
      state.pendingBatchSaves = Math.max(0, state.pendingBatchSaves - 1);
      updatePendingSaveStatus();
    }
  }

  async function restoreStylesFromHistory(targetStyles = [], replacedStyles = []) {
    const desired = uniqueHistoryStyles(targetStyles);
    const desiredKeys = new Set(desired.map((style) => style.styleKey));
    const keysToRemove = new Set(uniqueHistoryStyles(replacedStyles).map((style) => style.styleKey));
    desiredKeys.forEach((key) => keysToRemove.delete(key));
    const deleteTargets = styleTargetsFromKeys(keysToRemove);
    if (deleteTargets.length) await deleteStylesBatch(deleteTargets, { history: false });
    if (desired.length) await saveStylesBatch(desired, { history: false });
    const affected = rowsForStyleChanges(desired, Array.from(keysToRemove));
    if (affected.needsFullRender) renderTable();
    else refreshRenderedRows(affected.rowIds);
  }

  async function applyColorToSelection(color, options = {}) {
    const normalizedColor = normalizeColorValue(color);
    if (!normalizedColor) return;
    if (state.selectionScope?.type === 'column') {
      await colorColumn(state.selectionScope.columnKey, normalizedColor, { repeatable: false });
      rememberColorAction(normalizedColor, options);
      return;
    }
    if (state.selectionScope?.type === 'column-range') {
      const targets = state.columns
        .slice(state.selectionScope.startCol, state.selectionScope.endCol + 1)
        .filter(Boolean)
        .map((column) => ({ scope: 'column', columnKey: column.key }));
      await setStylesBatch(targets, normalizedColor);
      renderTable();
      rememberColorAction(normalizedColor, options);
      return;
    }
    if (state.selectionScope?.type === 'row') {
      await colorRow(state.selectionScope.rowId, normalizedColor, { repeatable: false });
      rememberColorAction(normalizedColor, options);
      return;
    }
    if (state.selectionScope?.type === 'row-range') {
      const rows = gridRows()
        .slice(state.selectionScope.startRow, state.selectionScope.endRow + 1)
        .filter(Boolean)
        .map((row) => ({ scope: 'row', rowId: row.id }));
      await setStylesBatch(rows, normalizedColor);
      renderTable();
      rememberColorAction(normalizedColor, options);
      return;
    }
    const cells = selectedCells();
    await setStylesBatch(cells.map((cell) => ({ scope: 'cell', rowId: cell.rowId, columnKey: cell.columnKey })), normalizedColor);
    refreshRenderedRows(new Set(cells.map((cell) => cell.rowId)));
    rememberColorAction(normalizedColor, options);
  }

  async function eraseSelection(options = {}) {
    if (state.selectionScope?.type === 'column') {
      await eraseColumn(state.selectionScope.columnKey, { repeatable: false });
      rememberEraseFormatAction(options);
      return;
    }
    if (state.selectionScope?.type === 'column-range') {
      const targets = state.columns
        .slice(state.selectionScope.startCol, state.selectionScope.endCol + 1)
        .filter(Boolean)
        .map((column) => ({ scope: 'column', columnKey: column.key }));
      await deleteStylesBatch(targets);
      renderTable();
      rememberEraseFormatAction(options);
      return;
    }
    if (state.selectionScope?.type === 'row') {
      await eraseRow(state.selectionScope.rowId, { repeatable: false });
      rememberEraseFormatAction(options);
      return;
    }
    if (state.selectionScope?.type === 'row-range') {
      const rows = gridRows()
        .slice(state.selectionScope.startRow, state.selectionScope.endRow + 1)
        .filter(Boolean);
      await deleteStylesBatch(rows.map((row) => ({ scope: 'row', rowId: row.id })));
      refreshRenderedRows(new Set(rows.map((row) => row.id)));
      rememberEraseFormatAction(options);
      return;
    }
    const cells = selectedCells();
    await deleteStylesBatch(cells.map((cell) => ({ scope: 'cell', rowId: cell.rowId, columnKey: cell.columnKey })));
    refreshRenderedRows(new Set(cells.map((cell) => cell.rowId)));
    rememberEraseFormatAction(options);
  }

  async function colorColumn(columnKey, color, options = {}) {
    const normalizedColor = normalizeColorValue(color);
    if (!normalizedColor) return;
    await setStyle({ scope: 'column', columnKey }, normalizedColor);
    renderTable();
    rememberColorAction(normalizedColor, options);
  }

  async function colorRow(rowId, color, options = {}) {
    const normalizedColor = normalizeColorValue(color);
    if (!normalizedColor) return;
    await setStyle({ scope: 'row', rowId }, normalizedColor);
    renderTable();
    rememberColorAction(normalizedColor, options);
  }

  async function eraseColumn(columnKey, options = {}) {
    await deleteStyle({ scope: 'column', columnKey });
    renderTable();
    rememberEraseFormatAction(options);
  }

  async function eraseRow(rowId, options = {}) {
    await deleteStyle({ scope: 'row', rowId });
    renderTable();
    rememberEraseFormatAction(options);
  }

  function fillTargetRange(targetCell) {
    if (!targetCell || !state.selectedRange) return null;
    const rows = gridRows();
    const target = coordsFor(targetCell.rowId, targetCell.columnKey, rows);
    const range = state.selectedRange;
    if (target.row < 0 || target.col < 0) return null;
    if (target.row > range.endRow) {
      return {
        startRow: range.endRow + 1,
        endRow: target.row,
        startCol: range.startCol,
        endCol: range.endCol
      };
    }
    if (target.row < range.startRow) {
      return {
        startRow: target.row,
        endRow: range.startRow - 1,
        startCol: range.startCol,
        endCol: range.endCol
      };
    }
    if (target.col > range.endCol) {
      return {
        startRow: range.startRow,
        endRow: range.endRow,
        startCol: range.endCol + 1,
        endCol: target.col
      };
    }
    if (target.col < range.startCol) {
      return {
        startRow: range.startRow,
        endRow: range.endRow,
        startCol: target.col,
        endCol: range.startCol - 1
      };
    }
    return null;
  }

  function fillSourceFor(targetRowIndex, targetColIndex, sourceMatrix) {
    const sourceRowCount = sourceMatrix.length;
    const sourceColCount = sourceMatrix[0]?.length || 0;
    if (!sourceRowCount || !sourceColCount || !state.selectedRange) return null;
    const rowOffset = Math.abs(targetRowIndex - state.selectedRange.startRow) % sourceRowCount;
    const colOffset = Math.abs(targetColIndex - state.selectedRange.startCol) % sourceColCount;
    return sourceMatrix[rowOffset]?.[colOffset] || null;
  }

  async function applyFillHandle(targetCell) {
    const targetRange = fillTargetRange(targetCell);
    if (!targetRange) return;
    const rows = gridRows();
    const sourceMatrix = selectedCellMatrix(rows);
    const styles = styleMap();
    const changes = [];
    const styleTargets = new Map();

    for (let rowIndex = targetRange.startRow; rowIndex <= targetRange.endRow; rowIndex += 1) {
      const targetRow = rows[rowIndex];
      if (!targetRow) continue;
      for (let colIndex = targetRange.startCol; colIndex <= targetRange.endCol; colIndex += 1) {
        const targetColumn = state.columns[colIndex];
        if (!targetColumn || targetColumn.options?.computed === true) continue;
        const source = fillSourceFor(rowIndex, colIndex, sourceMatrix);
        if (!source || source.column.options?.computed === true) continue;
        changes.push({
          rowId: targetRow.id,
          columnKey: targetColumn.key,
          value: normalizePastedValue(targetColumn, valueOf(source.row, source.column))
        });
        const background = normalizeColorValue(mergedStyle(source.row, source.column, styles).background);
        if (background) {
          styleTargets.set(cellKey(targetRow.id, targetColumn.key), { rowId: targetRow.id, columnKey: targetColumn.key, background });
        }
      }
    }

    const stylesToApply = Array.from(styleTargets.values());
    if (!changes.length && !stylesToApply.length) return;
    status('Preenchendo selecao...', 'busy');
    if (changes.length) await saveCellsBatch(changes, { optimistic: true, render: 'rows' });
    if (stylesToApply.length) {
      const affectedRows = new Set(stylesToApply.map((target) => target.rowId));
      const styleHistoryTargets = stylesToApply.map((target) => ({ scope: 'cell', rowId: target.rowId, columnKey: target.columnKey }));
      const beforeStyles = historyStylesForTargets(styleHistoryTargets);
      const stylesByColor = new Map();
      stylesToApply.forEach((target) => {
        const targets = stylesByColor.get(target.background) || [];
        targets.push({ scope: 'cell', rowId: target.rowId, columnKey: target.columnKey });
        stylesByColor.set(target.background, targets);
      });
      for (const [background, targets] of stylesByColor.entries()) {
        await setStylesBatch(targets, background, { history: false });
      }
      const action = styleHistoryAction(beforeStyles, historyStylesForTargets(styleHistoryTargets));
      if (action) pushHistory(action);
      refreshRenderedRows(affectedRows);
    }
    status('Sincronizado');
  }

  async function restoreDeletedColumn(columnKey) {
    const data = await api(`/api/columns/${encodeURIComponent(columnKey)}/restore`, {
      method: 'POST',
      body: JSON.stringify({ clientId })
    });
    if (setColumnsFromServer(data.columns)) renderTable();
    else if (data.column) {
      replaceColumn(data.column);
      renderTable();
    }
    rememberEventId(data.eventId);
    return data;
  }

  async function deleteColumn(columnKey, options = {}) {
    const column = colByKey(columnKey);
    if (!isDistributorColumn(column)) return null;
    const data = await api(`/api/columns/${encodeURIComponent(columnKey)}`, {
      method: 'DELETE',
      body: JSON.stringify({ clientId })
    });
    if (options.history !== false) {
      pushHistory({ type: 'column-delete', columnKey, label: column.label });
    }
    if (setColumnsFromServer(data.columns)) renderTable();
    else {
      state.columns = state.columns.filter((item) => item.key !== columnKey);
      repairSelectionAfterColumnChange();
      renderTable();
    }
    rememberEventId(data.eventId);
    return data;
  }

  async function beginColumnRename(columnKey) {
    clearHeaderSelectTimer();
    if (state.renamingColumn) {
      await state.renamingColumn.finish(true);
    }
    const column = colByKey(columnKey);
    if (!isDistributorColumn(column)) return;
    const header = table.querySelector(`th[data-column-key="${columnKey}"]`);
    const label = header?.querySelector('.column-title');
    if (!header || !label || header.querySelector('.column-title-editor')) return;
    const editor = document.createElement('input');
    editor.className = 'column-title-editor';
    editor.value = column.label;
    editor.setAttribute('aria-label', `Renomear ${column.label}`);
    label.replaceWith(editor);
    ['mousedown', 'click', 'dblclick'].forEach((name) => {
      editor.addEventListener(name, (event) => event.stopPropagation());
    });
    editor.focus();
    editor.select();

    let finished = false;
    const finish = async (save) => {
      if (finished) return;
      finished = true;
      const nextLabel = editor.value.trim();
      try {
        if (save && nextLabel && nextLabel !== column.label) {
          status('Renomeando...', 'busy');
          const data = await api(`/api/columns/${encodeURIComponent(columnKey)}/rename`, {
            method: 'POST',
            body: JSON.stringify({ label: nextLabel, clientId })
          });
          replaceColumn(data.column || { ...column, label: nextLabel });
          rememberEventId(data.eventId);
          status('Sincronizado');
        }
      } finally {
        if (state.renamingColumn?.editor === editor) {
          state.renamingColumn = null;
        }
        updateColumnHeader(columnKey, { force: true });
      }
    };
    state.renamingColumn = { columnKey, editor, finish };

    editor.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        finish(true).catch(console.error);
      } else if (event.key === 'Escape') {
        event.preventDefault();
        finish(false).catch(console.error);
      }
    });
    editor.addEventListener('blur', () => finish(true).catch(console.error));
  }

  async function commitColumnRename(save = true) {
    if (!state.renamingColumn) return;
    await state.renamingColumn.finish(save);
  }

  function applyColumnWidth(columnKey, width, options = {}) {
    const nextWidth = clampColumnWidth(width);
    const column = colByKey(columnKey);
    if (column) column.width = nextWidth;
    table.querySelectorAll(`[data-column-key="${columnKey}"]`).forEach((node) => {
      node.style.width = `${nextWidth}px`;
      node.style.minWidth = `${nextWidth}px`;
      node.style.maxWidth = `${nextWidth}px`;
    });
    const col = table.querySelector(`col[data-column-key="${columnKey}"]`);
    if (col) {
      col.style.width = `${nextWidth}px`;
      col.style.minWidth = `${nextWidth}px`;
      col.style.maxWidth = `${nextWidth}px`;
    }
    if (options.autosize === 'sheet') scheduleSheetAutosize();
    else if (options.autosize !== false) scheduleColumnAutosize(columnKey);
    return nextWidth;
  }

  function ensureResizeFeedback() {
    if (!resizeGuide) {
      resizeGuide = document.createElement('div');
      resizeGuide.className = 'column-resize-guide';
      document.body.appendChild(resizeGuide);
    }
    if (!resizeBadge) {
      resizeBadge = document.createElement('div');
      resizeBadge.className = 'column-resize-badge';
      resizeBadge.setAttribute('role', 'status');
      resizeBadge.setAttribute('aria-live', 'polite');
      document.body.appendChild(resizeBadge);
    }
    resizeGuide.hidden = false;
    resizeBadge.hidden = false;
  }

  function hideResizeFeedback() {
    if (resizeGuide) resizeGuide.hidden = true;
    if (resizeBadge) resizeBadge.hidden = true;
  }

  function updateResizeFeedback(columnKey, width, clientX) {
    if (!state.resizing) return;
    ensureResizeFeedback();
    const nextWidth = clampColumnWidth(width);
    state.resizing.currentWidth = nextWidth;
    const delta = nextWidth - state.resizing.startWidth;
    const header = table.querySelector(`th[data-column-key="${columnKey}"]`);
    const headerRect = header?.getBoundingClientRect();
    const wrapRect = sheetWrap?.getBoundingClientRect();
    const guideX = Math.round(headerRect?.right || clientX || state.resizing.startX);
    const guideTop = Math.max(0, Math.round(wrapRect?.top || headerRect?.top || 0));
    const guideBottom = Math.min(window.innerHeight, Math.round(wrapRect?.bottom || window.innerHeight));
    resizeGuide.style.left = `${guideX}px`;
    resizeGuide.style.top = `${guideTop}px`;
    resizeGuide.style.height = `${Math.max(48, guideBottom - guideTop)}px`;
    const badgeWidth = 132;
    const badgeLeft = Math.max(8, Math.min(guideX + 10, window.innerWidth - badgeWidth - 8));
    const badgeTopBase = headerRect?.top || wrapRect?.top || 8;
    resizeBadge.style.left = `${badgeLeft}px`;
    resizeBadge.style.top = `${Math.max(8, Math.round(badgeTopBase - 38))}px`;
    resizeBadge.textContent = `${nextWidth}px (${delta >= 0 ? '+' : ''}${delta}px)`;
  }

  function startColumnResize(event, columnKey) {
    const column = colByKey(columnKey);
    if (!column) return;
    event.preventDefault();
    event.stopPropagation();
    state.resizing = {
      columnKey,
      startX: event.clientX,
      startWidth: clampColumnWidth(column.width || event.target.closest('th')?.offsetWidth || 160),
      currentWidth: clampColumnWidth(column.width || event.target.closest('th')?.offsetWidth || 160)
    };
    document.body.classList.add('is-resizing-column');
    updateResizeFeedback(columnKey, state.resizing.currentWidth, event.clientX);
  }

  function fitColumnToContent(handle) {
    const key = handle.dataset.resizeColumn;
    const column = colByKey(key);
    const header = handle.closest('th');
    if (!column || !header || state.sessionInvalid) return;
    const context = document.createElement('canvas').getContext('2d');
    const title = getComputedStyle(header.querySelector('.column-title') || header);
    context.font = title.fontWeight + ' ' + title.fontSize + ' ' + title.fontFamily;
    let width = context.measureText(column.label).width + 42;
    const inputs = table.querySelectorAll('td.sheet-cell[data-column-key="' + CSS.escape(key) + '"] .sheet-input');
    if (inputs.length) {
      const font = getComputedStyle(inputs[0]);
      context.font = font.fontWeight + ' ' + font.fontSize + ' ' + font.fontFamily;
      const padding = parseFloat(font.paddingLeft) + parseFloat(font.paddingRight) + 6;
      for (const input of inputs) {
        if (width >= 620) break;
        for (const line of input.value.split('\n')) {
          width = Math.max(width, context.measureText(line).width + padding);
        }
      }
    }
    const next = clampColumnWidth(Math.ceil(width));
    const previous = clampColumnWidth(column.width || header.offsetWidth);
    if (next === previous) return;
    applyColumnWidth(key, next);
    saveColumnWidth(key, next, previous);
  }

  async function saveColumnWidth(columnKey, width, previous) {
    try {
      const data = await api(`/api/columns/${encodeURIComponent(columnKey)}/width`, {
        method: 'POST',
        body: JSON.stringify({ width: clampColumnWidth(width), clientId })
      });
      if (data.column && colByKey(columnKey)?.width === width) replaceColumn(data.column);
      rememberEventId(data.eventId);
    } catch {
      if (colByKey(columnKey)?.width === width) applyColumnWidth(columnKey, previous);
      if (!state.sessionInvalid) status('Não foi possível confirmar a largura da coluna. Tente novamente.', 'error');
    }
  }

  function positionFloatingMenu(menu, x, y) {
    menu.hidden = false;
    const left = Math.max(8, Math.min(x, window.innerWidth - menu.offsetWidth - 8));
    const top = Math.max(8, Math.min(y, window.innerHeight - menu.offsetHeight - 8));
    menu.style.left = `${left}px`;
    menu.style.top = `${top}px`;
  }

  function openPalette(source) {
    if (!paintPalette) return;
    contextMenu.hidden = true;
    filterMenu.hidden = true;
    const rect = source?.getBoundingClientRect?.();
    const x = rect ? rect.left : Number(source?.x || 8);
    const y = rect ? rect.bottom + 8 : Number(source?.y || 8);
    positionFloatingMenu(paintPalette, x, y);
  }

  function openContextMenu(event, rowId, columnKey) {
    event.preventDefault();
    const column = colByKey(columnKey);
    state.context = { rowId, columnKey };
    if (paintPalette) paintPalette.hidden = true;
    if (rowId && columnKey && !selectionContains(rowId, columnKey)) setSelection(rowId, columnKey);
    contextMenu.querySelectorAll('[data-action^="column"]').forEach((button) => {
      button.disabled = !isDistributorColumn(column);
    });
    positionFloatingMenu(contextMenu, event.clientX, event.clientY);
  }

  function closeMenus() {
    contextMenu.hidden = true;
    filterMenu.hidden = true;
  }

  function clearPaintMode() {
    state.paintColor = null;
    state.eraser = false;
    if (eraserButton) eraserButton.classList.remove('is-active');
    document.querySelectorAll('.paint-swatch').forEach((item) => item.classList.remove('is-active'));
  }

  function clearHeaderSelectTimer() {
    if (!state.headerSelectTimer) return;
    window.clearTimeout(state.headerSelectTimer);
    state.headerSelectTimer = null;
  }

  function scheduleColumnSelection(columnKey) {
    clearHeaderSelectTimer();
    if (state.editing) commitEdit().catch(console.error);
    selectColumn(columnKey);
  }

  async function handleContextAction(action) {
    const context = state.context || {};
    const rowId = context.rowId || state.activeCell?.rowId;
    const columnKey = context.columnKey || state.activeCell?.columnKey;
    const column = colByKey(columnKey);
    closeMenus();
    if (action === 'row-above') return addRows(rowId, 'above', 1);
    if (action === 'row-below') return addRows(rowId, 'below', 1);
    if (!isDistributorColumn(column)) return null;
    if (action === 'column-before' || action === 'column-after') {
      const data = await api('/api/columns', {
        method: 'POST',
        body: JSON.stringify({ anchorKey: columnKey, placement: action === 'column-before' ? 'before' : 'after', clientId })
      });
      if (setColumnsFromServer(data.columns)) renderTable();
      else if (data.column) {
        replaceColumn(data.column);
        renderTable();
      }
      rememberEventId(data.eventId);
      if (data.column?.key) await beginColumnRename(data.column.key);
      return null;
    }
    if (action === 'column-delete') {
      if (!confirm(`Apagar a distribuidora "${column.label}"?`)) return null;
      return deleteColumn(columnKey);
    }
    return null;
  }

  function openFilter(columnKey, anchor) {
    const options = filterOptions(columnKey);
    const values = options.map((option) => option.value);
    const current = state.filters[columnKey]
      ? new Set(Array.from(state.filters[columnKey]).map((value) => filterValueKey(columnKey, value)))
      : new Set(values);
    const colorOptions = colorFilterOptions(columnKey);
    const colorValues = colorOptions.map((option) => option.value);
    const currentColors = state.colorFilters[columnKey] || new Set(colorValues);
    filterMenu.innerHTML = `
      <strong class="filter-menu-title">Filtro: ${esc(colByKey(columnKey)?.label || columnKey)}</strong>
      <div class="filter-menu-scroll">
        <section class="filter-block">
          <div class="filter-block-head">
            <span class="filter-section-title">Valores</span>
            <span class="filter-count">${options.length}</span>
          </div>
          <div class="filter-actions filter-mini-actions">
            <button type="button" data-filter-select="value-all">Selecionar tudo</button>
            <button type="button" data-filter-select="value-none">Selecionar nada</button>
          </div>
          <div class="filter-options filter-value-options">
            ${options.map((option) => {
              const label = option.label || option.value || '(vazio)';
              const text = columnKey === WINNER_KEY ? `${label} (${option.count})` : label;
              return `<label><input type="checkbox" data-filter-kind="value" value="${esc(option.value)}" ${current.has(option.value) ? 'checked' : ''}> ${esc(text)}</label>`;
            }).join('')}
          </div>
        </section>
        <section class="filter-block">
          <div class="filter-block-head">
            <span class="filter-section-title">Cor</span>
            <span class="filter-count">${colorOptions.length}</span>
          </div>
          <div class="filter-actions filter-mini-actions">
            <button type="button" data-filter-select="color-all">Selecionar tudo</button>
            <button type="button" data-filter-select="color-none">Selecionar nada</button>
          </div>
          <div class="filter-options filter-color-options">
            ${colorOptions.map((option) => {
              const noColor = option.value === '__none__';
              const label = noColor ? `Sem cor (${option.count})` : `${option.value.toUpperCase()} (${option.count})`;
              const swatch = noColor
                ? '<span class="filter-color-swatch is-empty"></span>'
                : `<span class="filter-color-swatch" style="--filter-color:${esc(option.value)}"></span>`;
              return `<label><input type="checkbox" data-filter-kind="color" value="${esc(option.value)}" ${currentColors.has(option.value) ? 'checked' : ''}> ${swatch}<span>${esc(label)}</span></label>`;
            }).join('')}
          </div>
        </section>
      </div>
      <div class="filter-actions filter-footer">
        <button type="button" data-filter-clear="${esc(columnKey)}">Limpar</button>
        <button type="button" data-filter-apply="${esc(columnKey)}">Aplicar</button>
      </div>`;
    const rect = anchor.getBoundingClientRect();
    filterMenu.hidden = false;
    const width = filterMenu.offsetWidth;
    const height = filterMenu.offsetHeight;
    const left = Math.max(8, Math.min(rect.left, window.innerWidth - width - 8));
    const top = Math.max(8, Math.min(rect.bottom + 6, window.innerHeight - height - 8));
    filterMenu.style.left = `${left}px`;
    filterMenu.style.top = `${top}px`;
  }

  function exportCsv() {
    const columns = state.columns;
    const rows = getVisibleRows();
    const lines = [
      columns.map((column) => column.label),
      ...rows.map((row) => columns.map((column) => valueOf(row, column)))
    ];
    const csv = lines
      .map((line) => line.map((value) => `"${String(value ?? '').replaceAll('"', '""')}"`).join(','))
      .join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `cotacao-${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  }

  async function loadDiagnostics() {
    const [diagnostics, backups, google] = await Promise.all([
      api('/api/diagnostics'),
      api('/api/backups'),
      api('/api/google-sheets/status')
    ]);
    backupSelect.innerHTML = (backups.backups || [])
      .map((backup) => `<option value="${esc(backup.name)}">${esc(backup.name)} (${Math.round(backup.bytes / 1024)} KB)</option>`)
      .join('');
    diagnosticsOutput.textContent = JSON.stringify({ diagnostics, google, backups: backups.backups }, null, 2);
  }

  function showDiagnosticsError(error) {
    diagnosticsOutput.textContent = JSON.stringify({
      ok: false,
      status: error?.status || 0,
      error: error?.message || 'Falha na acao.'
    }, null, 2);
    status(error?.message || 'Falha na acao.', 'error');
  }

  function bindSheetTypography() {
    const bold = document.getElementById('sheetBold');
    const boldKey = 'wimi.cotacao.sheetBold';
    function setBold(enabled) {
      bold.setAttribute('aria-pressed', String(enabled));
      table.style.setProperty('--sheet-weight', enabled ? '700' : '400');
    }
    try { setBold(localStorage.getItem(boldKey) !== 'false'); } catch { setBold(true); }
    bold.addEventListener('click', () => {
      const enabled = bold.getAttribute('aria-pressed') !== 'true';
      setBold(enabled);
      try { localStorage.setItem(boldKey, String(enabled)); } catch { /* Tab only. */ }
      scheduleSheetAutosize();
    });
    for (const [id, property, unit] of [['sheetFont', '--sheet-font', ''], ['sheetSize', '--sheet-size', 'px'], ['sheetHeight', '--sheet-height', 'px']]) {
      const control = document.getElementById(id);
      const key = 'wimi.cotacao.' + id;
      try {
        const saved = localStorage.getItem(key);
        if (Array.from(control.options).some(option => option.value === saved)) control.value = saved;
      } catch { /* Storage can be disabled on shared terminals. */ }
      table.style.setProperty(property, control.value + unit);
      control.addEventListener('change', () => {
        table.style.setProperty(property, control.value + unit);
        try { localStorage.setItem(key, control.value); } catch { /* Keep the selection for this tab. */ }
        if (id === 'sheetHeight') {
          rowHeights.clear();
          for (const header of table.querySelectorAll('th.row-index')) {
            header.style.removeProperty('--row-height');
            header.querySelector('.row-resize-handle').setAttribute('aria-valuenow', control.value);
          }
          return;
        }
        scheduleSheetAutosize();
      });
    }
  }

  function defaultRowHeight() {
    return parseInt(table.style.getPropertyValue('--sheet-height'), 10) || 42;
  }

  function setRowHeight(handle, height) {
    const header = handle.closest('.row-index');
    const rowId = header.dataset.rowId;
    const pixels = Math.min(400, Math.max(42, Math.round(height)));
    if (height === null || pixels === defaultRowHeight()) {
      rowHeights.delete(rowId);
      header.style.removeProperty('--row-height');
    } else {
      rowHeights.set(rowId, pixels);
      header.style.setProperty('--row-height', pixels + 'px');
    }
    handle.setAttribute('aria-valuenow', String(rowHeights.get(rowId) || defaultRowHeight()));
  }

  function bindRowResize() {
    table.addEventListener('pointerdown', event => {
      const handle = event.target.closest('.row-resize-handle');
      if (!handle || event.button !== 0 || !event.isPrimary) return;
      event.preventDefault();
      const header = handle.closest('.row-index');
      const startHeight = header.offsetHeight;
      const original = rowHeights.get(header.dataset.rowId) ?? null;
      handle.setPointerCapture(event.pointerId);
      handle.classList.add('is-dragging');
      const move = current => {
        const delta = current.clientY - event.clientY;
        if (current.pointerId === event.pointerId) setRowHeight(handle, delta ? startHeight + delta : original);
      };
      const finish = current => {
        if (current.pointerId !== event.pointerId) return;
        if (current.type === 'pointercancel') setRowHeight(handle, original);
        handle.classList.remove('is-dragging');
        handle.removeEventListener('pointermove', move);
        handle.removeEventListener('pointercancel', finish);
        handle.removeEventListener('lostpointercapture', finish);
      };
      handle.addEventListener('pointermove', move);
      handle.addEventListener('pointercancel', finish);
      handle.addEventListener('lostpointercapture', finish);
    });
    table.addEventListener('keydown', event => {
      const handle = event.target.closest('.row-resize-handle');
      if (!handle || !['ArrowUp', 'ArrowDown', 'Home', 'Enter'].includes(event.key)) return;
      event.preventDefault();
      event.stopPropagation();
      const delta = event.key === 'ArrowUp' ? -8 : event.key === 'ArrowDown' ? 8 : 0;
      setRowHeight(handle, delta ? Number(handle.getAttribute('aria-valuenow')) + delta : null);
    });
  }

  function bindEvents() {
    bindRowResize();
    bindSheetTypography();
    table.tabIndex = -1;
    table.addEventListener('mousedown', async (event) => {
      if (event.target.closest('.column-title-editor, .row-resize-handle')) return;
      if (event.button === 0 && !state.editing && !state.renamingColumn
          && !event.target.closest('button') && event.target.closest('td.sheet-cell, th')) {
        table.focus({ preventScroll: true });
      }
      if (state.renamingColumn) {
        await commitColumnRename(true);
      }
      const fillHandle = event.target.closest('.fill-handle');
      if (fillHandle && event.button === 0) {
        event.preventDefault();
        event.stopPropagation();
        if (state.editing) await commitEdit();
        state.fillDragging = true;
        clearFillPreview();
        document.body.classList.add('is-fill-dragging');
        return;
      }
      if (event.target.closest('.filter-button')) return;
      const resizeHandle = event.target.closest('.resize-handle');
      if (resizeHandle && event.button === 0) {
        startColumnResize(event, resizeHandle.dataset.resizeColumn);
        return;
      }
      const header = event.target.closest('th[data-column-key]');
      if (header && event.button === 0 && !(state.paintColor || state.eraser)) {
        event.preventDefault();
        state.headerDragging = { type: 'column', anchorKey: header.dataset.columnKey };
        scheduleColumnSelection(header.dataset.columnKey);
        return;
      }
      if (header && (state.paintColor || state.eraser)) {
        event.preventDefault();
        const columnKey = header.dataset.columnKey;
        const erase = state.eraser;
        const color = state.paintColor;
        clearPaintMode();
        if (erase) await eraseColumn(columnKey);
        else await colorColumn(columnKey, color);
        return;
      }
      const rowHeader = event.target.closest('.row-index');
      if (rowHeader && event.button === 0 && !(state.paintColor || state.eraser)) {
        event.preventDefault();
        if (state.editing) commitEdit().catch(console.error);
        state.headerDragging = { type: 'row', anchorRowId: rowHeader.dataset.rowId };
        selectRow(rowHeader.dataset.rowId);
        return;
      }
      if (rowHeader && (state.paintColor || state.eraser)) {
        event.preventDefault();
        const rowId = rowHeader.dataset.rowId;
        const erase = state.eraser;
        const color = state.paintColor;
        clearPaintMode();
        if (erase) await eraseRow(rowId);
        else await colorRow(rowId, color);
        return;
      }
      const cell = event.target.closest('td.sheet-cell');
      if (!cell || event.button !== 0) return;
      if (event.target.closest('.sheet-input')) {
        const sameEditingCell = state.editing
          && state.editing.rowId === cell.dataset.rowId
          && state.editing.columnKey === cell.dataset.columnKey;
        if (sameEditingCell || event.detail >= 2) return;
      }
      event.preventDefault();
      if (state.paintColor || state.eraser) {
        setSelection(cell.dataset.rowId, cell.dataset.columnKey, event.shiftKey);
        const erase = state.eraser;
        const color = state.paintColor;
        clearPaintMode();
        if (erase) await eraseSelection();
        else await applyColorToSelection(color);
        return;
      }
      if (state.editing) commitEdit().catch(console.error);
      state.dragging = true;
      setSelection(cell.dataset.rowId, cell.dataset.columnKey, event.shiftKey);
    });

    table.addEventListener('mouseover', (event) => {
      if (!state.headerDragging) return;
      const header = event.target.closest('th[data-column-key]');
      if (state.headerDragging.type === 'column' && header) {
        selectColumnRange(state.headerDragging.anchorKey, header.dataset.columnKey);
        return;
      }
      const rowHeader = event.target.closest('.row-index');
      if (state.headerDragging.type === 'row' && rowHeader) {
        selectRowRange(state.headerDragging.anchorRowId, rowHeader.dataset.rowId);
      }
    });

    table.addEventListener('click', (event) => {
      const button = event.target.closest('.filter-button');
      if (!button) return;
      if (!filterMenu.hidden && filterMenu.dataset.column === button.dataset.filterColumn) {
        filterMenu.hidden = true;
        return;
      }
      filterMenu.dataset.column = button.dataset.filterColumn;
      openFilter(button.dataset.filterColumn, button);
    });

    table.addEventListener('dblclick', (event) => {
      const rowHandle = event.target.closest('.row-resize-handle');
      if (rowHandle) {
        event.preventDefault();
        setRowHeight(rowHandle, null);
        return;
      }
      const columnHandle = event.target.closest('.resize-handle');
      if (columnHandle) {
        event.preventDefault();
        fitColumnToContent(columnHandle);
        return;
      }
      if (event.target.closest('.filter-button, .column-title-editor')) return;
      const header = event.target.closest('th[data-column-key]');
      if (header) {
        event.preventDefault();
        event.stopPropagation();
        clearHeaderSelectTimer();
        beginColumnRename(header.dataset.columnKey).catch(console.error);
        return;
      }
      const cell = event.target.closest('td.sheet-cell');
      if (cell) {
        if (state.editing
          && state.editing.rowId === cell.dataset.rowId
          && state.editing.columnKey === cell.dataset.columnKey) {
          return;
        }
        event.preventDefault();
        const input = cell.querySelector('.sheet-input');
        const valueLength = input?.value?.length || 0;
        const selectionStart = Number.isInteger(input?.selectionStart) ? input.selectionStart : valueLength;
        const selectionEnd = Number.isInteger(input?.selectionEnd) ? input.selectionEnd : selectionStart;
        const fullSelection = valueLength > 0 && selectionStart === 0 && selectionEnd === valueLength;
        const noPreservedCaret = valueLength > 0 && selectionStart === 0 && selectionEnd === 0;
        beginEdit(cell.dataset.rowId, cell.dataset.columnKey, null, {
          selectionMode: (fullSelection || noPreservedCaret) ? 'end' : 'range',
          selectionRange: { start: selectionStart, end: selectionEnd }
        }).catch(console.error);
      }
    });

    table.addEventListener('input', (event) => {
      if (!event.target.classList?.contains('sheet-input')) return;
      scheduleAutosizeInput(event.target);
      updateCellBar();
      if (!event.isComposing) markActiveEditDirty(event.target);
    });

    table.addEventListener('contextmenu', (event) => {
      const cell = event.target.closest('td.sheet-cell');
      const header = event.target.closest('th[data-column-key]');
      if (cell) return openContextMenu(event, cell.dataset.rowId, cell.dataset.columnKey);
      if (header) return openContextMenu(event, state.activeCell?.rowId, header.dataset.columnKey);
      return null;
    });

    table.addEventListener('keydown', (event) => {
      if (!state.editing) return;
      if (event.isComposing) return;
      const arrowMove = arrowMoveForKey(event.key);
      if (arrowMove && shouldCommitEditWithArrow(event)) {
        event.preventDefault();
        event.stopPropagation();
        commitEdit(arrowMove).catch(console.error);
      } else if (event.key === 'Enter') {
        event.preventDefault();
        event.stopPropagation();
        commitEdit({ row: 1, col: 0 }).catch(console.error);
      } else if (event.key === 'Tab') {
        event.preventDefault();
        event.stopPropagation();
        commitEdit({ row: 0, col: event.shiftKey ? -1 : 1 }).catch(console.error);
      } else if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        cancelEdit();
      }
    }, true);

    document.addEventListener('mousemove', (event) => {
      if (state.fillDragging) {
        const target = document.elementFromPoint(event.clientX, event.clientY)?.closest('td.sheet-cell');
        updateFillPreview(target ? { rowId: target.dataset.rowId, columnKey: target.dataset.columnKey } : null);
        return;
      }
      if (!state.resizing) return;
      const width = state.resizing.startWidth + event.clientX - state.resizing.startX;
      const nextWidth = applyColumnWidth(state.resizing.columnKey, width, { autosize: false });
      updateResizeFeedback(state.resizing.columnKey, nextWidth, event.clientX);
    });

    document.addEventListener('mouseup', (event) => {
      if (state.resizing) {
        const { columnKey, currentWidth, startWidth } = state.resizing;
        const width = currentWidth || colByKey(columnKey)?.width || 160;
        state.resizing = null;
        document.body.classList.remove('is-resizing-column');
        hideResizeFeedback();
        if (width !== startWidth) {
          scheduleColumnAutosize(columnKey);
          saveColumnWidth(columnKey, width, startWidth);
        }
      }
      if (state.fillDragging) {
        state.fillDragging = null;
        document.body.classList.remove('is-fill-dragging');
        const target = document.elementFromPoint(event.clientX, event.clientY)?.closest('td.sheet-cell');
        const targetCell = target
          ? { rowId: target.dataset.rowId, columnKey: target.dataset.columnKey }
          : state.fillPreviewCell;
        clearFillPreview();
        if (targetCell) applyFillHandle(targetCell).catch(console.error);
      }
      state.dragging = false;
      state.headerDragging = null;
    });

    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') {
        closeMenus();
        paintPalette.hidden = true;
        clearPaintMode();
      }
      if (event.target.closest?.('button, a, dialog, #filterMenu, #contextMenu, .row-resize-handle')) return;
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'f' && !state.editing) {
        event.preventDefault();
        searchInput.focus();
        searchInput.select();
        return;
      }
      if (isTextEntryTarget(event.target) || state.editing) return;
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') {
        event.preventDefault();
        if (event.shiftKey) redo().catch(console.error);
        else undo().catch(console.error);
        return;
      }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'y') {
        event.preventDefault();
        redo().catch(console.error);
        return;
      }
      if (event.key === 'F4' && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
        event.preventDefault();
        repeatLastAction().catch(console.error);
        return;
      }
      if (!state.activeCell) return;
      if (event.key === 'ArrowUp') {
        event.preventDefault();
        moveActive(-1, 0, event.shiftKey);
      } else if (event.key === 'ArrowDown') {
        event.preventDefault();
        moveActive(1, 0, event.shiftKey);
      } else if (event.key === 'ArrowLeft') {
        event.preventDefault();
        moveActive(0, -1, event.shiftKey);
      } else if (event.key === 'ArrowRight') {
        event.preventDefault();
        moveActive(0, 1, event.shiftKey);
      } else if (event.key === 'Enter') {
        event.preventDefault();
        moveActive(event.shiftKey ? -1 : 1, 0, false);
      } else if (event.key === 'F2') {
        event.preventDefault();
        beginEdit(state.activeCell.rowId, state.activeCell.columnKey, null, { selectionMode: 'end' }).catch(console.error);
      } else if (event.key === 'Backspace' || event.key === 'Delete') {
        event.preventDefault();
        deleteSelectedValues().catch(console.error);
      } else if (!event.ctrlKey && !event.metaKey && !event.altKey && event.key.length === 1) {
        event.preventDefault();
        beginEdit(state.activeCell.rowId, state.activeCell.columnKey, event.key).catch(console.error);
      }
    });

    document.addEventListener('paste', (event) => {
      if (isTextEntryTarget(event.target)) return;
      if (state.editing || !state.activeCell) return;
      const text = event.clipboardData?.getData('text/plain') || '';
      if (!text) return;
      event.preventDefault();
      pasteMatrix(text).catch(error => status(error.message || 'Confira a colagem antes de repetir.', 'error'));
    });

    document.addEventListener('copy', (event) => {
      if (isTextEntryTarget(event.target) || state.editing || !state.activeCell) return;
      const text = selectedMatrixTsv();
      if (!text) return;
      event.preventDefault();
      event.clipboardData?.setData('text/plain', text);
    });

    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') {
        if (hasDirtyActiveEdit()) flushActiveEditAutosave().catch(console.error);
        return;
      }
    });

    window.addEventListener('pagehide', () => {
      if (hasDirtyActiveEdit()) flushActiveEditAutosave().catch(console.error);
    });

    window.addEventListener('beforeunload', (event) => {
      if (!hasUnsavedWork()) return;
      if (hasDirtyActiveEdit()) flushActiveEditAutosave().catch(console.error);
      event.preventDefault();
      event.returnValue = '';
    });

    document.addEventListener('click', (event) => {
      if (!event.target.closest('#contextMenu') && !event.target.closest('.filter-button') && !event.target.closest('#filterMenu') && !event.target.closest('#paintPalette') && !event.target.closest('.paint-tools')) {
        closeMenus();
        if (paintPalette) paintPalette.hidden = true;
      }
    });

    contextMenu.addEventListener('click', (event) => {
      const button = event.target.closest('[data-action]');
      if (!button) return;
      if (button.dataset.action === 'open-palette') {
        const rect = contextMenu.getBoundingClientRect();
        openPalette({ x: rect.right + 8, y: rect.top });
        return;
      }
      if (button.dataset.action === 'erase-color') {
        contextMenu.hidden = true;
        eraseSelection().catch(console.error);
        return;
      }
      handleContextAction(button.dataset.action).catch(console.error);
    });

    filterMenu.addEventListener('change', (event) => {
      const colorInput = event.target.closest('input[data-filter-kind="color"]');
      if (!colorInput || colorInput.checked) return;
      const colorInputs = Array.from(filterMenu.querySelectorAll('input[data-filter-kind="color"]'));
      const wasAllSelected = colorInputs.every((input) => input === colorInput || input.checked);
      if (!wasAllSelected) return;
      colorInputs.forEach((input) => {
        input.checked = input === colorInput;
      });
    });

    filterMenu.addEventListener('click', (event) => {
      const select = event.target.closest('[data-filter-select]');
      if (select) {
        const [kind, stateName] = String(select.dataset.filterSelect || '').split('-');
        const checked = stateName === 'all';
        filterMenu.querySelectorAll(`input[data-filter-kind="${kind}"]`).forEach((input) => {
          input.checked = checked;
        });
        return;
      }
      const apply = event.target.closest('[data-filter-apply]');
      if (apply) {
        const values = Array.from(filterMenu.querySelectorAll('input[data-filter-kind="value"]:checked')).map((input) => input.value);
        const colorValues = Array.from(filterMenu.querySelectorAll('input[data-filter-kind="color"]:checked')).map((input) => input.value);
        const columnKey = apply.dataset.filterApply;
        const before = cloneFilter(state.filters[columnKey]);
        const beforeColor = cloneFilter(state.colorFilters[columnKey]);
        state.filters[columnKey] = new Set(values);
        state.colorFilters[columnKey] = new Set(colorValues);
        filterMenu.hidden = true;
        clearPinnedRows();
        pushHistory({
          type: 'filter',
          columnKey,
          before,
          after: cloneFilter(state.filters[columnKey]),
          beforeColor,
          afterColor: cloneFilter(state.colorFilters[columnKey])
        });
        renderTable();
        updatePresence(false);
        return;
      }
      const clear = event.target.closest('[data-filter-clear]');
      if (clear) {
        const columnKey = clear.dataset.filterClear;
        const before = cloneFilter(state.filters[columnKey]);
        const beforeColor = cloneFilter(state.colorFilters[columnKey]);
        state.filters[columnKey] = null;
        state.colorFilters[columnKey] = null;
        filterMenu.hidden = true;
        clearPinnedRows();
        pushHistory({ type: 'filter', columnKey, before, after: null, beforeColor, afterColor: null });
        renderTable();
        updatePresence(false);
      }
    });

    if (searchInput) {
      searchInput.addEventListener('focus', () => {
        state.searchBeforeFocus = state.search;
      });

      searchInput.addEventListener('input', () => {
        state.search = searchInput.value;
        clearPinnedRows();
        renderTable();
        updatePresence(false);
      });

      searchInput.addEventListener('change', () => {
        if (state.searchBeforeFocus !== state.search) {
          pushHistory({ type: 'search', before: state.searchBeforeFocus, after: state.search });
          state.searchBeforeFocus = state.search;
        }
      });

      searchInput.addEventListener('blur', () => {
        if (state.searchBeforeFocus !== state.search) {
          pushHistory({ type: 'search', before: state.searchBeforeFocus, after: state.search });
          state.searchBeforeFocus = state.search;
        }
      });
    }

    paletteToggleButton.addEventListener('click', (event) => {
      event.stopPropagation();
      if (paintPalette.hidden) openPalette(paletteToggleButton);
      else paintPalette.hidden = true;
    });

    addRowsFooterButton.addEventListener('click', async () => {
      addRowsFooterButton.disabled = true;
      try {
        const added = await appendRows(5);
        if (hasActiveViewFilter()) {
          pinRowsForCurrentFilter(added);
          renderTable();
        }
        sheetWrap.scrollTo({ top: sheetWrap.scrollHeight, behavior: 'smooth' });
      } catch (error) {
        status(error.message || 'Confira as linhas antes de tentar novamente.', 'error');
      } finally {
        addRowsFooterButton.disabled = false;
      }
    });

    document.querySelectorAll('.paint-swatch').forEach((button) => {
      button.addEventListener('click', () => {
        state.paintColor = button.dataset.color;
        state.eraser = false;
        if (eraserButton) eraserButton.classList.remove('is-active');
        document.querySelectorAll('.paint-swatch').forEach((item) => item.classList.toggle('is-active', item === button));
        if (selectedCells().length) {
          const color = state.paintColor;
          clearPaintMode();
          applyColorToSelection(color)
            .then(() => {
              paintPalette.hidden = true;
            })
            .catch(console.error);
        } else {
          clearPaintMode();
        }
      });
    });

    if (eraserButton) {
      eraserButton.addEventListener('click', () => {
        state.eraser = true;
        state.paintColor = null;
        eraserButton.classList.add('is-active');
        document.querySelectorAll('.paint-swatch').forEach((item) => item.classList.remove('is-active'));
        if (selectedCells().length) {
          clearPaintMode();
          eraseSelection()
            .catch(console.error);
        }
      });
    }

    undoButton.addEventListener('click', () => undo().catch(console.error));
    redoButton.addEventListener('click', () => redo().catch(console.error));
    exportCsvButton.addEventListener('click', exportCsv);
    if (historyButton) {
      historyButton.addEventListener('click', () => openCellHistory().catch(console.error));
    }
    if (historyList) {
      historyList.addEventListener('click', (event) => {
        const button = event.target.closest('[data-history-restore]');
        if (!button) return;
        restoreHistoryItem(button.dataset.historyRestore).catch(console.error);
      });
    }

    rulesButton.addEventListener('click', () => {
      renderRules();
      rulesDialog.showModal();
    });
    addRuleButton.addEventListener('click', async () => {
      const data = await api('/api/rules', {
        method: 'POST',
        body: JSON.stringify({
          columnKey: ruleColumn.value,
          operator: ruleOperator.value,
          value: ruleValue.value,
          background: ruleBg.value,
          showTimestamp: ruleTimestamp?.checked === true,
          color: '#111827',
          clientId
        })
      });
      state.rules.push(data.rule);
      ruleValue.value = '';
      if (ruleTimestamp) ruleTimestamp.checked = false;
      renderRules();
      renderTable();
    });
    rulesList.addEventListener('click', async (event) => {
      const saveButton = event.target.closest('[data-rule-save]');
      if (saveButton) {
        const row = saveButton.closest('.rule-row');
        const data = await api(`/api/rules/${encodeURIComponent(saveButton.dataset.ruleSave)}`, {
          method: 'PATCH',
          body: JSON.stringify(readRuleRow(row))
        });
        state.rules = state.rules.map((rule) => (String(rule.id) === String(data.rule.id) ? data.rule : rule));
        renderRules();
        renderTable();
        return;
      }
      const deleteButton = event.target.closest('[data-rule-delete]');
      if (!deleteButton) return;
      await api(`/api/rules/${encodeURIComponent(deleteButton.dataset.ruleDelete)}`, {
        method: 'DELETE',
        body: JSON.stringify({ clientId })
      });
      state.rules = state.rules.filter((rule) => String(rule.id) !== String(deleteButton.dataset.ruleDelete));
      renderRules();
      renderTable();
    });

    if (diagnosticsButton) {
      diagnosticsButton.addEventListener('click', async () => {
        diagnosticsDialog.showModal();
        await loadDiagnostics();
      });
    }
    if (refreshDiagnosticsButton) refreshDiagnosticsButton.addEventListener('click', () => loadDiagnostics().catch(console.error));
    if (googleExportButton) {
      googleExportButton.addEventListener('click', async () => {
        const data = await api('/api/google-sheets/export', { method: 'POST', body: JSON.stringify({ clientId }) });
        diagnosticsOutput.textContent = JSON.stringify(data, null, 2);
      });
    }
    if (googleImportButton) {
      googleImportButton.addEventListener('click', async () => {
        if (!confirm('Importar do Google Sheets vai substituir as linhas atuais da Cotacao V2. Continuar?')) return;
        try {
          const data = await api('/api/google-sheets/import', { method: 'POST', body: JSON.stringify({ clientId }) });
          diagnosticsOutput.textContent = JSON.stringify(data, null, 2);
          await reloadSheet();
        } catch (error) {
          showDiagnosticsError(error);
        }
      });
    }
    if (createBackupButton) {
      createBackupButton.addEventListener('click', async () => {
        const data = await api('/api/backups', { method: 'POST', body: JSON.stringify({ clientId }) });
        diagnosticsOutput.textContent = JSON.stringify(data, null, 2);
        await loadDiagnostics();
      });
    }
    if (restoreBackupButton) {
      restoreBackupButton.addEventListener('click', async () => {
        const name = backupSelect.value;
        if (!name || !confirm(`Restaurar ${name}? As linhas atuais serao substituidas.`)) return;
        try {
          const data = await api(`/api/backups/${encodeURIComponent(name)}/restore`, {
            method: 'POST',
            body: JSON.stringify({ clientId })
          });
          diagnosticsOutput.textContent = JSON.stringify(data, null, 2);
          await reloadSheet();
        } catch (error) {
          showDiagnosticsError(error);
        }
      });
    }
  }

  updateUndoButtons();
  bindEvents();
  bootstrap().catch((error) => {
    console.error(error);
    status(error.message || 'Erro ao carregar', 'error');
  });
})();
