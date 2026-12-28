import { confirmDialog, invoke, parseRustError, showToast } from '../utils.js';
import { gitState } from '../state.js';
import { el } from '../dom.js';
import { EDITOR_APP_MAP, getConfiguredExternalEditor, loadSettings, saveSettings } from '../settings-modal.js';

let conflictFilesListDelegated = false;
let conflictEditorPickerBound = false;
let listCallbacks = {
  onOpenInlineResolver: null,
  onResolveStrategy: null,
};

export function syncConflictEditorButtons() {
  if (!el.conflictFilesList) return;
  const editorInfo = getConfiguredExternalEditor();
  el.conflictFilesList.querySelectorAll('button[data-conflict-action="open-editor"]').forEach((btn) => {
    btn.textContent = '💻 ' + editorInfo.label;
    btn.title = 'Open in ' + editorInfo.label;
  });
}

export function syncConflictEditorPicker() {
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
    } else if (action === 'resolve' && filePath && listCallbacks.onOpenInlineResolver) {
      listCallbacks.onOpenInlineResolver(filePath);
    } else if (action === 'mark-resolved' && filePath && listCallbacks.onResolveStrategy) {
      listCallbacks.onResolveStrategy(filePath, 'mark-resolved');
    } else if (action === 'mark-resolved-unverified' && filePath && listCallbacks.onResolveStrategy) {
      confirmDialog('Conflict markers could not be checked. Mark this file resolved anyway?', {
        title: 'Mark Resolved',
      }).then((confirmed) => {
        if (confirmed) listCallbacks.onResolveStrategy(filePath, 'mark-resolved-allow-markers');
      });
    }
  });
}

export function syncConflictFilesListActive() {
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

export function renderConflictFilesListView(callbacks) {
  if (callbacks) listCallbacks = { ...listCallbacks, ...callbacks };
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
