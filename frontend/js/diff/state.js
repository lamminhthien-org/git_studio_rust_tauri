import { el } from '../dom.js';

export const MAX_INITIAL_DIFF_LINES = 2000;
export const COLLAPSE_FREE_THRESHOLD = 500;
export const EXPAND_ALL_FRAME_LINE_BUDGET = 2000;
export const DIFF_EXPAND_STEP = 20;

export const EXPAND_UP_ICON =
  '<svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">' +
  '<path d="M8 2.5 4.25 6.25h2.5V9.5h2.5V6.25h2.5L8 2.5Z"/>' +
  '<path d="M2 11.5h2v1.5H2v-1.5Zm3.33 0h2v1.5h-2v-1.5Zm3.34 0h2v1.5h-2v-1.5Zm3.33 0h2v1.5h-2v-1.5Z"/>' +
  '</svg>';

export const EXPAND_DOWN_ICON =
  '<svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">' +
  '<path d="M2 3h2v1.5H2V3Zm3.33 0h2v1.5h-2V3Zm3.34 0h2v1.5h-2V3Zm3.33 0h2v1.5h-2V3Z"/>' +
  '<path d="M8 13.5 11.75 9.75h-2.5V6.5h-2.5v3.25h-2.5L8 13.5Z"/>' +
  '</svg>';

export const EXPAND_ALL_ICON =
  '<svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">' +
  '<path d="M8 1.5 4.75 4.75h2.25v2h2v-2h2.25L8 1.5Zm0 13 3.25-3.25H9v-2H7v2H4.75L8 14.5Z"/>' +
  '</svg>';

export const diffState = {
  wrapLines: true,
  splitView: false,
  activeDiffMenuCleanup: null,
  renderedUnifiedDiffs: new WeakMap(),
  activeHistorySplitRerender: null,
  unifiedRerenderer: null,
  splitScrollSyncers: new WeakMap(),
};

export function closeDiffOptionsMenu() {
  if (diffState.activeDiffMenuCleanup) {
    const cleanup = diffState.activeDiffMenuCleanup;
    diffState.activeDiffMenuCleanup = null;
    cleanup();
  }
}

export function syncSplitTableScroll(tableEl) {
  const fn = tableEl && diffState.splitScrollSyncers.get(tableEl);
  if (typeof fn === 'function') fn();
}

export function syncAllSplitTablesScroll() {
  /* v8 ignore next */
  if (typeof document === 'undefined') return;
  document.querySelectorAll('.git-diff-split-table').forEach((tbl) => syncSplitTableScroll(tbl));
}

export function syncDiffWrapUI() {
  /* v8 ignore next */
  if (typeof document === 'undefined') return;
  const bodies = [el && el.changesDiffBody, el && el.historyDiffBody, el && el.stashDiffBody];
  bodies.forEach((b) => {
    if (b && b.classList) b.classList.toggle('wrap-lines', diffState.wrapLines);
  });
  document.querySelectorAll('.git-diff-wrap-btn').forEach((btn) => {
    btn.classList.toggle('active', diffState.wrapLines);
    btn.setAttribute('aria-pressed', diffState.wrapLines ? 'true' : 'false');
  });
  syncAllSplitTablesScroll();
}

export function toggleDiffWrapLines() {
  diffState.wrapLines = !diffState.wrapLines;
  syncDiffWrapUI();
}

export function syncDiffSplitUI() {
  /* v8 ignore next */
  if (typeof document === 'undefined') return;
  const bodies = [el && el.changesDiffBody, el && el.historyDiffBody, el && el.stashDiffBody];
  bodies.forEach((b) => {
    if (b && b.classList) b.classList.toggle('git-diff-split', diffState.splitView);
  });
  document.querySelectorAll('.git-diff-split-btn').forEach((btn) => {
    btn.classList.toggle('active', diffState.splitView);
    btn.setAttribute('aria-pressed', diffState.splitView ? 'true' : 'false');
  });
}

export function toggleDiffSplitView() {
  diffState.splitView = !diffState.splitView;
  syncDiffSplitUI();
  const unifiedTargets = [el && el.changesDiffBody, el && el.stashDiffBody];
  unifiedTargets.forEach((container) => {
    if (!container) return;
    const saved = diffState.renderedUnifiedDiffs.get(container);
    if (
      saved &&
      typeof saved.diffText === 'string' &&
      container.dataset.diffRendered === '1' &&
      typeof diffState.unifiedRerenderer === 'function'
    ) {
      diffState.unifiedRerenderer(container, saved.diffText, saved.filePath, saved.expandCtx);
    }
  });
  if (typeof diffState.activeHistorySplitRerender === 'function') {
    diffState.activeHistorySplitRerender();
  }
}

export function openDiffOptionsMenu(diffGearBtn, bodyEl) {
  if (document.getElementById('gitDiffOptionsMenu')) {
    closeDiffOptionsMenu();
    return;
  }
  closeDiffOptionsMenu();
  const rect = diffGearBtn.getBoundingClientRect();
  const menu = document.createElement('div');
  menu.id = 'gitDiffOptionsMenu';
  menu.className = 'ghd-dropdown-menu';
  menu.style.position = 'fixed';
  menu.style.top = (rect.bottom + 4) + 'px';
  menu.style.right = (window.innerWidth - rect.right) + 'px';
  menu.style.zIndex = '1000';
  const options = [
    { label: 'Wrap Lines', key: 'wrapLines' },
    { label: 'Hide Whitespace Changes', key: 'hideWhitespace' },
    { label: 'Show Side-by-Side (Split)', key: 'splitDiff' },
  ];
  options.forEach((opt) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'ghd-dropdown-item';
    const active = opt.key === 'wrapLines'
      ? diffState.wrapLines
      : opt.key === 'splitDiff'
        ? diffState.splitView
        : bodyEl.dataset[opt.key] === '1';
    btn.textContent = (active ? '✓ ' : '  ') + opt.label;
    btn.onclick = () => {
      if (opt.key === 'wrapLines') {
        toggleDiffWrapLines();
      } else if (opt.key === 'splitDiff') {
        toggleDiffSplitView();
      } else {
        bodyEl.dataset[opt.key] = active ? '0' : '1';
      }
      closeDiffOptionsMenu();
    };
    menu.appendChild(btn);
  });
  document.body.appendChild(menu);
  const closeMenu = (ev) => {
    if (!menu.contains(ev.target) && ev.target !== diffGearBtn) {
      closeDiffOptionsMenu();
    }
  };
  const timerId = setTimeout(() => {
    /* v8 ignore next */
    if (diffState.activeDiffMenuCleanup) document.addEventListener('click', closeMenu);
  }, 0);
  diffState.activeDiffMenuCleanup = () => {
    clearTimeout(timerId);
    document.removeEventListener('click', closeMenu);
    menu.remove();
  };
}

/* v8 ignore start */
if (typeof document !== 'undefined') {
  const changesWrapBtn = document.getElementById('gitChangesWrapBtn');
  if (changesWrapBtn) changesWrapBtn.onclick = toggleDiffWrapLines;
  const stashWrapBtn = document.getElementById('gitStashWrapBtn');
  if (stashWrapBtn) stashWrapBtn.onclick = toggleDiffWrapLines;
  const changesSplitBtn = document.getElementById('gitChangesSplitBtn');
  if (changesSplitBtn) changesSplitBtn.onclick = toggleDiffSplitView;
  const stashSplitBtn = document.getElementById('gitStashSplitBtn');
  if (stashSplitBtn) stashSplitBtn.onclick = toggleDiffSplitView;
}
/* v8 ignore stop */
