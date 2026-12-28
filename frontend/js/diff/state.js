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

let diffWrapLines = true;
let diffSplitView = false;
let activeDiffMenuCleanup = null;
export const renderedUnifiedDiffs = new WeakMap();
let activeHistorySplitRerender = null;
let unifiedDiffRerender = null;

export const splitScrollSyncers = new WeakMap();

export function getDiffWrapLines() {
  return diffWrapLines;
}

export function getDiffSplitView() {
  return diffSplitView;
}

export function getActiveDiffMenuCleanup() {
  return activeDiffMenuCleanup;
}

export function setActiveDiffMenuCleanup(cleanup) {
  activeDiffMenuCleanup = cleanup;
}

export function setActiveHistorySplitRerender(fn) {
  activeHistorySplitRerender = fn;
}

export function setUnifiedDiffRerender(fn) {
  unifiedDiffRerender = fn;
}

export function closeDiffOptionsMenu() {
  if (activeDiffMenuCleanup) {
    const cleanup = activeDiffMenuCleanup;
    activeDiffMenuCleanup = null;
    cleanup();
  }
}

export function syncSplitTableScroll(tableEl) {
  const fn = tableEl && splitScrollSyncers.get(tableEl);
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
    if (b && b.classList) b.classList.toggle('wrap-lines', diffWrapLines);
  });
  document.querySelectorAll('.git-diff-wrap-btn').forEach((btn) => {
    btn.classList.toggle('active', diffWrapLines);
    btn.setAttribute('aria-pressed', diffWrapLines ? 'true' : 'false');
  });
  syncAllSplitTablesScroll();
}

export function toggleDiffWrapLines() {
  diffWrapLines = !diffWrapLines;
  syncDiffWrapUI();
}

export function syncDiffSplitUI() {
  /* v8 ignore next */
  if (typeof document === 'undefined') return;
  const bodies = [el && el.changesDiffBody, el && el.historyDiffBody, el && el.stashDiffBody];
  bodies.forEach((b) => {
    if (b && b.classList) b.classList.toggle('git-diff-split', diffSplitView);
  });
  document.querySelectorAll('.git-diff-split-btn').forEach((btn) => {
    btn.classList.toggle('active', diffSplitView);
    btn.setAttribute('aria-pressed', diffSplitView ? 'true' : 'false');
  });
}

export function toggleDiffSplitView() {
  diffSplitView = !diffSplitView;
  syncDiffSplitUI();
  const unifiedTargets = [el && el.changesDiffBody, el && el.stashDiffBody];
  unifiedTargets.forEach((container) => {
    if (!container) return;
    const saved = renderedUnifiedDiffs.get(container);
    if (saved && typeof saved.diffText === 'string' && container.dataset.diffRendered === '1') {
      if (typeof unifiedDiffRerender === 'function') {
        unifiedDiffRerender(container, saved.diffText, saved.filePath, saved.expandCtx);
      }
    }
  });
  if (typeof activeHistorySplitRerender === 'function') {
    activeHistorySplitRerender();
  }
}
