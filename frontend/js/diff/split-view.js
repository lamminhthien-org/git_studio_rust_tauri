import { detectLanguage, extractDiffHeaderPath, highlightCodeLine } from '../syntax.js';
import {
  getDiffWrapLines,
  getDiffSplitView,
  renderedUnifiedDiffs,
  splitScrollSyncers,
  syncSplitTableScroll,
} from './state.js';
import { parseSplitDiffRows, resolveSplitLangAtIndex, annotateHunkRows } from './line-parser.js';
import { buildHunkExpandRow, buildBottomExpandRow } from './expand.js';
import { renderChunkedDiff, renderDiffLinesChunked } from './unified-view.js';

export function buildSplitDiffFragment(rows, start = 0, end = rows.length, filePath = '', expandCtx = null) {
  const frag = document.createDocumentFragment();
  const limit = Math.min(end, rows.length);
  let lang = resolveSplitLangAtIndex(rows, start, filePath);
  for (let i = start; i < limit; i++) {
    const row = rows[i];
    if (row.type === 'expand-bottom') {
      if (expandCtx) {
        frag.appendChild(buildBottomExpandRow(row, lang, expandCtx, true));
      }
      continue;
    }
    if (row.type === 'hunk' && expandCtx && row.hunkMeta) {
      frag.appendChild(buildHunkExpandRow(row, lang, expandCtx, true));
      continue;
    }
    if (row.type === 'meta' || row.type === 'hunk') {
      if (row.type === 'meta') {
        const p = extractDiffHeaderPath(row.text);
        if (p) lang = detectLanguage(p);
      }
      const div = document.createElement('div');
      div.className = 'git-diff-split-full ' + (row.type === 'hunk' ? 'git-diff-hunk' : 'git-diff-meta');
      /* v8 ignore next */
      div.textContent = row.text || ' ';
      frag.appendChild(div);
      continue;
    }

    const rowEl = document.createElement('div');
    rowEl.className = 'git-diff-split-row';

    const makeSide = (cell, sideName) => {
      const side = document.createElement('div');
      let cls = 'git-diff-split-cell git-diff-split-' + sideName;
      if (!cell) {
        cls += ' git-diff-split-empty';
      } else if (cell.kind === 'del') {
        cls += ' git-diff-del';
      } else if (cell.kind === 'add') {
        cls += ' git-diff-add';
      }
      side.className = cls;

      const numEl = document.createElement('span');
      numEl.className = 'git-diff-split-num';
      numEl.textContent = cell && cell.num ? String(cell.num) : '';

      const codeEl = document.createElement('span');
      codeEl.className = 'git-diff-split-code';
      const innerEl = document.createElement('span');
      innerEl.className = 'git-diff-split-code-inner';
      if (cell && cell.text) {
        innerEl.innerHTML = highlightCodeLine(cell.text, lang);
      } else {
        innerEl.textContent = ' ';
      }
      codeEl.appendChild(innerEl);

      side.appendChild(numEl);
      side.appendChild(codeEl);
      return side;
    };

    rowEl.appendChild(makeSide(row.left, 'left'));
    rowEl.appendChild(makeSide(row.right, 'right'));
    frag.appendChild(rowEl);
  }
  return frag;
}

export function setupSplitHorizontalScroll(tableEl) {
  if (!tableEl) return;
  const hscrollBar = document.createElement('div');
  hscrollBar.className = 'git-diff-split-hscroll';

  const makeSide = (sideName) => {
    const side = document.createElement('div');
    side.className = 'git-diff-split-hscroll-side ' + sideName;
    const gutter = document.createElement('span');
    gutter.className = 'git-diff-split-hscroll-gutter';
    const track = document.createElement('div');
    track.className = 'git-diff-split-hscroll-track';
    const spacer = document.createElement('div');
    spacer.className = 'git-diff-split-hscroll-spacer';
    track.appendChild(spacer);
    side.appendChild(gutter);
    side.appendChild(track);
    return { side, track, spacer };
  };

  const left = makeSide('left');
  const right = makeSide('right');
  hscrollBar.appendChild(left.side);
  hscrollBar.appendChild(right.side);
  tableEl.appendChild(hscrollBar);

  const applySide = (cssVar, track, spacer, maxWidth, viewport) => {
    const overflows = viewport > 0 && maxWidth > viewport + 1;
    spacer.style.width = (overflows ? maxWidth : 0) + 'px';
    if (!overflows) {
      track.scrollLeft = 0;
      tableEl.style.setProperty(cssVar, '0px');
    } else {
      tableEl.style.setProperty(cssVar, track.scrollLeft + 'px');
    }
    return overflows;
  };

  const measureSide = (selector) => {
    let maxWidth = 0;
    let viewport = 0;
    const cells = tableEl.querySelectorAll(selector);
    for (const codeEl of cells) {
      if (!viewport && codeEl.clientWidth) viewport = codeEl.clientWidth;
      const inner = codeEl.firstElementChild;
      const w = inner ? Math.max(inner.scrollWidth, inner.offsetWidth) : codeEl.scrollWidth;
      if (w > maxWidth) maxWidth = w;
    }
    return { maxWidth, viewport };
  };

  const syncMetrics = () => {
    if (!tableEl.isConnected) return;
    if (tableEl.lastElementChild !== hscrollBar) {
      tableEl.appendChild(hscrollBar);
    }
    if (getDiffWrapLines()) {
      hscrollBar.classList.remove('visible');
      left.track.scrollLeft = 0;
      right.track.scrollLeft = 0;
      tableEl.style.setProperty('--split-scroll-left', '0px');
      tableEl.style.setProperty('--split-scroll-right', '0px');
      return;
    }
    const leftM = measureSide('.git-diff-split-left .git-diff-split-code');
    const rightM = measureSide('.git-diff-split-right .git-diff-split-code');
    const leftOverflows = applySide('--split-scroll-left', left.track, left.spacer, leftM.maxWidth, leftM.viewport);
    const rightOverflows = applySide('--split-scroll-right', right.track, right.spacer, rightM.maxWidth, rightM.viewport);
    hscrollBar.classList.toggle('visible', leftOverflows || rightOverflows);
  };

  left.track.addEventListener('scroll', () => {
    tableEl.style.setProperty('--split-scroll-left', left.track.scrollLeft + 'px');
  }, { passive: true });
  right.track.addEventListener('scroll', () => {
    tableEl.style.setProperty('--split-scroll-right', right.track.scrollLeft + 'px');
  }, { passive: true });

  tableEl.addEventListener('wheel', (e) => {
    if (getDiffWrapLines()) return;
    const dx = e.deltaX || (e.shiftKey ? e.deltaY : 0);
    if (!dx) return;
    const cell = e.target && e.target.closest ? e.target.closest('.git-diff-split-left, .git-diff-split-right') : null;
    if (!cell) return;
    const isLeft = cell.classList.contains('git-diff-split-left');
    const track = isLeft ? left.track : right.track;
    const maxScroll = track.scrollWidth - track.clientWidth;
    if (maxScroll <= 0) return;
    const next = Math.max(0, Math.min(maxScroll, track.scrollLeft + dx));
    if (next !== track.scrollLeft) {
      track.scrollLeft = next;
      tableEl.style.setProperty(isLeft ? '--split-scroll-left' : '--split-scroll-right', next + 'px');
      e.preventDefault();
    }
  }, { passive: false });

  splitScrollSyncers.set(tableEl, syncMetrics);
  syncMetrics();
  if (typeof requestAnimationFrame === 'function') {
    requestAnimationFrame(syncMetrics);
  }
  /* v8 ignore start */
  if (typeof ResizeObserver === 'function') {
    const ro = new ResizeObserver(syncMetrics);
    ro.observe(tableEl);
  }
  /* v8 ignore stop */
}

export function renderSplitDiffChunked(container, lines, shouldContinue, filePath = '', expandCtx = null) {
  const rows = parseSplitDiffRows(lines);
  if (expandCtx) annotateHunkRows(rows, true, true);
  renderChunkedDiff(container, rows, {
    wrapperClass: 'git-diff-split-table',
    unitLabel: 'rows',
    buildFragment: (r, start, end) => buildSplitDiffFragment(r, start, end, filePath, expandCtx),
    shouldContinue,
    onInit: setupSplitHorizontalScroll,
    onUpdate: syncSplitTableScroll,
  });
}

export function renderDiffContentChunked(container, lines, shouldContinue, filePath = '', expandCtx = null) {
  if (getDiffSplitView()) {
    renderSplitDiffChunked(container, lines, shouldContinue, filePath, expandCtx);
  } else {
    renderDiffLinesChunked(container, lines, shouldContinue, filePath, expandCtx);
  }
}

export function renderUnifiedDiff(container, diffText, filePath = '', expandCtx = null) {
  if (container && container.classList) {
    container.classList.toggle('wrap-lines', getDiffWrapLines());
    container.classList.toggle('git-diff-split', getDiffSplitView());
  }
  if (!diffText || !/\S/.test(diffText)) {
    if (container && container.dataset) delete container.dataset.diffRendered;
    renderedUnifiedDiffs.delete(container);
    container.innerHTML = '<div class="git-empty">No diff output to display.</div>';
    return;
  }
  if (container && container.dataset) container.dataset.diffRendered = '1';
  renderedUnifiedDiffs.set(container, { diffText, filePath, expandCtx });
  container.innerHTML = '';
  renderDiffContentChunked(container, diffText.split('\n'), undefined, filePath, expandCtx);
}
