import { el } from './dom.js';
import { openFilePathContextMenu } from './branches-commits.js';
import { detectLanguage, extractDiffHeaderPath, highlightCodeLine } from './syntax.js';

const MAX_INITIAL_DIFF_LINES = 2000;
const COLLAPSE_FREE_THRESHOLD = 500;
const EXPAND_ALL_FRAME_LINE_BUDGET = 2000;

let diffWrapLines = true;
let diffSplitView = false;
let activeDiffMenuCleanup = null;
const renderedUnifiedDiffs = new WeakMap();
let activeHistorySplitRerender = null;

function closeDiffOptionsMenu() {
  if (activeDiffMenuCleanup) {
    const cleanup = activeDiffMenuCleanup;
    activeDiffMenuCleanup = null;
    cleanup();
  }
}

function syncDiffWrapUI() {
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
}

function toggleDiffWrapLines() {
  diffWrapLines = !diffWrapLines;
  syncDiffWrapUI();
}

function syncDiffSplitUI() {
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

function toggleDiffSplitView() {
  diffSplitView = !diffSplitView;
  syncDiffSplitUI();
  const unifiedTargets = [el && el.changesDiffBody, el && el.stashDiffBody];
  unifiedTargets.forEach((container) => {
    if (!container) return;
    const saved = renderedUnifiedDiffs.get(container);
    if (saved && typeof saved.diffText === 'string' && container.dataset.diffRendered === '1') {
      renderUnifiedDiff(container, saved.diffText, saved.filePath);
    }
  });
  if (typeof activeHistorySplitRerender === 'function') {
    activeHistorySplitRerender();
  }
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

// ---- Git Studio Rendering & Logic ----
function parseUnifiedDiffLines(lines) {
  const rows = [];
  let oldLine = 0;
  let newLine = 0;
  let inHunk = false;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    if (
      line.startsWith('+++') ||
      line.startsWith('---') ||
      line.startsWith('diff ') ||
      line.startsWith('index ')
    ) {
      if (line.startsWith('diff ')) inHunk = false;
      rows.push({ type: 'meta', text: line, oldNum: null, newNum: null });
      continue;
    }

    if (line.startsWith('@@')) {
      inHunk = true;
      const match = line.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
      if (match) {
        oldLine = parseInt(match[1], 10);
        newLine = parseInt(match[2], 10);
      }
      rows.push({ type: 'hunk', text: line, oldNum: null, newNum: null });
      continue;
    }

    if (line.startsWith('\\')) {
      rows.push({ type: 'meta', text: line, oldNum: null, newNum: null });
      continue;
    }

    if (inHunk) {
      if (line.startsWith('+')) {
        rows.push({ type: 'add', text: line.slice(1), oldNum: null, newNum: newLine++ });
        continue;
      }
      if (line.startsWith('-')) {
        rows.push({ type: 'del', text: line.slice(1), oldNum: oldLine++, newNum: null });
        continue;
      }
      if (line.startsWith(' ')) {
        rows.push({ type: 'ctx', text: line.slice(1), oldNum: oldLine++, newNum: newLine++ });
        continue;
      }
      if (line === '' && i === lines.length - 1) {
        continue;
      }
      rows.push({ type: 'plain', text: line, oldNum: null, newNum: null });
      continue;
    }

    if (line.startsWith('+')) {
      rows.push({ type: 'add', text: line.slice(1), oldNum: null, newNum: null });
    } else if (line.startsWith('-')) {
      rows.push({ type: 'del', text: line.slice(1), oldNum: null, newNum: null });
    } else if (line.startsWith(' ')) {
      rows.push({ type: 'ctx', text: line.slice(1), oldNum: null, newNum: null });
    } else {
      rows.push({ type: 'plain', text: line, oldNum: null, newNum: null });
    }
  }

  return rows;
}

function resolveLangAtIndex(rows, start, filePath) {
  for (let k = Math.min(start, rows.length) - 1; k >= 0; k--) {
    const p = extractDiffHeaderPath(rows[k].text);
    if (p) return detectLanguage(p);
  }
  return detectLanguage(filePath);
}

function buildDiffLinesFragment(rows, start = 0, end = rows.length, filePath = '') {
  const frag = document.createDocumentFragment();
  const limit = Math.min(end, rows.length);
  let lang = resolveLangAtIndex(rows, start, filePath);
  for (let i = start; i < limit; i++) {
    const row = rows[i];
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

function renderDiffLinesChunked(container, lines, shouldContinue, filePath = '') {
  const rows = parseUnifiedDiffLines(lines);
  const total = rows.length;
  let rendered = Math.min(total, MAX_INITIAL_DIFF_LINES);
  const linesWrap = document.createElement('div');
  linesWrap.className = 'git-diff-lines';
  linesWrap.appendChild(buildDiffLinesFragment(rows, 0, rendered, filePath));
  container.appendChild(linesWrap);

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
    info.textContent = 'Showing ' + rendered.toLocaleString() + ' of ' + total.toLocaleString() + ' lines';
    nextBtn.textContent = 'Show next ' + nextChunk.toLocaleString() + ' lines';
  };

  nextBtn.onclick = () => {
    if (streaming) return;
    const nextEnd = Math.min(total, rendered + MAX_INITIAL_DIFF_LINES);
    linesWrap.appendChild(buildDiffLinesFragment(rows, rendered, nextEnd, filePath));
    rendered = nextEnd;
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
      linesWrap.appendChild(buildDiffLinesFragment(rows, rendered, nextEnd, filePath));
      rendered = nextEnd;
      if (rendered >= total) {
        bar.remove();
      } else {
        info.textContent = 'Showing ' + rendered.toLocaleString() + ' of ' + total.toLocaleString() + ' lines…';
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

function getMediaCategory(filePath) {
  if (!filePath || typeof filePath !== 'string') return null;
  const idx = filePath.lastIndexOf('.');
  if (idx === -1) return null;
  const ext = filePath.slice(idx + 1).toLowerCase();
  if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp', 'ico', 'avif'].includes(ext)) return 'image';
  if (['mp4', 'm4v', 'webm', 'mov', 'ogv'].includes(ext)) return 'video';
  if (['mp3', 'wav', 'ogg', 'opus', 'flac', 'aac', 'm4a'].includes(ext)) return 'audio';
  return null;
}

function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return '';
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
  return (bytes / (1024 * 1024)).toFixed(2) + ' MB';
}

function parseSplitDiffRows(lines) {
  const rows = [];
  let oldLine = 0;
  let newLine = 0;
  let inHunk = false;
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    if (
      line.startsWith('diff ') ||
      line.startsWith('index ') ||
      line.startsWith('--- ') ||
      line.startsWith('+++ ') ||
      line.startsWith('new file mode ') ||
      line.startsWith('deleted file mode ') ||
      line.startsWith('old mode ') ||
      line.startsWith('new mode ') ||
      line.startsWith('rename from ') ||
      line.startsWith('rename to ') ||
      line.startsWith('copy from ') ||
      line.startsWith('copy to ') ||
      line.startsWith('similarity index ') ||
      line.startsWith('dissimilarity index ') ||
      line.startsWith('Binary files ') ||
      line.startsWith('GIT binary patch')
    ) {
      if (line.startsWith('diff ')) inHunk = false;
      rows.push({ type: 'meta', text: line });
      i++;
      continue;
    }

    if (line.startsWith('@@')) {
      inHunk = true;
      const match = line.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
      if (match) {
        oldLine = parseInt(match[1], 10);
        newLine = parseInt(match[2], 10);
      }
      rows.push({ type: 'hunk', text: line });
      i++;
      continue;
    }

    if (!inHunk) {
      if (line === '' && i === lines.length - 1) {
        i++;
        continue;
      }
      rows.push({ type: 'meta', text: line });
      i++;
      continue;
    }

    if (line.startsWith('\\')) {
      rows.push({ type: 'meta', text: line });
      i++;
      continue;
    }

    if (line.startsWith('-') || line.startsWith('+')) {
      const delLines = [];
      const addLines = [];
      while (i < lines.length && lines[i].startsWith('-')) {
        delLines.push({ num: oldLine++, text: lines[i].slice(1) });
        i++;
      }
      while (i < lines.length && lines[i].startsWith('+')) {
        addLines.push({ num: newLine++, text: lines[i].slice(1) });
        i++;
      }
      const pairCount = Math.max(delLines.length, addLines.length);
      for (let k = 0; k < pairCount; k++) {
        rows.push({
          type: 'change',
          left: delLines[k] ? { num: delLines[k].num, text: delLines[k].text, kind: 'del' } : null,
          right: addLines[k] ? { num: addLines[k].num, text: addLines[k].text, kind: 'add' } : null,
        });
      }
      continue;
    }

    if (line === '' && i === lines.length - 1) {
      i++;
      continue;
    }

    const text = line.startsWith(' ') ? line.slice(1) : line;
    rows.push({
      type: 'context',
      left: { num: oldLine++, text, kind: 'ctx' },
      right: { num: newLine++, text, kind: 'ctx' },
    });
    i++;
  }

  return rows;
}

function resolveSplitLangAtIndex(rows, start, filePath) {
  for (let k = Math.min(start, rows.length) - 1; k >= 0; k--) {
    if (rows[k].type === 'meta') {
      const p = extractDiffHeaderPath(rows[k].text);
      if (p) return detectLanguage(p);
    }
  }
  return detectLanguage(filePath);
}

function buildSplitDiffFragment(rows, start = 0, end = rows.length, filePath = '') {
  const frag = document.createDocumentFragment();
  const limit = Math.min(end, rows.length);
  let lang = resolveSplitLangAtIndex(rows, start, filePath);
  for (let i = start; i < limit; i++) {
    const row = rows[i];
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
      if (cell && cell.text) {
        codeEl.innerHTML = highlightCodeLine(cell.text, lang);
      } else {
        codeEl.textContent = ' ';
      }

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

function renderSplitDiffChunked(container, lines, shouldContinue, filePath = '') {
  const rows = parseSplitDiffRows(lines);
  const total = rows.length;
  let rendered = Math.min(total, MAX_INITIAL_DIFF_LINES);
  const table = document.createElement('div');
  table.className = 'git-diff-split-table';
  table.appendChild(buildSplitDiffFragment(rows, 0, rendered, filePath));
  container.appendChild(table);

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
    info.textContent = 'Showing ' + rendered.toLocaleString() + ' of ' + total.toLocaleString() + ' rows';
    nextBtn.textContent = 'Show next ' + nextChunk.toLocaleString() + ' rows';
  };

  nextBtn.onclick = () => {
    if (streaming) return;
    const nextEnd = Math.min(total, rendered + MAX_INITIAL_DIFF_LINES);
    table.appendChild(buildSplitDiffFragment(rows, rendered, nextEnd, filePath));
    rendered = nextEnd;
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
      table.appendChild(buildSplitDiffFragment(rows, rendered, nextEnd, filePath));
      rendered = nextEnd;
      if (rendered >= total) {
        bar.remove();
      } else {
        info.textContent = 'Showing ' + rendered.toLocaleString() + ' of ' + total.toLocaleString() + ' rows…';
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

function renderDiffContentChunked(container, lines, shouldContinue, filePath = '') {
  if (diffSplitView) {
    renderSplitDiffChunked(container, lines, shouldContinue, filePath);
  } else {
    renderDiffLinesChunked(container, lines, shouldContinue, filePath);
  }
}

function renderMediaPreview(container, preview, filePath) {
  if (container && container.dataset) {
    delete container.dataset.diffRendered;
  }
  renderedUnifiedDiffs.delete(container);
  container.innerHTML = '';
  const wrap = document.createElement('div');
  wrap.className = 'media-preview-wrap';

  const stage = document.createElement('div');
  stage.className = 'media-preview-stage';

  const meta = document.createElement('div');
  meta.className = 'media-preview-meta';
  const sizeText = formatBytes(preview.sizeBytes);
  meta.textContent = [preview.mimeType, sizeText].filter(Boolean).join(' • ');

  if (preview.mediaType === 'image') {
    stage.classList.add('is-image');
    const img = document.createElement('img');
    img.className = 'media-preview-img';
    img.src = preview.dataUrl;
    img.alt = filePath || 'Image preview';
    img.addEventListener('load', () => {
      if (img.naturalWidth && img.naturalHeight) {
        meta.textContent = [
          preview.mimeType,
          img.naturalWidth + ' × ' + img.naturalHeight,
          sizeText,
        ].filter(Boolean).join(' • ');
      }
    });
    stage.appendChild(img);
  } else if (preview.mediaType === 'video') {
    const video = document.createElement('video');
    video.className = 'media-preview-video';
    video.src = preview.dataUrl;
    video.controls = true;
    video.preload = 'metadata';
    stage.appendChild(video);
  } else if (preview.mediaType === 'audio') {
    const audio = document.createElement('audio');
    audio.className = 'media-preview-audio';
    audio.src = preview.dataUrl;
    audio.controls = true;
    audio.preload = 'metadata';
    stage.appendChild(audio);
  }

  wrap.appendChild(stage);
  wrap.appendChild(meta);
  container.appendChild(wrap);
}

function renderUnifiedDiff(container, diffText, filePath = '') {
  if (container && container.classList) {
    container.classList.toggle('wrap-lines', diffWrapLines);
    container.classList.toggle('git-diff-split', diffSplitView);
  }
  if (!diffText || !/\S/.test(diffText)) {
    if (container && container.dataset) delete container.dataset.diffRendered;
    renderedUnifiedDiffs.delete(container);
    container.innerHTML = '<div class="git-empty">No diff output to display.</div>';
    return;
  }
  if (container && container.dataset) container.dataset.diffRendered = '1';
  renderedUnifiedDiffs.set(container, { diffText, filePath });
  container.innerHTML = '';
  renderDiffContentChunked(container, diffText.split('\n'), undefined, filePath);
}

function stripDiffPathPrefix(rawPath) {
  /* v8 ignore next */
  let p = (rawPath || '').trim();
  if (p.startsWith('"') && p.endsWith('"') && p.length >= 2) {
    p = p.slice(1, -1);
  }
  if (p.startsWith('a/') || p.startsWith('b/')) {
    p = p.slice(2);
  }
  return p;
}

function parseDiffFileSection(lines) {
  const headerLine = lines[0] || '';
  let status = 'M';
  let renameFrom = '';
  let renameTo = '';
  let plusPath = '';
  let minusPath = '';
  let additions = 0;
  let deletions = 0;
  let isBinary = false;
  let inHunk = false;

  for (let i = 1; i < lines.length; i++) {
    const line = lines[i];
    if (!inHunk) {
      if (line.startsWith('@@')) {
        inHunk = true;
        continue;
      }
      if (line.startsWith('new file mode ')) {
        status = 'A';
      } else if (line.startsWith('deleted file mode ')) {
        status = 'D';
      } else if (line.startsWith('rename from ')) {
        status = 'R';
        renameFrom = line.slice('rename from '.length).trim();
      } else if (line.startsWith('rename to ')) {
        status = 'R';
        renameTo = line.slice('rename to '.length).trim();
      } else if (line.startsWith('copy from ')) {
        status = 'C';
        renameFrom = line.slice('copy from '.length).trim();
      } else if (line.startsWith('copy to ')) {
        status = 'C';
        renameTo = line.slice('copy to '.length).trim();
      } else if (line.startsWith('+++ ')) {
        const candidate = line.slice(4).trim();
        if (candidate !== '/dev/null') plusPath = stripDiffPathPrefix(candidate);
      } else if (line.startsWith('--- ')) {
        const candidate = line.slice(4).trim();
        if (candidate !== '/dev/null') minusPath = stripDiffPathPrefix(candidate);
      } else if (line.startsWith('Binary files ') || line.startsWith('GIT binary patch')) {
        isBinary = true;
      }
    } else {
      if (line.startsWith('@@')) continue;
      if (line.startsWith('+')) additions++;
      else if (line.startsWith('-')) deletions++;
    }
  }

  let path = '';
  if (renameFrom && renameTo) {
    path = renameFrom + ' → ' + renameTo;
  } else if (plusPath) {
    path = plusPath;
  } else if (minusPath) {
    path = minusPath;
  } else if (headerLine.startsWith('diff --cc ')) {
    path = headerLine.slice('diff --cc '.length).trim();
  } else if (headerLine.startsWith('diff --combined ')) {
    path = headerLine.slice('diff --combined '.length).trim();
  } else {
    const quotedMatch = headerLine.match(/^diff --git "a\/(.+?)" "b\/(.+?)"$/);
    if (quotedMatch) {
      path = status === 'D' ? quotedMatch[1] : quotedMatch[2];
    } else {
      const simpleMatch = headerLine.match(/^diff --git a\/(.+) b\/(.+)$/);
      if (simpleMatch) {
        path = status === 'D' ? simpleMatch[1] : simpleMatch[2];
      } else {
        path = headerLine.replace(/^diff --git\s+/, '').trim() || 'Unknown file';
      }
    }
  }

  return { path, status, additions, deletions, isBinary, lines };
}

function parseCommitDiff(diffText) {
  const allLines = diffText.split('\n');
  const preambleLines = [];
  const files = [];
  const diffHeaderRe = /^diff --(?:git|cc|combined)\s+/;
  let cur = null;

  const finalizeCurrent = () => {
    if (!cur) return;
    const sectionLines = cur.lines;
    while (sectionLines.length > 1 && !/\S/.test(sectionLines[sectionLines.length - 1])) {
      sectionLines.pop();
    }
    /* v8 ignore next */
    const headerLine = sectionLines[0] || '';
    let path = '';
    if (cur.renameFrom && cur.renameTo) {
      path = cur.renameFrom + ' → ' + cur.renameTo;
    } else if (cur.plusPath) {
      path = cur.plusPath;
    } else if (cur.minusPath) {
      path = cur.minusPath;
    } else if (headerLine.startsWith('diff --cc ')) {
      path = headerLine.slice('diff --cc '.length).trim();
    } else if (headerLine.startsWith('diff --combined ')) {
      path = headerLine.slice('diff --combined '.length).trim();
    } else {
      const quotedMatch = headerLine.match(/^diff --git "a\/(.+?)" "b\/(.+?)"$/);
      if (quotedMatch) {
        path = cur.status === 'D' ? quotedMatch[1] : quotedMatch[2];
      } else {
        const simpleMatch = headerLine.match(/^diff --git a\/(.+) b\/(.+)$/);
        if (simpleMatch) {
          path = cur.status === 'D' ? simpleMatch[1] : simpleMatch[2];
        } else {
          path = headerLine.replace(/^diff --git\s+/, '').trim() || 'Unknown file';
        }
      }
    }
    files.push({
      path,
      status: cur.status,
      additions: cur.additions,
      deletions: cur.deletions,
      isBinary: cur.isBinary,
      lines: sectionLines,
    });
  };

  for (let i = 0; i < allLines.length; i++) {
    const line = allLines[i];
    if (line.startsWith('diff --') && diffHeaderRe.test(line)) {
      finalizeCurrent();
      cur = {
        status: 'M',
        renameFrom: '',
        renameTo: '',
        plusPath: '',
        minusPath: '',
        additions: 0,
        deletions: 0,
        isBinary: false,
        inHunk: false,
        lines: [line],
      };
    } else if (cur) {
      cur.lines.push(line);
      if (!cur.inHunk) {
        if (line.startsWith('@@')) {
          cur.inHunk = true;
        } else if (line.startsWith('new file mode ')) {
          cur.status = 'A';
        } else if (line.startsWith('deleted file mode ')) {
          cur.status = 'D';
        } else if (line.startsWith('rename from ')) {
          cur.status = 'R';
          cur.renameFrom = line.slice('rename from '.length).trim();
        } else if (line.startsWith('rename to ')) {
          cur.status = 'R';
          cur.renameTo = line.slice('rename to '.length).trim();
        } else if (line.startsWith('copy from ')) {
          cur.status = 'C';
          cur.renameFrom = line.slice('copy from '.length).trim();
        } else if (line.startsWith('copy to ')) {
          cur.status = 'C';
          cur.renameTo = line.slice('copy to '.length).trim();
        } else if (line.startsWith('+++ ')) {
          const candidate = line.slice(4).trim();
          if (candidate !== '/dev/null') cur.plusPath = stripDiffPathPrefix(candidate);
        } else if (line.startsWith('--- ')) {
          const candidate = line.slice(4).trim();
          if (candidate !== '/dev/null') cur.minusPath = stripDiffPathPrefix(candidate);
        } else if (line.startsWith('Binary files ') || line.startsWith('GIT binary patch')) {
          cur.isBinary = true;
        }
      } else {
        if (line.startsWith('@@')) continue;
        if (line.startsWith('+')) cur.additions++;
        else if (line.startsWith('-')) cur.deletions++;
      }
    } else {
      preambleLines.push(line);
    }
  }

  finalizeCurrent();

  while (preambleLines.length && !/\S/.test(preambleLines[preambleLines.length - 1])) {
    preambleLines.pop();
  }

  return { preambleLines, files };
}

function parseCommitPreamble(preambleLines) {
  let sha = '';
  let authorName = '';
  let authorEmail = '';
  let date = '';
  const msgLines = [];
  let inMsg = false;

  for (const line of preambleLines) {
    if (!inMsg) {
      if (line.startsWith('commit ')) {
        sha = line.slice(7).trim().split(/\s+/)[0];
        continue;
      }
      if (line.startsWith('Author:')) {
        const raw = line.slice(7).trim();
        const match = raw.match(/^(.*?)\s*<([^>]+)>$/);
        if (match) {
          authorName = match[1].trim();
          authorEmail = match[2].trim();
        } else {
          authorName = raw;
        }
        continue;
      }
      if (line.startsWith('Date:')) {
        date = line.slice(5).trim();
        continue;
      }
      if (line === '') {
        inMsg = true;
        continue;
      }
    } else {
      msgLines.push(line.replace(/^ {4}/, ''));
    }
  }

  while (msgLines.length && !msgLines[0].trim()) msgLines.shift();
  /* v8 ignore next */
  while (msgLines.length && !msgLines[msgLines.length - 1].trim()) msgLines.pop();

  const subject = msgLines[0] || '';
  const bodyLines = msgLines.slice(1);
  while (bodyLines.length && !bodyLines[0].trim()) bodyLines.shift();

  return { sha, authorName, authorEmail, date, subject, bodyLines };
}

function getAuthorInitials(name) {
  /* v8 ignore next */
  const parts = String(name || '?').trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
  }
  /* v8 ignore next */
  return (parts[0] || '?').slice(0, 2).toUpperCase();
}

function getAvatarColor(name) {
  const palette = ['#2563eb', '#7c3aed', '#db2777', '#059669', '#d97706', '#0891b2', '#4f46e5'];
  let hash = 0;
  for (let i = 0; i < name.length; i += 1) {
    hash = ((hash << 5) - hash + name.charCodeAt(i)) | 0;
  }
  return palette[Math.abs(hash) % palette.length];
}

function buildCommitDetailCard(preambleLines, files) {
  const meta = parseCommitPreamble(preambleLines);
  const totalAdded = files.reduce((sum, f) => sum + (f.additions || 0), 0);
  const totalRemoved = files.reduce((sum, f) => sum + (f.deletions || 0), 0);

  const card = document.createElement('div');
  card.className = 'git-commit-detail-card';

  const headerRow = document.createElement('div');
  headerRow.className = 'git-commit-detail-header';

  const titleEl = document.createElement('div');
  titleEl.className = 'git-commit-detail-title';
  titleEl.textContent = meta.subject || 'Commit details';
  headerRow.appendChild(titleEl);

  const collapseBtn = document.createElement('button');
  collapseBtn.type = 'button';
  collapseBtn.className = 'git-commit-detail-collapse-btn';
  collapseBtn.title = 'Toggle commit details';
  collapseBtn.innerHTML =
    '<svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">' +
      '<path d="M8 1.5l-2.5 2.5h1.75v2h1.5V4h1.75L8 1.5zm0 13l2.5-2.5H8.75v-2h-1.5v2H5.5L8 14.5zM2 7.5h12v1H2v-1z"/>' +
    '</svg>';
  collapseBtn.onclick = () => {
    card.classList.toggle('collapsed');
  };
  headerRow.appendChild(collapseBtn);
  card.appendChild(headerRow);

  const detailsWrap = document.createElement('div');
  detailsWrap.className = 'git-commit-detail-rows';

  if (meta.authorName || meta.authorEmail) {
    const authorRow = document.createElement('div');
    authorRow.className = 'git-commit-detail-row';

    const avatar = document.createElement('span');
    avatar.className = 'git-commit-avatar';
    avatar.style.backgroundColor = getAvatarColor(meta.authorName || meta.authorEmail);
    avatar.textContent = getAuthorInitials(meta.authorName || meta.authorEmail);
    authorRow.appendChild(avatar);

    const authorText = document.createElement('span');
    authorText.className = 'git-commit-author-text';
    authorText.textContent = meta.authorEmail
      ? meta.authorName + ' <' + meta.authorEmail + '>'
      : meta.authorName;
    authorRow.appendChild(authorText);

    detailsWrap.appendChild(authorRow);
  }

  if (meta.sha) {
    const shaRow = document.createElement('div');
    shaRow.className = 'git-commit-detail-row';

    const shaIcon = document.createElement('span');
    shaIcon.className = 'git-commit-detail-icon';
    shaIcon.innerHTML =
      '<svg width="15" height="15" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">' +
        '<path d="M10.5 7.75a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0Zm1.43.75a4.002 4.002 0 0 1-7.86 0H.75a.75.75 0 1 1 0-1.5h3.32a4.002 4.002 0 0 1 7.86 0h3.32a.75.75 0 1 1 0 1.5Zm-1.43-.75a2.5 2.5 0 1 0-5 0 2.5 2.5 0 0 0 5 0Z"/>' +
      '</svg>';
    shaRow.appendChild(shaIcon);

    const shaText = document.createElement('span');
    shaText.className = 'git-commit-sha-text';
    shaText.textContent = meta.sha;
    shaRow.appendChild(shaText);

    const copyBtn = document.createElement('button');
    copyBtn.type = 'button';
    copyBtn.className = 'git-commit-copy-btn';
    copyBtn.title = 'Copy commit SHA';
    const copyIconSvg =
      '<svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">' +
        '<path d="M0 6.75C0 5.784.784 5 1.75 5h1.5a.75.75 0 0 1 0 1.5h-1.5a.25.25 0 0 0-.25.25v7.5c0 .138.112.25.25.25h7.5a.25.25 0 0 0 .25-.25v-1.5a.75.75 0 0 1 1.5 0v1.5A1.75 1.75 0 0 1 9.25 16h-7.5A1.75 1.75 0 0 1 0 14.25Z"/>' +
        '<path d="M5 1.75C5 .784 5.784 0 6.75 0h7.5C15.216 0 16 .784 16 1.75v7.5A1.75 1.75 0 0 1 14.25 11h-7.5A1.75 1.75 0 0 1 5 9.25Zm1.75-.25a.25.25 0 0 0-.25.25v7.5c0 .138.112.25.25.25h7.5a.25.25 0 0 0 .25-.25v-7.5a.25.25 0 0 0-.25-.25Z"/>' +
      '</svg>';
    const checkIconSvg =
      '<svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">' +
        '<path d="M13.78 4.22a.75.75 0 0 1 0 1.06l-7.25 7.25a.75.75 0 0 1-1.06 0L2.22 9.28a.751.751 0 0 1 .018-1.042.751.751 0 0 1 1.042-.018L6 10.94l6.72-6.72a.75.75 0 0 1 1.06 0Z"/>' +
      '</svg>';
    copyBtn.innerHTML = copyIconSvg;
    copyBtn.onclick = () => {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(meta.sha).catch(() => {});
      }
      copyBtn.innerHTML = checkIconSvg;
      copyBtn.classList.add('copied');
      setTimeout(() => {
        copyBtn.innerHTML = copyIconSvg;
        copyBtn.classList.remove('copied');
      }, 1500);
    };
    shaRow.appendChild(copyBtn);

    detailsWrap.appendChild(shaRow);
  }

  const statsRow = document.createElement('div');
  statsRow.className = 'git-commit-detail-row';

  const statsIcon = document.createElement('span');
  statsIcon.className = 'git-commit-detail-icon';
  statsIcon.textContent = '±';
  statsRow.appendChild(statsIcon);

  const addedSpan = document.createElement('span');
  addedSpan.className = 'git-commit-stat-added';
  addedSpan.textContent = totalAdded + (totalAdded === 1 ? ' added line' : ' added lines');
  statsRow.appendChild(addedSpan);

  const removedSpan = document.createElement('span');
  removedSpan.className = 'git-commit-stat-removed';
  removedSpan.textContent = totalRemoved + (totalRemoved === 1 ? ' removed line' : ' removed lines');
  statsRow.appendChild(removedSpan);

  detailsWrap.appendChild(statsRow);

  if (meta.bodyLines.length) {
    const bodyMsg = document.createElement('div');
    bodyMsg.className = 'git-commit-detail-body';
    bodyMsg.textContent = meta.bodyLines.join('\n');
    detailsWrap.appendChild(bodyMsg);
  }

  card.appendChild(detailsWrap);

  const filesBar = document.createElement('div');
  filesBar.className = 'git-commit-files-bar';
  const filesCount = document.createElement('span');
  filesCount.className = 'git-commit-files-bar-count';
  filesCount.textContent = files.length + (files.length === 1 ? ' changed file' : ' changed files');
  filesBar.appendChild(filesCount);

  if (files.length) {
    const firstFile = document.createElement('span');
    firstFile.className = 'git-commit-files-bar-path';
    firstFile.textContent = files[0].path;
    firstFile.title = files[0].path;
    filesBar.appendChild(firstFile);
  }

  card.appendChild(filesBar);
  return card;
}

function renderHistoryCommitDiff(headEl, bodyEl, titleText, diffText) {
  closeDiffOptionsMenu();
  activeHistorySplitRerender = null;
  if (bodyEl && bodyEl.classList) {
    bodyEl.classList.toggle('wrap-lines', diffWrapLines);
    bodyEl.classList.toggle('git-diff-split', diffSplitView);
  }
  headEl.innerHTML = '';
  const titleSpan = document.createElement('span');
  titleSpan.className = 'git-diff-head-title';
  titleSpan.textContent = titleText;
  titleSpan.title = titleText;
  headEl.appendChild(titleSpan);

  if (!diffText || !/\S/.test(diffText)) {
    bodyEl.innerHTML = '<div class="git-empty">No diff output to display.</div>';
    return;
  }

  const { preambleLines, files } = parseCommitDiff(diffText);
  bodyEl.innerHTML = '';

  if (preambleLines.length) {
    bodyEl.appendChild(buildCommitDetailCard(preambleLines, files));
  }

  if (!files.length) {
    /* v8 ignore next 3 */
    if (!preambleLines.length) {
      bodyEl.innerHTML = '<div class="git-empty">No file changes to display.</div>';
    }
    return;
  }

  const actionsWrap = document.createElement('div');
  actionsWrap.className = 'git-diff-head-actions';

  const countSpan = document.createElement('span');
  countSpan.className = 'git-diff-file-count';
  countSpan.textContent = files.length + (files.length === 1 ? ' file' : ' files');
  actionsWrap.appendChild(countSpan);

  const splitBtn = document.createElement('button');
  splitBtn.type = 'button';
  splitBtn.className = 'git-btn git-btn-sm git-diff-split-btn' + (diffSplitView ? ' active' : '');
  splitBtn.textContent = 'Split';
  splitBtn.title = 'Toggle split (side-by-side) diff view';
  splitBtn.setAttribute('aria-pressed', diffSplitView ? 'true' : 'false');
  splitBtn.onclick = toggleDiffSplitView;
  actionsWrap.appendChild(splitBtn);

  const wrapBtn = document.createElement('button');
  wrapBtn.type = 'button';
  wrapBtn.className = 'git-btn git-btn-sm git-diff-wrap-btn' + (diffWrapLines ? ' active' : '');
  wrapBtn.textContent = 'Wrap';
  wrapBtn.title = 'Toggle line wrapping';
  wrapBtn.setAttribute('aria-pressed', diffWrapLines ? 'true' : 'false');
  wrapBtn.onclick = toggleDiffWrapLines;
  actionsWrap.appendChild(wrapBtn);

  const expandAllBtn = document.createElement('button');
  expandAllBtn.type = 'button';
  expandAllBtn.id = 'gitHistoryExpandAllBtn';
  expandAllBtn.className = 'git-btn git-btn-sm';
  expandAllBtn.textContent = '↕ Expand All';
  expandAllBtn.title = 'Expand all file diffs / context';
  actionsWrap.appendChild(expandAllBtn);

  const diffGearBtn = document.createElement('button');
  diffGearBtn.type = 'button';
  diffGearBtn.className = 'git-btn git-btn-sm git-diff-gear-btn';
  diffGearBtn.textContent = '⚙ ▾';
  diffGearBtn.title = 'Diff display options';
  diffGearBtn.onclick = (e) => {
    e.stopPropagation();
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
        ? diffWrapLines
        : opt.key === 'splitDiff'
          ? diffSplitView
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
      if (activeDiffMenuCleanup) document.addEventListener('click', closeMenu);
    }, 0);
    activeDiffMenuCleanup = () => {
      clearTimeout(timerId);
      document.removeEventListener('click', closeMenu);
      menu.remove();
    };
  };
  actionsWrap.appendChild(diffGearBtn);

  headEl.appendChild(actionsWrap);

  const filesWrap = document.createElement('div');
  filesWrap.className = 'git-diff-files';

  const cards = [];
  let expandAllToken = 0;

  function setCardExpanded(card, expanded) {
    /* v8 ignore next */
    if (card.expanded === expanded) return;
    card.expanded = expanded;
    card.renderToken += 1;
    card.el.classList.toggle('expanded', expanded);
    card.toggleBtn.textContent = expanded ? '−' : '+';
    card.toggleBtn.setAttribute('aria-expanded', expanded ? 'true' : 'false');
    card.toggleBtn.title = expanded ? 'Collapse file diff' : 'Expand file diff';
    if (expanded && !card.rendered) {
      const token = card.renderToken;
      renderDiffContentChunked(card.bodyEl, card.lines, () => card.expanded && card.renderToken === token, card.path);
      card.rendered = true;
    } else if (!expanded && card.rendered && card.lines.length > COLLAPSE_FREE_THRESHOLD) {
      card.bodyEl.textContent = '';
      card.rendered = false;
    }
  }

  activeHistorySplitRerender = () => {
    if (!filesWrap.isConnected) return;
    cards.forEach((card) => {
      card.renderToken += 1;
      card.bodyEl.textContent = '';
      card.rendered = false;
      if (card.expanded) {
        const token = card.renderToken;
        renderDiffContentChunked(card.bodyEl, card.lines, () => card.expanded && card.renderToken === token, card.path);
        card.rendered = true;
      }
    });
  };

  function updateExpandAllButton() {
    const allExpanded = cards.length > 0 && cards.every((c) => c.expanded);
    expandAllBtn.textContent = allExpanded ? '− Collapse All' : '＋ Expand All';
    expandAllBtn.title = allExpanded ? 'Collapse all file diffs' : 'Expand all file diffs';
  }

  const frag = document.createDocumentFragment();
  files.forEach((file) => {
    const cardEl = document.createElement('div');
    cardEl.className = 'git-diff-file';

    const fileHead = document.createElement('div');
    fileHead.className = 'git-diff-file-head';

    const toggleBtn = document.createElement('button');
    toggleBtn.type = 'button';
    toggleBtn.className = 'git-diff-file-toggle';
    toggleBtn.textContent = '+';
    toggleBtn.setAttribute('aria-expanded', 'false');
    toggleBtn.title = 'Expand file diff';

    const statusBadge = document.createElement('span');
    statusBadge.className = 'git-diff-status status-' + file.status.toLowerCase();
    statusBadge.textContent = file.status;

    const pathSpan = document.createElement('span');
    pathSpan.className = 'git-diff-file-path';
    pathSpan.textContent = file.path;
    pathSpan.title = file.path;

    fileHead.oncontextmenu = (e) => {
      e.preventDefault();
      e.stopPropagation();
      openFilePathContextMenu(e.clientX, e.clientY, file.path);
    };

    const statsSpan = document.createElement('span');
    statsSpan.className = 'git-diff-file-stats';
    if (file.isBinary) {
      const binSpan = document.createElement('span');
      binSpan.className = 'git-diff-stat-bin';
      binSpan.textContent = 'Binary';
      statsSpan.appendChild(binSpan);
    } else {
      if (file.additions > 0) {
        const addSpan = document.createElement('span');
        addSpan.className = 'git-diff-stat-add';
        addSpan.textContent = '+' + file.additions;
        statsSpan.appendChild(addSpan);
      }
      if (file.deletions > 0) {
        const delSpan = document.createElement('span');
        delSpan.className = 'git-diff-stat-del';
        delSpan.textContent = '-' + file.deletions;
        statsSpan.appendChild(delSpan);
      }
    }

    fileHead.appendChild(toggleBtn);
    fileHead.appendChild(statusBadge);
    fileHead.appendChild(pathSpan);
    fileHead.appendChild(statsSpan);

    const fileBody = document.createElement('div');
    fileBody.className = 'git-diff-file-body';

    cardEl.appendChild(fileHead);
    cardEl.appendChild(fileBody);
    frag.appendChild(cardEl);

    const card = {
      el: cardEl,
      toggleBtn,
      bodyEl: fileBody,
      lines: file.lines,
      expanded: false,
      rendered: false,
      renderToken: 0,
    };
    cards.push(card);

    const onToggle = (ev) => {
      ev.stopPropagation();
      expandAllToken += 1;
      setCardExpanded(card, !card.expanded);
      updateExpandAllButton();
    };
    toggleBtn.onclick = onToggle;
    fileHead.onclick = onToggle;
  });
  filesWrap.appendChild(frag);

  expandAllBtn.onclick = () => {
    expandAllToken += 1;
    const token = expandAllToken;
    const allExpanded = cards.every((c) => c.expanded);
    if (allExpanded) {
      cards.forEach((card) => setCardExpanded(card, false));
      updateExpandAllButton();
      return;
    }

    let pendingLines = 0;
    const toExpand = [];
    for (let i = 0; i < cards.length; i++) {
      if (!cards[i].expanded) {
        toExpand.push(cards[i]);
        pendingLines += Math.min(cards[i].lines.length, MAX_INITIAL_DIFF_LINES);
      }
    }

    if (pendingLines <= EXPAND_ALL_FRAME_LINE_BUDGET) {
      toExpand.forEach((card) => setCardExpanded(card, true));
      updateExpandAllButton();
      return;
    }

    let idx = 0;
    const expandBatch = () => {
      if (token !== expandAllToken || !filesWrap.isConnected) return;
      let budget = 0;
      while (idx < toExpand.length && (budget === 0 || budget < EXPAND_ALL_FRAME_LINE_BUDGET)) {
        const card = toExpand[idx++];
        setCardExpanded(card, true);
        budget += Math.min(card.lines.length, MAX_INITIAL_DIFF_LINES);
      }
      updateExpandAllButton();
      if (idx < toExpand.length) {
        requestAnimationFrame(expandBatch);
      }
    };
    expandBatch();
  };

  bodyEl.appendChild(filesWrap);
}

export { renderHistoryCommitDiff, renderUnifiedDiff, getMediaCategory, renderMediaPreview, parseSplitDiffRows, parseUnifiedDiffLines, parseDiffFileSection };
