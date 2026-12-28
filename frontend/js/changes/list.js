import { gitState } from '../state.js';
import { el } from '../dom.js';
import { openFilePathContextMenu } from '../branches-commits.js';
import { openConflictModal } from '../conflicts.js';
import {
  applyFileInclusionChange,
  changesRuntime,
  getUnifiedChangedFiles,
  updateChangedFileRowSelection,
  updateCommitButtonState,
} from './state.js';
import { clearSelectedFileDiff, discardFile } from './diff-view.js';
import { handleChangedFileRowClick, openMultiFileContextMenu } from './selection.js';

let changesListDelegated = false;
let lastCtrlContextMenuAt = 0;

function bindChangesListEvents() {
  if (changesListDelegated || !el.changesList) return;
  changesListDelegated = true;

  el.changesList.addEventListener('click', (e) => {
    const target = e.target;
    if (target.closest('.changes-file-checkbox')) return;
    if (target.closest('.changes-resolve-all-btn')) {
      openConflictModal();
      return;
    }
    const resolveBtn = target.closest('.changes-resolve-btn');
    if (resolveBtn) {
      e.stopPropagation();
      const row = resolveBtn.closest('.git-item[data-path]');
      if (row) openConflictModal(null, row.dataset.path);
      return;
    }
    const discardBtn = target.closest('.changes-discard-btn');
    if (discardBtn) {
      e.stopPropagation();
      const row = discardBtn.closest('.changes-file-row[data-path]');
      if (row) discardFile(row.dataset.path, row.dataset.untracked === '1');
      return;
    }
    const row = target.closest('.git-item[data-path]');
    if (row) {
      if (e.ctrlKey && Date.now() - lastCtrlContextMenuAt < 100) {
        return;
      }
      handleChangedFileRowClick(row, e);
    }
  });

  el.changesList.addEventListener('change', (e) => {
    const checkbox = e.target;
    if (!checkbox || !checkbox.classList.contains('changes-file-checkbox')) return;
    const row = checkbox.closest('.changes-file-row[data-path]');
    if (!row) return;
    const filePath = row.dataset.path;
    const isChecked = checkbox.checked;
    const selectedPaths = Array.isArray(gitState.selectedFilePaths) ? gitState.selectedFilePaths : [];
    const targetPaths =
      selectedPaths.length > 1 && selectedPaths.includes(filePath)
        ? selectedPaths
        : [filePath];
    applyFileInclusionChange(targetPaths, isChecked);
  });

  el.changesList.addEventListener('contextmenu', (e) => {
    const row = e.target && e.target.closest('.git-item[data-path]');
    if (!row) return;
    // On macOS, Ctrl+Left-Click triggers `contextmenu` instead of `click`.
    // Treat Ctrl+Left-Click as multi-select toggle rather than opening the context menu.
    if (e.ctrlKey && e.button === 0) {
      e.preventDefault();
      e.stopPropagation();
      lastCtrlContextMenuAt = Date.now();
      handleChangedFileRowClick(row, e);
      return;
    }
    if (!row.classList.contains('changes-file-row')) return;
    e.preventDefault();
    e.stopPropagation();
    const filePath = row.dataset.path;
    const selectedPaths = Array.isArray(gitState.selectedFilePaths) ? gitState.selectedFilePaths : [];
    if (selectedPaths.length > 1 && selectedPaths.includes(filePath)) {
      openMultiFileContextMenu(e.clientX, e.clientY, selectedPaths);
      return;
    }
    const rows = el.changesList ? Array.from(el.changesList.querySelectorAll('.git-item[data-path]')) : [];
    gitState.selectedFilePaths = [filePath];
    gitState.fileSelectionAnchor = rows.indexOf(row);
    updateChangedFileRowSelection();
    openFilePathContextMenu(e.clientX, e.clientY, filePath);
  });
}

export function renderChangesList(status) {
  bindChangesListEvents();
  const conflicts = status.conflicts || [];
  const allFiles = getUnifiedChangedFiles(status);
  const total = allFiles.length + conflicts.length;

  // Prune excludedPaths and selectedFilePaths to only paths currently in status
  const currentPaths = new Set();
  for (let i = 0; i < allFiles.length; i++) currentPaths.add(allFiles[i].path);
  const allValidPaths = new Set(currentPaths);
  for (let i = 0; i < conflicts.length; i++) allValidPaths.add(conflicts[i].path);
  for (const p of Array.from(gitState.excludedPaths)) {
    if (!currentPaths.has(p)) {
      gitState.excludedPaths.delete(p);
    }
  }
  if (!Array.isArray(gitState.selectedFilePaths)) {
    gitState.selectedFilePaths = [];
  }
  gitState.selectedFilePaths = gitState.selectedFilePaths.filter((p) => allValidPaths.has(p));
  if (gitState.selectedFilePaths.length === 0) {
    gitState.fileSelectionAnchor = -1;
  }

  el.changesCount.textContent = total ? '(' + total + ')' : '';
  if (el.changesStashAllBtn) el.changesStashAllBtn.disabled = !total;

  // Update filter option counts in a single pass
  let includedCount = 0;
  let excludedCount = 0;
  let addedCount = 0;
  let modifiedCount = 0;
  let deletedCount = 0;
  for (let i = 0; i < allFiles.length; i++) {
    const item = allFiles[i];
    if (gitState.excludedPaths.has(item.path)) excludedCount += 1;
    else includedCount += 1;
    if (item.kind === 'added') addedCount += 1;
    else if (item.kind === 'deleted') deletedCount += 1;
    else modifiedCount += 1;
  }
  changesRuntime.counts = { total: allFiles.length, included: includedCount, excluded: excludedCount };

  if (el.filterCountIncluded) el.filterCountIncluded.textContent = String(includedCount);
  if (el.filterCountExcluded) el.filterCountExcluded.textContent = String(excludedCount);
  if (el.filterCountAdded) el.filterCountAdded.textContent = String(addedCount);
  if (el.filterCountModified) el.filterCountModified.textContent = String(modifiedCount);
  if (el.filterCountDeleted) el.filterCountDeleted.textContent = String(deletedCount);

  updateCommitButtonState(allFiles.length, includedCount);

  const list = el.changesList;
  list.innerHTML = '';

  if (!total) {
    list.innerHTML = '<div class="git-empty">Working tree clean — no local changes.</div>';
    clearSelectedFileDiff();
    return;
  }

  if (gitState.selectedFile) {
    const stillChanged =
      currentPaths.has(gitState.selectedFile.path) ||
      conflicts.some((item) => item.path === gitState.selectedFile.path);
    if (!stillChanged) {
      clearSelectedFileDiff();
    }
  }

  const frag = document.createDocumentFragment();
  const selectedPath = gitState.selectedFile ? gitState.selectedFile.path : null;
  const selectedPathsSet = new Set(gitState.selectedFilePaths);
  if (selectedPath) selectedPathsSet.add(selectedPath);

  if (conflicts.length) {
    const head = document.createElement('div');
    head.className = 'git-section-head';
    head.innerHTML = '<span>Conflicts (' + conflicts.length + ')</span>';
    const resolveAllBtn = document.createElement('button');
    resolveAllBtn.type = 'button';
    resolveAllBtn.className = 'git-btn git-btn-sm changes-resolve-all-btn';
    resolveAllBtn.textContent = 'Resolve Popup…';
    head.appendChild(resolveAllBtn);
    frag.appendChild(head);

    conflicts.forEach((item) => {
      const row = document.createElement('div');
      row.className =
        'git-item' +
        (selectedPath === item.path ? ' active' : '') +
        (selectedPathsSet.has(item.path) ? ' selected' : '');
      row.dataset.path = item.path;
      row.dataset.staged = '0';
      row.dataset.untracked = item.untracked ? '1' : '0';
      row.innerHTML =
        '<span class="git-badge git-badge-U">!</span>' +
        '<span class="git-item-name"></span>' +
        '<div style="display:flex;gap:4px"><button type="button" class="git-btn git-btn-primary git-btn-sm changes-resolve-btn">Resolve</button></div>';
      row.querySelector('.git-item-name').textContent = item.path;
      frag.appendChild(row);
    });
  }

  const f = gitState.changesFilter;
  const query = (f.text || '').trim().toLowerCase();
  const hasInclusionFilter = f.included || f.excluded;
  const hasStatusFilter = f.added || f.modified || f.deleted;

  const filteredFiles = allFiles.filter((item) => {
    if (query && !item.pathLower.includes(query)) return false;
    const isExcluded = gitState.excludedPaths.has(item.path);
    if (hasInclusionFilter) {
      const matchInc = f.included && !isExcluded;
      const matchExc = f.excluded && isExcluded;
      if (!matchInc && !matchExc) return false;
    }
    if (hasStatusFilter) {
      const kind = item.kind;
      const matchKind = (f.added && kind === 'added') || (f.modified && kind === 'modified') || (f.deleted && kind === 'deleted');
      if (!matchKind) return false;
    }
    return true;
  });

  if (!filteredFiles.length && !conflicts.length) {
    list.innerHTML = '<div class="git-empty">No files match current filter.</div>';
    return;
  }

  filteredFiles.forEach((item) => {
    const row = document.createElement('div');
    row.className =
      'git-item changes-file-row' +
      (selectedPath === item.path ? ' active' : '') +
      (selectedPathsSet.has(item.path) ? ' selected' : '');
    row.dataset.path = item.path;
    row.dataset.staged = item.staged ? '1' : '0';
    row.dataset.untracked = item.untracked ? '1' : '0';

    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.className = 'changes-file-checkbox';
    checkbox.checked = !gitState.excludedPaths.has(item.path);

    const nameWrap = document.createElement('span');
    nameWrap.className = 'changes-file-path';
    nameWrap.title = item.path;
    const slashIdx = item.path.lastIndexOf('/');
    if (slashIdx >= 0) {
      const dirSpan = document.createElement('span');
      dirSpan.className = 'changes-file-dir';
      dirSpan.textContent = item.path.slice(0, slashIdx + 1);
      const baseSpan = document.createElement('strong');
      baseSpan.className = 'changes-file-name';
      baseSpan.textContent = item.path.slice(slashIdx + 1);
      nameWrap.appendChild(dirSpan);
      nameWrap.appendChild(baseSpan);
    } else {
      const baseSpan = document.createElement('strong');
      baseSpan.className = 'changes-file-name';
      baseSpan.textContent = item.path;
      nameWrap.appendChild(baseSpan);
    }

    const actions = document.createElement('div');
    actions.className = 'changes-file-actions';

    const discardBtn = document.createElement('button');
    discardBtn.type = 'button';
    discardBtn.className = 'git-btn git-btn-danger git-btn-sm changes-discard-btn';
    discardBtn.textContent = '↩';
    discardBtn.title = 'Discard changes';
    actions.appendChild(discardBtn);

    const kind = item.kind;
    const statusIcon = document.createElement('span');
    statusIcon.className = 'changes-status-icon changes-status-' + kind;
    statusIcon.textContent = kind === 'added' ? '+' : kind === 'deleted' ? '−' : '•';
    statusIcon.title = kind === 'added' ? 'New file' : kind === 'deleted' ? 'Deleted file' : 'Modified file';
    actions.appendChild(statusIcon);

    row.appendChild(checkbox);
    row.appendChild(nameWrap);
    row.appendChild(actions);
    frag.appendChild(row);
  });

  list.appendChild(frag);
}
