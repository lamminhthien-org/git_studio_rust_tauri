import { confirmDialog, invoke, parseRustError, showToast } from './utils.js';
import { gitState } from './state.js';
import { el } from './dom.js';
import { refreshGitStatus } from './stashes-sync.js';
import { EDITOR_APP_MAP, getConfiguredExternalEditor, loadSettings, saveSettings } from './settings-modal.js';

let conflictFilesListDelegated = false;
let conflictEditorPickerBound = false;
let resolverHunksDelegated = false;
let currentConflictHunks = [];

function syncConflictEditorPicker() {
  const select = el.conflictEditorSelect;
  if (!select) return;
  if (!select.options.length) {
    Object.entries(EDITOR_APP_MAP).forEach(([name, info]) => {
      const opt = document.createElement('option');
      opt.value = name;
      opt.textContent = info.label;
      select.appendChild(opt);
    });
  }
  const settings = loadSettings();
  const currentName = EDITOR_APP_MAP[settings.externalEditor] ? settings.externalEditor : 'Visual Studio Code';
  if (select.value !== currentName) select.value = currentName;

  if (!conflictEditorPickerBound) {
    conflictEditorPickerBound = true;
    select.addEventListener('change', () => {
      const next = select.value;
      if (!EDITOR_APP_MAP[next]) return;
      saveSettings({ ...loadSettings(), externalEditor: next });
      syncConflictEditorButtons();
    });
    window.addEventListener('git-studio-settings-changed', () => {
      syncConflictEditorPicker();
      syncConflictEditorButtons();
    });
  }
}

function syncConflictEditorButtons() {
  if (!el.conflictFilesList) return;
  const editorInfo = getConfiguredExternalEditor();
  el.conflictFilesList.querySelectorAll('button[data-conflict-action="open-editor"]').forEach((btn) => {
    btn.textContent = '💻 ' + editorInfo.label;
    btn.title = 'Open in ' + editorInfo.label;
  });
}

// ---- Conflict Resolution Modal ----
function getConflictOpLabels(op) {
  if (op === 'rebase') return { title: '⚠️ Resolve conflicts before rebasing', abort: 'Abort Rebase', cont: 'Continue Rebase' };
  if (op === 'revert') return { title: '⚠️ Resolve conflicts before reverting', abort: 'Abort Revert', cont: 'Continue Revert' };
  if (op === 'merge') return { title: '⚠️ Resolve conflicts before merging', abort: 'Close', cont: 'All Conflicts Resolved' };
  return { title: '⚠️ Resolve conflicts before cherry-picking', abort: 'Abort Cherry-pick', cont: 'Continue Cherry-pick' };
}

async function openConflictModal(preferredOp = null, focusFilePath = null) {
  gitState.conflictModal.open = true;
  gitState.conflictModal.trackedFiles = [];
  gitState.conflictModal.activeConflicts = {};
  gitState.conflictModal.editingFile = null;
  gitState.conflictModal.editingContent = '';
  currentConflictHunks = [];
  el.inlineResolver.classList.remove('open');
  el.conflictModal.classList.add('open');
  syncConflictEditorPicker();
  await refreshConflictModal(preferredOp);
  if (focusFilePath) await openInlineConflictResolver(focusFilePath);
}

function closeConflictModal() {
  gitState.conflictModal.open = false;
  gitState.conflictModal.editingFile = null;
  gitState.conflictModal.editingContent = '';
  gitState.conflictModal.trackedFiles = [];
  gitState.conflictModal.activeConflicts = {};
  currentConflictHunks = [];
  el.inlineResolver.classList.remove('open');
  el.conflictModal.classList.remove('open');
  el.resolverTextarea.value = '';
  el.resolverHunks.innerHTML = '';
  el.conflictFilesList.innerHTML = '';
}

async function refreshConflictModal(preferredOp = null) {
  try {
    const data = await invoke('git_conflicts', { repoPath: gitState.repoRoot });
    const op = data.operation || preferredOp || gitState.conflictModal.operation || 'cherry-pick';
    gitState.conflictModal.operation = op;

    const labels = getConflictOpLabels(op);
    el.conflictModalTitle.textContent = labels.title;
    el.conflictAbortBtn.textContent = labels.abort;
    el.conflictAbortBtn.style.display = op === 'merge' ? 'none' : '';
    el.conflictContinueBtn.textContent = labels.cont;

    const activeMap = {};
    const trackedSet = new Set(gitState.conflictModal.trackedFiles);
    (data.conflicts || []).forEach((f) => {
      activeMap[f.path] = f;
      if (!trackedSet.has(f.path)) {
        trackedSet.add(f.path);
        gitState.conflictModal.trackedFiles.push(f.path);
      }
    });
    gitState.conflictModal.activeConflicts = activeMap;

    const unresolvedCount = (data.conflicts || []).length;
    if (unresolvedCount > 0) {
      el.conflictSummaryBar.className = 'ghd-conflict-summary unresolved';
      el.conflictSummaryText.textContent = '⚠️ ' + unresolvedCount + (unresolvedCount === 1 ? ' conflicted file remaining' : ' conflicted files remaining');
      el.conflictContinueBtn.disabled = true;
    } else {
      el.conflictSummaryBar.className = 'ghd-conflict-summary resolved';
      el.conflictSummaryText.textContent = '✅ All conflicts resolved — ready to continue';
      el.conflictContinueBtn.disabled = false;
    }
    renderConflictFilesList();
  } catch (err) {
    showToast('Failed to inspect conflicts: ' + parseRustError(err).message);
  }
}

function bindConflictFilesListEvents() {
  if (conflictFilesListDelegated || !el.conflictFilesList) return;
  conflictFilesListDelegated = true;

  el.conflictFilesList.addEventListener('click', (e) => {
    const btn = e.target && e.target.closest('button[data-conflict-action]');
    if (!btn) return;
    const row = btn.closest('.ghd-conflict-row');
    const filePath = row ? row.dataset.path : '';
    const action = btn.dataset.conflictAction;
    if (action === 'open-editor') {
      const editorInfo = getConfiguredExternalEditor();
      invoke('open_external', { app: editorInfo.app, repoPath: gitState.repoRoot }).catch((err) => {
        showToast(parseRustError(err).message);
      });
    } else if (action === 'resolve' && filePath) {
      openInlineConflictResolver(filePath);
    } else if (action === 'mark-resolved' && filePath) {
      resolveConflictStrategy(filePath, 'mark-resolved');
    } else if (action === 'mark-resolved-unverified' && filePath) {
      confirmDialog('Conflict markers could not be checked. Mark this file resolved anyway?', {
        title: 'Mark Resolved',
      }).then((confirmed) => {
        if (confirmed) resolveConflictStrategy(filePath, 'mark-resolved-allow-markers');
      });
    }
  });
}

function syncConflictFilesListActive() {
  if (!el.conflictFilesList) return;
  const editingFile = gitState.conflictModal.editingFile;
  const rows = el.conflictFilesList.querySelectorAll('.ghd-conflict-row');
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const isEditing = editingFile !== null && row.dataset.path === editingFile;
    row.classList.toggle('active', isEditing);
    const resolveBtn = row.querySelector('button[data-conflict-action="resolve"]');
    if (resolveBtn) resolveBtn.textContent = isEditing ? 'Editing…' : 'Resolve';
  }
}

function renderConflictFilesList() {
  bindConflictFilesListEvents();
  const tracked = gitState.conflictModal.trackedFiles;
  const activeMap = gitState.conflictModal.activeConflicts;
  el.conflictFilesList.innerHTML = '';

  if (!tracked.length) {
    el.conflictFilesList.innerHTML = '<div class="git-empty">No conflicted files detected.</div>';
    return;
  }

  const frag = document.createDocumentFragment();
  tracked.forEach((filePath) => {
    const conflict = activeMap[filePath];
    const isResolved = !conflict;
    const isEditing = gitState.conflictModal.editingFile === filePath;
    const row = document.createElement('div');
    row.className = 'ghd-conflict-row' + (isEditing ? ' active' : '');
    row.dataset.path = filePath;

    const statusBadge = isResolved
      ? '<span class="ghd-conflict-badge ok">✓ Resolved</span>'
      : '<span class="ghd-conflict-badge warn">' +
          (conflict.binary
            ? 'Binary conflict'
            : conflict.markerCount == null
              ? (conflict.large ? 'Large file — markers not checked' : conflict.missing ? 'File missing' : 'Markers not checked')
              : conflict.markerCount > 0
                ? conflict.markerCount + (conflict.markerCount === 1 ? ' conflict' : ' conflicts')
                : 'Unstaged') +
        '</span>';

    row.innerHTML =
      '<div class="ghd-conflict-file-info">' +
        '<span>' + (isResolved ? '✅' : '⚠️') + '</span>' +
        '<span class="ghd-conflict-path"></span>' +
        statusBadge +
      '</div>' +
      '<div class="ghd-conflict-actions"></div>';

    row.querySelector('.ghd-conflict-path').textContent = filePath;
    const actions = row.querySelector('.ghd-conflict-actions');
    if (!isResolved) {
      const editorInfo = getConfiguredExternalEditor();
      const editorBtn = document.createElement('button');
      editorBtn.type = 'button';
      editorBtn.className = 'ghd-btn ghd-btn-sm';
      editorBtn.dataset.conflictAction = 'open-editor';
      editorBtn.textContent = '💻 ' + editorInfo.label;
      editorBtn.title = 'Open in ' + editorInfo.label;
      actions.appendChild(editorBtn);

      if (!conflict.binary && !conflict.missing) {
        const resolveBtn = document.createElement('button');
        resolveBtn.type = 'button';
        resolveBtn.className = 'ghd-btn ghd-btn-primary ghd-btn-sm';
        resolveBtn.dataset.conflictAction = 'resolve';
        resolveBtn.textContent = isEditing ? 'Editing…' : 'Resolve';
        actions.appendChild(resolveBtn);
      }

      if (conflict.markerCount === 0 || conflict.missing) {
        const markBtn = document.createElement('button');
        markBtn.type = 'button';
        markBtn.className = 'ghd-btn ghd-btn-success ghd-btn-sm';
        markBtn.dataset.conflictAction = 'mark-resolved';
        markBtn.textContent = '✓ Mark Resolved';
        actions.appendChild(markBtn);
      } else if (conflict.markerCount == null && !conflict.binary) {
        const markBtn = document.createElement('button');
        markBtn.type = 'button';
        markBtn.className = 'ghd-btn ghd-btn-success ghd-btn-sm';
        markBtn.dataset.conflictAction = 'mark-resolved-unverified';
        markBtn.textContent = '✓ Mark Resolved (unverified)';
        actions.appendChild(markBtn);
      }
    }
    frag.appendChild(row);
  });
  el.conflictFilesList.appendChild(frag);
}

function parseConflictHunks(text) {
  if (!text) return [];
  const hunks = [];
  const len = text.length;
  let pos = 0;
  let state = 0; // 0 = outside, 1 = ours, 2 = theirs
  let hunkStart = 0;
  let oursStart = 0;
  let oursEnd = 0;
  let theirsStart = 0;

  while (pos < len) {
    const nl = text.indexOf('\n', pos);
    const lineEnd = nl === -1 ? len : nl;
    const nextPos = nl === -1 ? len : nl + 1;
    const lineLen = lineEnd > pos && text.charCodeAt(lineEnd - 1) === 13 ? lineEnd - 1 - pos : lineEnd - pos;

    if (state === 0) {
      if (nl !== -1 && lineLen >= 7 && text.startsWith('<<<<<<<', pos)) {
        hunkStart = pos;
        oursStart = nextPos;
        state = 1;
      }
    } else if (state === 1) {
      if (nl !== -1 && lineLen === 7 && text.startsWith('=======', pos)) {
        oursEnd = pos;
        theirsStart = nextPos;
        state = 2;
      } else if (nl !== -1 && lineLen >= 7 && text.startsWith('<<<<<<<', pos)) {
        hunkStart = pos;
        oursStart = nextPos;
      }
    } else {
      if (lineLen >= 7 && text.startsWith('>>>>>>>', pos)) {
        hunks.push({
          index: hunks.length,
          start: hunkStart,
          end: nextPos,
          ours: text.slice(oursStart, oursEnd),
          theirs: text.slice(theirsStart, pos),
        });
        state = 0;
      }
    }
    pos = nextPos;
  }

  return hunks;
}

function truncateHunkPreview(str) {
  if (!str) return '';
  const MAX_CHARS = 2000;
  const MAX_LINES = 40;
  let end = str.length > MAX_CHARS ? MAX_CHARS : str.length;
  let lines = 0;
  let idx = 0;
  while (idx < end) {
    const nl = str.indexOf('\n', idx);
    if (nl === -1 || nl >= end) break;
    lines += 1;
    if (lines >= MAX_LINES) {
      end = nl;
      break;
    }
    idx = nl + 1;
  }
  if (end < str.length) {
    return str.slice(0, end) + '\n… (preview truncated — full block will be applied)';
  }
  return str;
}

function bindResolverHunksEvents() {
  if (resolverHunksDelegated || !el.resolverHunks) return;
  resolverHunksDelegated = true;

  el.resolverHunks.addEventListener('click', (e) => {
    const btn = e.target && e.target.closest('button[data-choice]');
    if (!btn) return;
    const card = btn.closest('.ghd-hunk-card');
    if (!card) return;
    const hunk = currentConflictHunks[Number(card.dataset.hunkIdx)];
    if (!hunk) return;
    const choice = btn.dataset.choice;
    const replacement = choice === 'ours' ? hunk.ours : choice === 'theirs' ? hunk.theirs : hunk.ours + hunk.theirs;
    applyHunkChoice(hunk, replacement);
  });
}

function renderConflictHunks(text) {
  bindResolverHunksEvents();
  const hunks = parseConflictHunks(text);
  currentConflictHunks = hunks;
  el.resolverHunks.innerHTML = '';
  el.resolverMarkerStatus.textContent =
    hunks.length === 0
      ? '✅ 0 conflict markers remaining'
      : '⚠️ ' + hunks.length + (hunks.length === 1 ? ' conflict block remaining' : ' conflict blocks remaining');

  if (!hunks.length) return;

  const frag = document.createDocumentFragment();
  hunks.forEach((hunk, i) => {
    const card = document.createElement('div');
    card.className = 'ghd-hunk-card';
    card.dataset.hunkIdx = String(i);
    card.innerHTML =
      '<div class="ghd-hunk-bar">' +
        '<strong>Conflict #' + (i + 1) + '</strong>' +
        '<div style="display:flex;gap:5px;flex-wrap:wrap">' +
          '<button type="button" class="ghd-btn ghd-btn-sm accept-ours" data-choice="ours">Accept Current</button>' +
          '<button type="button" class="ghd-btn ghd-btn-sm accept-theirs" data-choice="theirs">Accept Incoming</button>' +
          '<button type="button" class="ghd-btn ghd-btn-sm accept-both" data-choice="both">Accept Both</button>' +
        '</div>' +
      '</div>' +
      '<div class="ghd-hunk-ours"></div>' +
      '<div class="ghd-hunk-theirs"></div>';
    card.querySelector('.ghd-hunk-ours').textContent = truncateHunkPreview(hunk.ours) || '(empty — current)';
    card.querySelector('.ghd-hunk-theirs').textContent = truncateHunkPreview(hunk.theirs) || '(empty — incoming)';
    frag.appendChild(card);
  });
  el.resolverHunks.appendChild(frag);
}

function countConflictMarkerLines(text) {
  if (!text) return 0;
  let count = 0;
  let pos = 0;
  const len = text.length;
  while (pos < len) {
    if (text.startsWith('<<<<<<<', pos)) count += 1;
    const nl = text.indexOf('\n', pos);
    if (nl === -1) break;
    pos = nl + 1;
  }
  return count;
}

function applyHunkChoice(hunk, replacement) {
  const current = el.resolverTextarea.value;
  const updated = current.slice(0, hunk.start) + replacement + current.slice(hunk.end);
  el.resolverTextarea.value = updated;
  gitState.conflictModal.editingContent = updated;
  renderConflictHunks(updated);
}

async function openInlineConflictResolver(filePath) {
  try {
    const data = await invoke('git_conflict_file', { repoPath: gitState.repoRoot, filePath });
    gitState.conflictModal.editingFile = filePath;
    gitState.conflictModal.editingContent = data.content || '';
    el.resolverFileName.textContent = filePath;
    el.resolverTextarea.value = gitState.conflictModal.editingContent;
    renderConflictHunks(gitState.conflictModal.editingContent);
    el.inlineResolver.classList.add('open');
    syncConflictFilesListActive();
  } catch (err) {
    showToast('Cannot open inline resolver: ' + parseRustError(err).message);
  }
}

async function resolveConflictStrategy(filePath, strategy, content = '') {
  try {
    await invoke('git_conflict_resolve', { repoPath: gitState.repoRoot, filePath, strategy, content });
    if (gitState.conflictModal.editingFile === filePath) {
      gitState.conflictModal.editingFile = null;
      el.inlineResolver.classList.remove('open');
    }
    await refreshGitStatus();
    await refreshConflictModal();
    showToast('Resolved ' + filePath);
  } catch (err) {
    showToast('Resolve failed: ' + parseRustError(err).message);
  }
}

export { closeConflictModal, countConflictMarkerLines, openConflictModal, refreshConflictModal, renderConflictFilesList, renderConflictHunks, resolveConflictStrategy };
