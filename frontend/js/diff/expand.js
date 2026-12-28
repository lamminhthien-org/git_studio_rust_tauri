import { invoke } from '../utils.js';
import { highlightCodeLine } from '../syntax.js';
import {
  DIFF_EXPAND_STEP,
  EXPAND_ALL_ICON,
  EXPAND_DOWN_ICON,
  EXPAND_UP_ICON,
  syncSplitTableScroll,
} from './state.js';

export function createUnifiedContextRow(oldNum, newNum, text, lang) {
  const div = document.createElement('div');
  div.className = 'git-diff-line git-diff-line-code git-diff-expanded-ctx';

  const oldNumEl = document.createElement('span');
  oldNumEl.className = 'git-diff-num git-diff-num-old';
  oldNumEl.textContent = oldNum != null && oldNum > 0 ? String(oldNum) : '';

  const newNumEl = document.createElement('span');
  newNumEl.className = 'git-diff-num git-diff-num-new';
  newNumEl.textContent = newNum != null && newNum > 0 ? String(newNum) : '';

  const codeEl = document.createElement('span');
  codeEl.className = 'git-diff-code';
  codeEl.innerHTML = '<span class="git-diff-prefix"> </span>' + highlightCodeLine(text, lang);

  div.appendChild(oldNumEl);
  div.appendChild(newNumEl);
  div.appendChild(codeEl);
  return div;
}

export function createSplitContextRow(oldNum, newNum, text, lang) {
  const rowEl = document.createElement('div');
  rowEl.className = 'git-diff-split-row git-diff-expanded-ctx';

  const makeSide = (num, sideName) => {
    const side = document.createElement('div');
    side.className = 'git-diff-split-cell git-diff-split-' + sideName;

    const numEl = document.createElement('span');
    numEl.className = 'git-diff-split-num';
    numEl.textContent = num != null && num > 0 ? String(num) : '';

    const codeEl = document.createElement('span');
    codeEl.className = 'git-diff-split-code';
    const innerEl = document.createElement('span');
    innerEl.className = 'git-diff-split-code-inner';
    innerEl.innerHTML = text ? highlightCodeLine(text, lang) : ' ';
    codeEl.appendChild(innerEl);

    side.appendChild(numEl);
    side.appendChild(codeEl);
    return side;
  };

  rowEl.appendChild(makeSide(oldNum, 'left'));
  rowEl.appendChild(makeSide(newNum, 'right'));
  return rowEl;
}

export function buildHunkExpandRow(row, lang, expandCtx, isSplit) {
  const div = document.createElement('div');
  div.className = isSplit
    ? 'git-diff-split-full git-diff-hunk git-diff-hunk-expandable'
    : 'git-diff-line git-diff-hunk git-diff-hunk-expandable';

  const controls = document.createElement('span');
  controls.className = 'git-diff-expand-controls';

  const label = document.createElement('span');
  label.className = 'git-diff-hunk-text';
  label.textContent = row.text || ' ';

  div.appendChild(controls);
  div.appendChild(label);

  const meta = row.hunkMeta;
  if (!meta || !expandCtx || !expandCtx.repoPath || !expandCtx.filePath) {
    return div;
  }

  let { oldStart, newStart, prevOldEnd, prevNewEnd, isFirstHunk } = meta;
  const useOldSide = newStart === 0 && oldStart > 0;
  let loading = false;

  const makeRow = (o, n, text) =>
    isSplit ? createSplitContextRow(o, n, text, lang) : createUnifiedContextRow(o, n, text, lang);

  const renderButtons = () => {
    controls.innerHTML = '';
    const gap = useOldSide
      ? (isFirstHunk ? oldStart - 1 : oldStart - prevOldEnd - 1)
      : (isFirstHunk ? newStart - 1 : newStart - prevNewEnd - 1);

    if (gap <= 0) {
      if (!isFirstHunk) {
        div.remove();
      }
      return;
    }

    if (isFirstHunk) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'git-diff-expand-btn';
      btn.dataset.expandDir = 'up';
      const step = Math.min(DIFF_EXPAND_STEP, gap);
      btn.title = 'Expand up ' + step + ' lines';
      btn.setAttribute('aria-label', btn.title);
      btn.innerHTML = EXPAND_UP_ICON;
      btn.onclick = () => doExpand('up');
      controls.appendChild(btn);
    } else if (gap <= DIFF_EXPAND_STEP) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'git-diff-expand-btn';
      btn.dataset.expandDir = 'all';
      btn.title = 'Expand all ' + gap + ' hidden lines';
      btn.setAttribute('aria-label', btn.title);
      btn.innerHTML = EXPAND_ALL_ICON;
      btn.onclick = () => doExpand('all');
      controls.appendChild(btn);
    } else {
      const downBtn = document.createElement('button');
      downBtn.type = 'button';
      downBtn.className = 'git-diff-expand-btn';
      downBtn.dataset.expandDir = 'down';
      downBtn.title = 'Expand down ' + DIFF_EXPAND_STEP + ' lines';
      downBtn.setAttribute('aria-label', downBtn.title);
      downBtn.innerHTML = EXPAND_DOWN_ICON;
      downBtn.onclick = () => doExpand('down');

      const upBtn = document.createElement('button');
      upBtn.type = 'button';
      upBtn.className = 'git-diff-expand-btn';
      upBtn.dataset.expandDir = 'up';
      upBtn.title = 'Expand up ' + DIFF_EXPAND_STEP + ' lines';
      upBtn.setAttribute('aria-label', upBtn.title);
      upBtn.innerHTML = EXPAND_UP_ICON;
      upBtn.onclick = () => doExpand('up');

      controls.appendChild(downBtn);
      controls.appendChild(upBtn);
    }
  };

  const doExpand = async (dir) => {
    if (loading) return;
    loading = true;
    controls.querySelectorAll('button').forEach((b) => { b.disabled = true; });
    try {
      const curStart = useOldSide ? oldStart : newStart;
      const curPrevEnd = useOldSide ? prevOldEnd : prevNewEnd;
      const gap = isFirstHunk ? curStart - 1 : curStart - curPrevEnd - 1;
      if (gap <= 0) return;

      let fetchStart;
      let fetchEnd;
      if (dir === 'up') {
        const count = Math.min(DIFF_EXPAND_STEP, gap);
        fetchStart = curStart - count;
        fetchEnd = curStart - 1;
      } else if (dir === 'down') {
        const count = Math.min(DIFF_EXPAND_STEP, gap);
        fetchStart = curPrevEnd + 1;
        fetchEnd = curPrevEnd + count;
      } else {
        fetchStart = curPrevEnd + 1;
        fetchEnd = curStart - 1;
      }

      const resp = await invoke('git_read_file_lines', {
        repoPath: expandCtx.repoPath,
        filePath: expandCtx.filePath,
        rev: expandCtx.rev != null ? expandCtx.rev : (useOldSide ? 'HEAD' : null),
        startLine: fetchStart,
        endLine: fetchEnd,
      });

      const lines = (resp && Array.isArray(resp.lines)) ? resp.lines : [];
      if (!lines.length || !div.isConnected) return;

      const frag = document.createDocumentFragment();
      if (dir === 'up') {
        const baseOld = useOldSide ? resp.startLine : oldStart - lines.length;
        const baseNew = useOldSide ? null : resp.startLine;
        for (let k = 0; k < lines.length; k++) {
          frag.appendChild(makeRow(baseOld != null ? baseOld + k : null, baseNew != null ? baseNew + k : null, lines[k]));
        }
        div.after(frag);
        oldStart -= lines.length;
        if (!useOldSide) newStart -= lines.length;
      } else {
        const baseOld = useOldSide ? resp.startLine : prevOldEnd + 1;
        const baseNew = useOldSide ? null : resp.startLine;
        for (let k = 0; k < lines.length; k++) {
          frag.appendChild(makeRow(baseOld != null ? baseOld + k : null, baseNew != null ? baseNew + k : null, lines[k]));
        }
        div.before(frag);
        prevOldEnd += lines.length;
        if (!useOldSide) prevNewEnd += lines.length;
      }
      if (isSplit) syncSplitTableScroll(div.closest('.git-diff-split-table'));
    } catch (_) {
      // Ignore read errors (e.g. binary or deleted file without rev)
    } finally {
      loading = false;
      if (div.isConnected) renderButtons();
    }
  };

  renderButtons();
  return div;
}

export function buildBottomExpandRow(row, lang, expandCtx, isSplit) {
  const div = document.createElement('div');
  div.className = isSplit
    ? 'git-diff-split-full git-diff-hunk git-diff-expand-bottom'
    : 'git-diff-line git-diff-hunk git-diff-expand-bottom';

  const controls = document.createElement('span');
  controls.className = 'git-diff-expand-controls';

  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'git-diff-expand-btn';
  btn.dataset.expandDir = 'down';
  btn.title = 'Expand down ' + DIFF_EXPAND_STEP + ' lines';
  btn.setAttribute('aria-label', btn.title);
  btn.innerHTML = EXPAND_DOWN_ICON;
  controls.appendChild(btn);

  const label = document.createElement('span');
  label.className = 'git-diff-hunk-text';
  label.textContent = '';

  div.appendChild(controls);
  div.appendChild(label);

  let lastOldEnd = row.lastOldEnd || 0;
  let lastNewEnd = row.lastNewEnd || 0;
  const useOldSide = lastNewEnd === 0 && lastOldEnd > 0;
  let loading = false;

  const makeRow = (o, n, text) =>
    isSplit ? createSplitContextRow(o, n, text, lang) : createUnifiedContextRow(o, n, text, lang);

  btn.onclick = async () => {
    if (loading || !expandCtx || !expandCtx.repoPath || !expandCtx.filePath) return;
    loading = true;
    btn.disabled = true;
    try {
      const curEnd = useOldSide ? lastOldEnd : lastNewEnd;
      const resp = await invoke('git_read_file_lines', {
        repoPath: expandCtx.repoPath,
        filePath: expandCtx.filePath,
        rev: expandCtx.rev != null ? expandCtx.rev : (useOldSide ? 'HEAD' : null),
        startLine: curEnd + 1,
        endLine: curEnd + DIFF_EXPAND_STEP,
      });

      const lines = (resp && Array.isArray(resp.lines)) ? resp.lines : [];
      if (!div.isConnected) return;
      if (lines.length > 0) {
        const frag = document.createDocumentFragment();
        for (let k = 0; k < lines.length; k++) {
          const o = useOldSide ? resp.startLine + k : (lastOldEnd > 0 ? lastOldEnd + 1 + k : null);
          const n = useOldSide ? null : resp.startLine + k;
          frag.appendChild(makeRow(o, n, lines[k]));
        }
        div.before(frag);
        if (lastOldEnd > 0) lastOldEnd += lines.length;
        if (!useOldSide) lastNewEnd += lines.length;
        if (isSplit) syncSplitTableScroll(div.closest('.git-diff-split-table'));
      }
      if (!lines.length || (resp && resp.endLine >= resp.totalLines)) {
        div.remove();
      }
    } catch (_) {
      div.remove();
    } finally {
      loading = false;
      if (div.isConnected) btn.disabled = false;
    }
  };

  return div;
}
