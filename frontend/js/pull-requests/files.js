import { escapeHtml, invoke } from '../utils.js';
import { detectLanguage, highlightCodeLine } from '../syntax.js';
import { DIFF_EXPAND_STEP, EXPAND_UP_ICON, EXPAND_DOWN_ICON, EXPAND_ALL_ICON } from '../diff.js';
import { prArgs, prState } from './state.js';

export function renderPrExpandButtonsHtml(gap, isFirstHunk) {
  if (gap <= 0) return '';
  if (isFirstHunk) {
    const step = Math.min(DIFF_EXPAND_STEP, gap);
    const title = 'Expand up ' + step + ' lines';
    return '<button type="button" class="git-diff-expand-btn" data-pr-expand="up" title="' + title + '" aria-label="' + title + '">' + EXPAND_UP_ICON + '</button>';
  }
  if (gap <= DIFF_EXPAND_STEP) {
    const title = 'Expand all ' + gap + ' hidden lines';
    return '<button type="button" class="git-diff-expand-btn" data-pr-expand="all" title="' + title + '" aria-label="' + title + '">' + EXPAND_ALL_ICON + '</button>';
  }
  return '<button type="button" class="git-diff-expand-btn" data-pr-expand="down" title="Expand down ' + DIFF_EXPAND_STEP + ' lines" aria-label="Expand down ' + DIFF_EXPAND_STEP + ' lines">' + EXPAND_DOWN_ICON + '</button>' +
    '<button type="button" class="git-diff-expand-btn" data-pr-expand="up" title="Expand up ' + DIFF_EXPAND_STEP + ' lines" aria-label="Expand up ' + DIFF_EXPAND_STEP + ' lines">' + EXPAND_UP_ICON + '</button>';
}

export function renderPrPatchRows(patch, filename, fileStatus = 'modified') {
  let oldLine = 0;
  let newLine = 0;
  let seenHunk = false;
  let lastOldEnd = 0;
  let lastNewEnd = 0;
  const lang = detectLanguage(filename);
  const escFile = escapeHtml(filename || '');
  const escStatus = escapeHtml(fileStatus || 'modified');
  const rowsHtml = patch.split('\n').map((line) => {
    if (line.startsWith('@@')) {
      const m = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
      if (m) {
        oldLine = parseInt(m[1], 10);
        newLine = parseInt(m[2], 10);
      }
      const isFirstHunk = !seenHunk;
      const prevOldEnd = seenHunk ? lastOldEnd : 0;
      const prevNewEnd = seenHunk ? lastNewEnd : 0;
      seenHunk = true;
      const useOldSide = fileStatus === 'removed' || (newLine === 0 && oldLine > 0);
      const gap = useOldSide
        ? (isFirstHunk ? oldLine - 1 : oldLine - prevOldEnd - 1)
        : (isFirstHunk ? newLine - 1 : newLine - prevNewEnd - 1);
      const btns = renderPrExpandButtonsHtml(gap, isFirstHunk);
      const cellContent = btns || '…';
      return '<tr class="pr-diff-row hunk" data-filename="' + escFile + '" data-file-status="' + escStatus +
        '" data-old-start="' + oldLine + '" data-new-start="' + newLine +
        '" data-prev-old-end="' + prevOldEnd + '" data-prev-new-end="' + prevNewEnd +
        '" data-first-hunk="' + (isFirstHunk ? '1' : '0') + '">' +
        '<td colspan="2" class="pr-diff-ln pr-diff-expand-cell">' + cellContent + '</td>' +
        '<td class="pr-diff-code">' + escapeHtml(line) + '</td></tr>';
    }
    if (line.startsWith('+')) {
      const n = newLine++;
      lastNewEnd = n;
      return '<tr class="pr-diff-row add"><td class="pr-diff-ln"></td><td class="pr-diff-ln">' + n + '</td><td class="pr-diff-code"><span class="git-diff-prefix">+</span>' + highlightCodeLine(line.slice(1), lang) + '</td></tr>';
    }
    if (line.startsWith('-')) {
      const o = oldLine++;
      lastOldEnd = o;
      return '<tr class="pr-diff-row del"><td class="pr-diff-ln">' + o + '</td><td class="pr-diff-ln"></td><td class="pr-diff-code"><span class="git-diff-prefix">-</span>' + highlightCodeLine(line.slice(1), lang) + '</td></tr>';
    }
    const o = oldLine++;
    const n = newLine++;
    lastOldEnd = o;
    lastNewEnd = n;
    const codeHtml = line.startsWith(' ')
      ? '<span class="git-diff-prefix"> </span>' + highlightCodeLine(line.slice(1), lang)
      : highlightCodeLine(line, lang);
    return '<tr class="pr-diff-row ctx"><td class="pr-diff-ln">' + o + '</td><td class="pr-diff-ln">' + n + '</td><td class="pr-diff-code">' + codeHtml + '</td></tr>';
  }).join('');

  const bottomHtml = (seenHunk && (lastNewEnd > 0 || lastOldEnd > 0))
    ? '<tr class="pr-diff-row hunk pr-diff-expand-bottom" data-filename="' + escFile + '" data-file-status="' + escStatus +
      '" data-last-old-end="' + lastOldEnd + '" data-last-new-end="' + lastNewEnd + '">' +
      '<td colspan="2" class="pr-diff-ln pr-diff-expand-cell">' +
      '<button type="button" class="git-diff-expand-btn" data-pr-expand="bottom" title="Expand down ' + DIFF_EXPAND_STEP + ' lines" aria-label="Expand down ' + DIFF_EXPAND_STEP + ' lines">' + EXPAND_DOWN_ICON + '</button>' +
      '</td><td class="pr-diff-code"></td></tr>'
    : '';

  return '<table class="pr-diff-table"><tbody>' + rowsHtml + bottomHtml + '</tbody></table>';
}

export function buildPrFileTree(files, filter) {
  const root = { dirs: new Map(), files: [] };
  const q = (filter || '').trim().toLowerCase();
  for (const f of files) {
    if (q && !f.filename.toLowerCase().includes(q)) continue;
    const parts = f.filename.split('/');
    let node = root;
    for (let i = 0; i < parts.length - 1; i++) {
      const dir = parts[i];
      if (!node.dirs.has(dir)) node.dirs.set(dir, { dirs: new Map(), files: [] });
      node = node.dirs.get(dir);
    }
    node.files.push({ name: parts[parts.length - 1], file: f });
  }
  return root;
}

export function renderPrFileTreeNodes(node, depth) {
  let html = '';
  for (const [dirName, child] of node.dirs.entries()) {
    html += '<div class="pr-tree-dir" style="padding-left:' + (8 + depth * 12) + 'px">' +
      '<span class="pr-tree-chev">▾</span> 📁 ' + escapeHtml(dirName) + '</div>' +
      renderPrFileTreeNodes(child, depth + 1);
  }
  for (const item of node.files) {
    const f = item.file;
    const stChar = { added: 'A', modified: 'M', removed: 'D', renamed: 'R' }[f.status] || 'M';
    const active = prState.selectedFile === f.filename ? ' active' : '';
    html += '<button class="pr-tree-file' + active + '" data-pr-file="' + escapeHtml(f.filename) + '" style="padding-left:' + (8 + depth * 12) + 'px" title="' + escapeHtml(f.filename) + '">' +
      '<span class="pr-tree-st ' + escapeHtml(f.status || 'modified') + '">' + stChar + '</span>' +
      '<span class="pr-tree-name">' + escapeHtml(item.name) + '</span></button>';
  }
  return html;
}

export function renderPrFiles() {
  const files = prState.files;
  if (!files) return '<div class="pr-empty">Loading changed files…</div>';
  if (files.error) return '<div class="pr-empty pr-error">' + escapeHtml(files.error) + '</div>';
  if (!files.length) return '<div class="pr-empty">No changed files.</div>';

  const filter = prState.fileFilter || '';
  const q = filter.trim().toLowerCase();
  const visibleFiles = q ? files.filter((f) => f.filename.toLowerCase().includes(q)) : files;
  const totalAdd = files.reduce((s, f) => s + (f.additions || 0), 0);
  const totalDel = files.reduce((s, f) => s + (f.deletions || 0), 0);

  const treeHtml = prState.showFileTree
    ? '<aside class="pr-files-tree">' +
      '<input type="text" id="prFileFilter" class="pr-file-filter" placeholder="Filter files…" value="' + escapeHtml(filter) + '">' +
      '<div class="pr-tree-list">' + (renderPrFileTreeNodes(buildPrFileTree(files, filter), 0) || '<div class="pr-empty">No matching files</div>') + '</div>' +
      '</aside>'
    : '';

  const cardsHtml = visibleFiles.map((f) => {
    const collapsed = prState.collapsedFiles && prState.collapsedFiles.has(f.filename);
    const name = f.previousFilename && f.status === 'renamed'
      ? escapeHtml(f.previousFilename) + ' → ' + escapeHtml(f.filename)
      : escapeHtml(f.filename);
    const status = escapeHtml(f.status || 'modified');
    const bodyHtml = collapsed ? '' : (
      f.patch
        ? '<div class="pr-file-diff-wrap">' + renderPrPatchRows(f.patch, f.filename, f.status) + '</div>'
        : '<div class="pr-file-no-diff">Binary file or diff too large to display.</div>'
    );
    return '<div class="pr-file-card" data-pr-file-card="' + escapeHtml(f.filename) + '">' +
      '<div class="pr-file-head" data-pr-toggle-file="' + escapeHtml(f.filename) + '">' +
      '<span class="pr-file-chev">' + (collapsed ? '▸' : '▾') + '</span>' +
      '<span class="pr-file-status ' + status + '">' + status + '</span>' +
      '<code class="pr-file-name">' + name + '</code>' +
      '<span class="pr-file-stats"><span class="add">+' + f.additions + '</span> <span class="del">−' + f.deletions + '</span></span>' +
      '</div>' + bodyHtml + '</div>';
  }).join('');

  return '<div class="pr-files-toolbar">' +
    '<button class="ghd-btn ghd-btn-sm" data-pr-act="toggle-tree">' + (prState.showFileTree ? 'Hide tree' : 'Show tree') + '</button>' +
    '<span class="pr-files-summary">' + files.length + ' file' + (files.length === 1 ? '' : 's') + ' changed · <span class="add">+' + totalAdd + '</span> <span class="del">−' + totalDel + '</span></span>' +
    '<div class="pr-files-bulk">' +
    '<button class="ghd-btn ghd-btn-sm" data-pr-act="expand-all-files">Expand all</button>' +
    '<button class="ghd-btn ghd-btn-sm" data-pr-act="collapse-all-files">Collapse all</button>' +
    '</div></div>' +
    '<div class="pr-files-layout">' + treeHtml + '<div class="pr-files-main">' + (cardsHtml || '<div class="pr-empty">No matching files</div>') + '</div></div>';
}

export async function expandPrDiffLines(btn) {
  const tr = btn.closest('tr');
  if (!tr || !prState.detail) return;
  const dir = btn.getAttribute('data-pr-expand');
  const filePath = tr.dataset.filename || '';
  const fileStatus = tr.dataset.fileStatus || 'modified';
  const useOldSide = fileStatus === 'removed';
  const refSha = useOldSide
    ? (prState.detail.baseSha || prState.detail.baseRef || '')
    : (prState.detail.headSha || prState.detail.headRef || '');
  if (!filePath || !refSha) return;

  const lang = detectLanguage(filePath);
  const allBtns = tr.querySelectorAll('button[data-pr-expand]');
  allBtns.forEach((b) => { b.disabled = true; });

  const buildCtxTr = (o, n, text) => {
    const row = document.createElement('tr');
    row.className = 'pr-diff-row ctx git-diff-expanded-ctx';
    row.innerHTML =
      '<td class="pr-diff-ln">' + (o != null && o > 0 ? o : '') + '</td>' +
      '<td class="pr-diff-ln">' + (n != null && n > 0 ? n : '') + '</td>' +
      '<td class="pr-diff-code"><span class="git-diff-prefix"> </span>' + highlightCodeLine(text, lang) + '</td>';
    return row;
  };

  try {
    if (dir === 'bottom') {
      let lastOldEnd = parseInt(tr.dataset.lastOldEnd || '0', 10);
      let lastNewEnd = parseInt(tr.dataset.lastNewEnd || '0', 10);
      const curEnd = useOldSide ? lastOldEnd : lastNewEnd;
      const resp = await invoke('pr_file_lines', {
        ...prArgs(),
        filePath,
        refSha,
        startLine: curEnd + 1,
        endLine: curEnd + DIFF_EXPAND_STEP,
      });
      const lines = (resp && Array.isArray(resp.lines)) ? resp.lines : [];
      if (!tr.isConnected) return;
      if (lines.length) {
        const frag = document.createDocumentFragment();
        for (let k = 0; k < lines.length; k++) {
          const o = useOldSide ? resp.startLine + k : (lastOldEnd > 0 ? lastOldEnd + 1 + k : null);
          const n = useOldSide ? null : resp.startLine + k;
          frag.appendChild(buildCtxTr(o, n, lines[k]));
        }
        tr.before(frag);
        if (lastOldEnd > 0) lastOldEnd += lines.length;
        if (!useOldSide) lastNewEnd += lines.length;
        tr.dataset.lastOldEnd = String(lastOldEnd);
        tr.dataset.lastNewEnd = String(lastNewEnd);
      }
      if (!lines.length || (resp && resp.endLine >= resp.totalLines)) {
        tr.remove();
      } else {
        allBtns.forEach((b) => { b.disabled = false; });
      }
      return;
    }

    let oldStart = parseInt(tr.dataset.oldStart || '0', 10);
    let newStart = parseInt(tr.dataset.newStart || '0', 10);
    let prevOldEnd = parseInt(tr.dataset.prevOldEnd || '0', 10);
    let prevNewEnd = parseInt(tr.dataset.prevNewEnd || '0', 10);
    const isFirstHunk = tr.dataset.firstHunk === '1';
    const curStart = useOldSide ? oldStart : newStart;
    const curPrevEnd = useOldSide ? prevOldEnd : prevNewEnd;
    const gap = isFirstHunk ? curStart - 1 : curStart - curPrevEnd - 1;
    if (gap <= 0) {
      if (!isFirstHunk) tr.remove();
      return;
    }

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

    const resp = await invoke('pr_file_lines', {
      ...prArgs(),
      filePath,
      refSha,
      startLine: fetchStart,
      endLine: fetchEnd,
    });
    const lines = (resp && Array.isArray(resp.lines)) ? resp.lines : [];
    if (!tr.isConnected) return;
    if (lines.length) {
      const frag = document.createDocumentFragment();
      if (dir === 'up') {
        const baseOld = useOldSide ? resp.startLine : oldStart - lines.length;
        const baseNew = useOldSide ? null : resp.startLine;
        for (let k = 0; k < lines.length; k++) {
          frag.appendChild(buildCtxTr(baseOld != null ? baseOld + k : null, baseNew != null ? baseNew + k : null, lines[k]));
        }
        tr.after(frag);
        oldStart -= lines.length;
        if (!useOldSide) newStart -= lines.length;
      } else {
        const baseOld = useOldSide ? resp.startLine : prevOldEnd + 1;
        const baseNew = useOldSide ? null : resp.startLine;
        for (let k = 0; k < lines.length; k++) {
          frag.appendChild(buildCtxTr(baseOld != null ? baseOld + k : null, baseNew != null ? baseNew + k : null, lines[k]));
        }
        tr.before(frag);
        prevOldEnd += lines.length;
        if (!useOldSide) prevNewEnd += lines.length;
      }
      tr.dataset.oldStart = String(oldStart);
      tr.dataset.newStart = String(newStart);
      tr.dataset.prevOldEnd = String(prevOldEnd);
      tr.dataset.prevNewEnd = String(prevNewEnd);
    }

    const nextGap = useOldSide
      ? (isFirstHunk ? oldStart - 1 : oldStart - prevOldEnd - 1)
      : (isFirstHunk ? newStart - 1 : newStart - prevNewEnd - 1);
    if (nextGap <= 0) {
      if (!isFirstHunk) {
        tr.remove();
      } else {
        const cell = tr.querySelector('.pr-diff-expand-cell');
        if (cell) cell.textContent = '…';
      }
    } else {
      const cell = tr.querySelector('.pr-diff-expand-cell');
      if (cell) cell.innerHTML = renderPrExpandButtonsHtml(nextGap, isFirstHunk);
    }
  } catch (_) {
    if (tr.isConnected) {
      if (dir === 'bottom') tr.remove();
      else allBtns.forEach((b) => { b.disabled = false; });
    }
  }
}
