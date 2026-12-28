import { invoke, parseRustError, showToast } from './utils.js';
import { gitState } from './state.js';
import { el } from './dom.js';
import { refreshGitStatus } from './stashes-sync.js';
import { countConflictMarkerLines, renderConflictHunks, resetConflictHunks } from './conflicts/hunks.js';
import { renderConflictFilesListView, syncConflictEditorPicker, syncConflictFilesListActive } from './conflicts/list.js';

// ---- Conflict Resolution Modal ----
function getConflictOpLabels(op) {
  if (op === 'rebase') return { title: '⚠️ Resolve conflicts before rebasing', abort: 'Abort Rebase', cont: 'Continue Rebase' };
  if (op === 'revert') return { title: '⚠️ Resolve conflicts before reverting', abort: 'Abort Revert', cont: 'Continue Revert' };
  if (op === 'merge') return { title: '⚠️ Resolve conflicts before merging', abort: 'Close', cont: 'All Conflicts Resolved' };
  return { title: '⚠️ Resolve conflicts before cherry-picking', abort: 'Abort Cherry-pick', cont: 'Continue Cherry-pick' };
}

function renderConflictFilesList() {
  renderConflictFilesListView({
    onOpenInlineResolver: openInlineConflictResolver,
    onResolveStrategy: resolveConflictStrategy,
  });
}

async function openConflictModal(preferredOp = null, focusFilePath = null) {
  gitState.conflictModal.open = true;
  gitState.conflictModal.trackedFiles = [];
  gitState.conflictModal.activeConflicts = {};
  gitState.conflictModal.editingFile = null;
  gitState.conflictModal.editingContent = '';
  resetConflictHunks();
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
  resetConflictHunks();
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
