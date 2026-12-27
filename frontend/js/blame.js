import { invoke, escapeHtml, showToast, parseRustError } from './utils.js';
import { gitState } from './state.js';
import { renderUnifiedDiff } from './diff.js';

const blameState = {
  open: false,
  filePath: '',
  mode: 'blame',
  selectedSha: null,
  requestSeq: 0,
};

let initialized = false;

function getElements() {
  return {
    modal: document.getElementById('blameModal'),
    title: document.getElementById('blameModalTitle'),
    closeBtn: document.getElementById('blameModalCloseBtn'),
    blameBtn: document.getElementById('blameModeBlameBtn'),
    historyBtn: document.getElementById('blameModeHistoryBtn'),
    body: document.getElementById('blameModalBody'),
  };
}

function updateModeButtons() {
  const { blameBtn, historyBtn } = getElements();
  if (blameBtn) {
    blameBtn.classList.toggle('active', blameState.mode === 'blame');
    blameBtn.setAttribute('aria-pressed', String(blameState.mode === 'blame'));
  }
  if (historyBtn) {
    historyBtn.classList.toggle('active', blameState.mode === 'history');
    historyBtn.setAttribute('aria-pressed', String(blameState.mode === 'history'));
  }
}

async function loadCommitDiffInto(container, sha, filePath) {
  if (!container || !sha) return;
  const repoPath = gitState.repoRoot;
  container.innerHTML = '<div class="blame-loading">Loading commit diff...</div>';
  try {
    const diffText = await invoke('git_commit_diff', { repoPath, sha });
    container.innerHTML = '';
    renderUnifiedDiff(container, diffText || '', filePath);
  } catch (err) {
    const msg = parseRustError(err).message;
    container.innerHTML = `<div class="blame-error">Failed to load diff: ${escapeHtml(msg)}</div>`;
    showToast(`Failed to load commit diff: ${msg}`);
  }
}

async function renderBlameView() {
  const { body } = getElements();
  if (!body) return;

  const repoPath = gitState.repoRoot;
  const filePath = blameState.filePath;
  const seq = ++blameState.requestSeq;

  body.innerHTML = '<div class="blame-loading">Loading blame...</div>';

  try {
    const lines = await invoke('git_blame_file', { repoPath, filePath });
    if (seq !== blameState.requestSeq) return;

    if (!Array.isArray(lines) || lines.length === 0) {
      body.innerHTML = '<div class="blame-empty">No blame information available for this file.</div>';
      return;
    }

    const rowsHtml = lines
      .map(
        (line) =>
          `<tr class="blame-row">` +
          `<td class="blame-line-num">${escapeHtml(line.lineNumber)}</td>` +
          `<td class="blame-sha"><button type="button" class="blame-sha-btn" data-sha="${escapeHtml(line.sha)}" title="${escapeHtml(line.summary || line.sha)}">${escapeHtml(line.shortSha || String(line.sha || '').slice(0, 7))}</button></td>` +
          `<td class="blame-author" title="${escapeHtml(line.author)}">${escapeHtml(line.author)}</td>` +
          `<td class="blame-date">${escapeHtml(line.date)}</td>` +
          `<td class="blame-code"><code>${escapeHtml(line.content)}</code></td>` +
          `</tr>`
      )
      .join('');

    body.innerHTML =
      `<div class="blame-table-wrap">` +
      `<table class="blame-table">` +
      `<thead><tr><th>#</th><th>Commit</th><th>Author</th><th>Date</th><th>Code</th></tr></thead>` +
      `<tbody>${rowsHtml}</tbody>` +
      `</table>` +
      `</div>`;

    body.querySelectorAll('.blame-sha-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const sha = btn.getAttribute('data-sha');
        if (!sha) return;
        blameState.selectedSha = sha;
        blameState.mode = 'history';
        updateModeButtons();
        renderHistoryView(sha);
      });
    });
  } catch (err) {
    if (seq !== blameState.requestSeq) return;
    const msg = parseRustError(err).message;
    body.innerHTML = `<div class="blame-error">Failed to load blame: ${escapeHtml(msg)}</div>`;
    showToast(`Failed to load blame: ${msg}`);
  }
}

async function renderHistoryView(preferredSha = null) {
  const { body } = getElements();
  if (!body) return;

  const repoPath = gitState.repoRoot;
  const filePath = blameState.filePath;
  const seq = ++blameState.requestSeq;

  body.innerHTML = '<div class="blame-loading">Loading file history...</div>';

  try {
    const entries = await invoke('git_file_history', { repoPath, filePath, limit: 100 });
    if (seq !== blameState.requestSeq) return;

    if (!Array.isArray(entries) || entries.length === 0) {
      body.innerHTML = '<div class="blame-empty">No commit history found for this file.</div>';
      return;
    }

    const initialSha =
      preferredSha && entries.some((e) => e.sha === preferredSha)
        ? preferredSha
        : entries[0].sha;
    blameState.selectedSha = initialSha;

    const listHtml = entries
      .map(
        (entry) =>
          `<button type="button" class="blame-history-item${entry.sha === initialSha ? ' active' : ''}" data-sha="${escapeHtml(entry.sha)}">` +
          `<div class="blame-history-item-top">` +
          `<span class="blame-history-sha">${escapeHtml(entry.shortSha)}</span>` +
          `<span class="blame-history-date">${escapeHtml(entry.date)}</span>` +
          `</div>` +
          `<div class="blame-history-subject">${escapeHtml(entry.subject)}</div>` +
          `<div class="blame-history-author">${escapeHtml(entry.author)}</div>` +
          `</button>`
      )
      .join('');

    body.innerHTML =
      `<div class="blame-history-layout">` +
      `<div class="blame-history-list">${listHtml}</div>` +
      `<div class="blame-history-diff"></div>` +
      `</div>`;

    const diffPane = body.querySelector('.blame-history-diff');
    const items = body.querySelectorAll('.blame-history-item');

    items.forEach((item) => {
      item.addEventListener('click', () => {
        const sha = item.getAttribute('data-sha');
        if (!sha) return;
        blameState.selectedSha = sha;
        items.forEach((el) => el.classList.toggle('active', el === item));
        loadCommitDiffInto(diffPane, sha, filePath);
      });
    });

    await loadCommitDiffInto(diffPane, initialSha, filePath);
  } catch (err) {
    if (seq !== blameState.requestSeq) return;
    const msg = parseRustError(err).message;
    body.innerHTML = `<div class="blame-error">Failed to load file history: ${escapeHtml(msg)}</div>`;
    showToast(`Failed to load file history: ${msg}`);
  }
}

async function openBlameModal(filePath, initialMode = 'blame') {
  if (!filePath || !gitState.repoRoot) return;
  const { modal, title } = getElements();
  if (!modal) return;

  blameState.open = true;
  blameState.filePath = filePath;
  blameState.mode = initialMode === 'history' ? 'history' : 'blame';
  blameState.selectedSha = null;

  if (title) {
    title.textContent = filePath;
  }

  modal.classList.remove('hidden');
  modal.classList.add('open');
  updateModeButtons();

  if (blameState.mode === 'history') {
    await renderHistoryView();
  } else {
    await renderBlameView();
  }
}

function closeBlameModal() {
  const { modal } = getElements();
  blameState.open = false;
  blameState.requestSeq += 1;
  if (modal) {
    modal.classList.add('hidden');
    modal.classList.remove('open');
  }
}

function initBlameModal() {
  if (initialized) return;
  initialized = true;

  const { modal, closeBtn, blameBtn, historyBtn } = getElements();

  if (closeBtn) {
    closeBtn.addEventListener('click', () => closeBlameModal());
  }

  if (blameBtn) {
    blameBtn.addEventListener('click', () => {
      if (!blameState.open || blameState.mode === 'blame') return;
      blameState.mode = 'blame';
      updateModeButtons();
      renderBlameView();
    });
  }

  if (historyBtn) {
    historyBtn.addEventListener('click', () => {
      if (!blameState.open || blameState.mode === 'history') return;
      blameState.mode = 'history';
      updateModeButtons();
      renderHistoryView(blameState.selectedSha);
    });
  }

  if (modal) {
    modal.addEventListener('click', (e) => {
      if (e.target === modal) {
        closeBlameModal();
      }
    });
  }

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && blameState.open) {
      closeBlameModal();
    }
  });
}

export { openBlameModal, closeBlameModal, initBlameModal };
