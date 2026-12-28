import { detectLanguage, extractDiffHeaderPath, highlightCodeLine } from '../syntax.js';
import { diffState, MAX_INITIAL_DIFF_LINES, syncSplitTableScroll } from './state.js';
import {
  annotateHunkRows,
  parseSplitDiffRows,
  parseUnifiedDiffLines,
  resolveLangAtIndex,
} from './line-parser.js';
import { buildBottomExpandRow, buildHunkExpandRow } from './expand.js';
import { buildSplitDiffFragment, setupSplitHorizontalScroll } from './split-view.js';

function buildDiffLinesFragment(rows, start = 0, end = rows.length, filePath = '', expandCtx = null) {
  const frag = document.createDocumentFragment();
  const limit = Math.min(end, rows.length);
  let lang = resolveLangAtIndex(rows, start, filePath);
  for (let i = start; i < limit; i++) {
    const row = rows[i];
    if (row.type === 'expand-bottom') {
      if (expandCtx) {
        frag.appendChild(buildBottomExpandRow(row, lang, expandCtx, false));
      }
      continue;
    }
    if (row.type === 'hunk' && expandCtx && row.hunkMeta) {
      frag.appendChild(buildHunkExpandRow(row, lang, expandCtx, false));
      continue;
    }
    const div = document.createElement('div');
    if (row.type === 'meta') {
      const p = extractDiffHeaderPath(row.text);
      if (p) lang = detectLanguage(p);
      div.className = 'git-diff-line git-diff-meta';
      /* v8 ignore next */
      div.textContent = row.text || ' ';
    } else if (row.type === 'hunk') {
      div.className = 'git-diff-line git-diff-hunk';
      /* v8 ignore next */
      div.textContent = row.text || ' ';
    } else {
      let cls = 'git-diff-line git-diff-line-code';
      let prefix = '';
      if (row.type === 'add') {
        cls += ' git-diff-add';
        prefix = '+';
      } else if (row.type === 'del') {
        cls += ' git-diff-del';
        prefix = '-';
      } else if (row.type === 'ctx') {
        prefix = ' ';
      }
      div.className = cls;

      const oldNumEl = document.createElement('span');
      oldNumEl.className = 'git-diff-num git-diff-num-old';
      oldNumEl.textContent = row.oldNum != null ? String(row.oldNum) : '';

      const newNumEl = document.createElement('span');
      newNumEl.className = 'git-diff-num git-diff-num-new';
      newNumEl.textContent = row.newNum != null ? String(row.newNum) : '';

      const codeEl = document.createElement('span');
      codeEl.className = 'git-diff-code';
      codeEl.innerHTML =
        (prefix ? '<span class="git-diff-prefix">' + prefix + '</span>' : '') +
        highlightCodeLine(row.text, lang);

      div.appendChild(oldNumEl);
      div.appendChild(newNumEl);
      div.appendChild(codeEl);
    }
    frag.appendChild(div);
  }
  return frag;
}

function renderChunkedDiff(container, rows, { wrapperClass, unitLabel, buildFragment, shouldContinue, onInit, onUpdate }) {
  const total = rows.length;
  let rendered = Math.min(total, MAX_INITIAL_DIFF_LINES);
  const wrap = document.createElement('div');
  wrap.className = wrapperClass;
  wrap.appendChild(buildFragment(rows, 0, rendered));
  container.appendChild(wrap);
  if (typeof onInit === 'function') onInit(wrap);

  if (rendered >= total) return;

  const bar = document.createElement('div');
  bar.className = 'git-diff-more-bar';

  const info = document.createElement('span');
  info.className = 'git-diff-more-info';

  const actions = document.createElement('div');
  actions.className = 'git-diff-more-actions';

  const nextBtn = document.createElement('button');
  nextBtn.type = 'button';
  nextBtn.className = 'git-btn git-btn-sm';

  const allBtn = document.createElement('button');
  allBtn.type = 'button';
  allBtn.className = 'git-btn git-btn-sm';
  allBtn.textContent = 'Show all';

  let streaming = false;

  const updateBar = () => {
    const remaining = total - rendered;
    if (remaining <= 0) {
      bar.remove();
      return;
    }
    const nextChunk = Math.min(MAX_INITIAL_DIFF_LINES, remaining);
    info.textContent = 'Showing ' + rendered.toLocaleString() + ' of ' + total.toLocaleString() + ' ' + unitLabel;
    nextBtn.textContent = 'Show next ' + nextChunk.toLocaleString() + ' ' + unitLabel;
  };

  nextBtn.onclick = () => {
    if (streaming) return;
    const nextEnd = Math.min(total, rendered + MAX_INITIAL_DIFF_LINES);
    wrap.appendChild(buildFragment(rows, rendered, nextEnd));
    rendered = nextEnd;
    if (typeof onUpdate === 'function') onUpdate(wrap);
    updateBar();
  };

  allBtn.onclick = () => {
    if (streaming) return;
    streaming = true;
    nextBtn.disabled = true;
    allBtn.disabled = true;
    allBtn.textContent = 'Loading…';

    const pump = () => {
      if (!bar.isConnected || (shouldContinue && !shouldContinue())) return;
      const nextEnd = Math.min(total, rendered + MAX_INITIAL_DIFF_LINES);
      wrap.appendChild(buildFragment(rows, rendered, nextEnd));
      rendered = nextEnd;
      if (typeof onUpdate === 'function') onUpdate(wrap);
      if (rendered >= total) {
        bar.remove();
      } else {
        info.textContent = 'Showing ' + rendered.toLocaleString() + ' of ' + total.toLocaleString() + ' ' + unitLabel + '…';
        requestAnimationFrame(pump);
      }
    };
    requestAnimationFrame(pump);
  };

  actions.appendChild(nextBtn);
  actions.appendChild(allBtn);
  bar.appendChild(info);
  bar.appendChild(actions);
  updateBar();
  container.appendChild(bar);
}

function renderDiffLinesChunked(container, lines, shouldContinue, filePath = '', expandCtx = null) {
  const rows = parseUnifiedDiffLines(lines);
  if (expandCtx) annotateHunkRows(rows, false, true);
  renderChunkedDiff(container, rows, {
    wrapperClass: 'git-diff-lines',
    unitLabel: 'lines',
    buildFragment: (r, start, end) => buildDiffLinesFragment(r, start, end, filePath, expandCtx),
    shouldContinue,
  });
}

function renderSplitDiffChunked(container, lines, shouldContinue, filePath = '', expandCtx = null) {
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
  if (diffState.splitView) {
    renderSplitDiffChunked(container, lines, shouldContinue, filePath, expandCtx);
  } else {
    renderDiffLinesChunked(container, lines, shouldContinue, filePath, expandCtx);
  }
}

export function renderUnifiedDiff(container, diffText, filePath = '', expandCtx = null) {
  if (container && container.classList) {
    container.classList.toggle('wrap-lines', diffState.wrapLines);
    container.classList.toggle('git-diff-split', diffState.splitView);
  }
  if (!diffText || !/\S/.test(diffText)) {
    if (container && container.dataset) delete container.dataset.diffRendered;
    diffState.renderedUnifiedDiffs.delete(container);
    container.innerHTML = '<div class="git-empty">No diff output to display.</div>';
    return;
  }
  if (container && container.dataset) container.dataset.diffRendered = '1';
  diffState.renderedUnifiedDiffs.set(container, { diffText, filePath, expandCtx });
  container.innerHTML = '';
  renderDiffContentChunked(container, diffText.split('\n'), undefined, filePath, expandCtx);
}

diffState.unifiedRerenderer = renderUnifiedDiff;
