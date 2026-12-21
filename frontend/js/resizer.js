// ---- Draggable Column Resizers ----

export const COLUMN_WIDTHS_STORAGE_KEY = 'git-studio-column-widths';

export const COLUMN_CONFIGS = {
  'repo-rail': {
    storageKey: 'repoRail',
    cssVar: '--repo-rail-width',
    defaultWidth: 260,
    minWidth: 180,
    maxWidth: 480,
    targetSelector: '.repo-rail',
  },
  'git-sidebar': {
    storageKey: 'gitSidebar',
    cssVar: '--git-sidebar-width',
    defaultWidth: 330,
    minWidth: 220,
    maxWidth: 640,
    targetSelector: '.git-sidebar',
  },
};

export function clampWidth(value, min, max) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return min;
  return Math.round(Math.min(max, Math.max(min, value)));
}

export function loadColumnWidths() {
  const result = {};
  try {
    const raw = localStorage.getItem(COLUMN_WIDTHS_STORAGE_KEY);
    if (!raw) return result;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return result;
    for (const [key, cfg] of Object.entries(COLUMN_CONFIGS)) {
      const val = Number(parsed[cfg.storageKey]);
      if (Number.isFinite(val) && val > 0) {
        result[key] = clampWidth(val, cfg.minWidth, cfg.maxWidth);
      }
    }
  } catch {
    // Ignore malformed localStorage data
  }
  return result;
}

export function saveColumnWidths(widths) {
  try {
    const existing = {};
    const raw = localStorage.getItem(COLUMN_WIDTHS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') Object.assign(existing, parsed);
    }
    for (const [key, width] of Object.entries(widths)) {
      const cfg = COLUMN_CONFIGS[key];
      if (!cfg) continue;
      existing[cfg.storageKey] = clampWidth(width, cfg.minWidth, cfg.maxWidth);
    }
    localStorage.setItem(COLUMN_WIDTHS_STORAGE_KEY, JSON.stringify(existing));
  } catch {
    // Ignore storage quota or access errors
  }
}

export function applyColumnWidth(key, width, { persist = false } = {}) {
  const cfg = COLUMN_CONFIGS[key];
  if (!cfg) return null;
  const clamped = clampWidth(width, cfg.minWidth, cfg.maxWidth);
  document.documentElement.style.setProperty(cfg.cssVar, `${clamped}px`);
  if (persist) {
    saveColumnWidths({ [key]: clamped });
  }
  return clamped;
}

export function resetColumnWidth(key, { persist = true } = {}) {
  const cfg = COLUMN_CONFIGS[key];
  if (!cfg) return null;
  return applyColumnWidth(key, cfg.defaultWidth, { persist });
}

function getCurrentColumnWidth(resizerEl, key) {
  const cfg = COLUMN_CONFIGS[key];
  if (!cfg) return 0;

  // Prefer the previous sibling element's rendered width if available
  const prev = resizerEl.previousElementSibling;
  if (prev && typeof prev.getBoundingClientRect === 'function') {
    const rectWidth = prev.getBoundingClientRect().width;
    if (rectWidth > 0) return rectWidth;
  }

  // Fallback to CSS custom property if set
  const inlineVar = document.documentElement.style.getPropertyValue(cfg.cssVar);
  const parsedVar = Number.parseFloat(inlineVar);
  if (Number.isFinite(parsedVar) && parsedVar > 0) return parsedVar;

  // Fallback to stored or default width
  const stored = loadColumnWidths();
  return stored[key] ?? cfg.defaultWidth;
}

function bindResizerHandle(resizerEl) {
  if (!resizerEl || resizerEl.dataset.resizerBound === 'true') return;
  const key = resizerEl.dataset.resizer;
  const cfg = COLUMN_CONFIGS[key];
  if (!cfg) return;

  resizerEl.dataset.resizerBound = 'true';

  const onMouseDown = (e) => {
    if (e.button !== 0) return;
    e.preventDefault();

    const startX = e.clientX;
    const startWidth = getCurrentColumnWidth(resizerEl, key);
    let latestWidth = clampWidth(startWidth, cfg.minWidth, cfg.maxWidth);

    resizerEl.classList.add('dragging');
    document.body.classList.add('is-resizing-columns');

    const onMouseMove = (moveEvent) => {
      const delta = moveEvent.clientX - startX;
      latestWidth = applyColumnWidth(key, startWidth + delta, { persist: false });
    };

    const onMouseUp = () => {
      document.removeEventListener('mousemove', onMouseMove);
      document.removeEventListener('mouseup', onMouseUp);
      resizerEl.classList.remove('dragging');
      document.body.classList.remove('is-resizing-columns');
      applyColumnWidth(key, latestWidth, { persist: true });
    };

    document.addEventListener('mousemove', onMouseMove);
    document.addEventListener('mouseup', onMouseUp);
  };

  const onDoubleClick = () => {
    resetColumnWidth(key, { persist: true });
  };

  const onKeyDown = (e) => {
    const step = e.shiftKey ? 30 : 10;
    if (e.key === 'ArrowLeft') {
      e.preventDefault();
      const current = getCurrentColumnWidth(resizerEl, key);
      applyColumnWidth(key, current - step, { persist: true });
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      const current = getCurrentColumnWidth(resizerEl, key);
      applyColumnWidth(key, current + step, { persist: true });
    } else if (e.key === 'Home') {
      e.preventDefault();
      resetColumnWidth(key, { persist: true });
    }
  };

  resizerEl.addEventListener('mousedown', onMouseDown);
  resizerEl.addEventListener('dblclick', onDoubleClick);
  resizerEl.addEventListener('keydown', onKeyDown);
}

export function initColumnResizers(root = document) {
  const saved = loadColumnWidths();
  for (const [key, width] of Object.entries(saved)) {
    applyColumnWidth(key, width, { persist: false });
  }

  const handles = root.querySelectorAll('.col-resizer[data-resizer]');
  handles.forEach((handle) => bindResizerHandle(handle));
  return handles.length;
}
