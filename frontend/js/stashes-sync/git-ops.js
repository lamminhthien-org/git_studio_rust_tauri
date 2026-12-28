import { invoke, parseRustError, showToast } from '../utils.js';
import { gitState } from '../state.js';
import { el } from '../dom.js';
import { closeConflictModal, openConflictModal, refreshConflictModal } from '../conflicts.js';
import { refreshAllGit } from '../refresh-bus.js';

export async function runCherryPickAction({ shas = [], targetBranch = '', action = 'pick' }, refreshGitStatus) {
  try {
    const res = await invoke('git_cherry_pick', {
      repoPath: gitState.repoRoot,
      shas,
      targetBranch,
      action,
    });
    if (gitState.conflictModal.open) closeConflictModal();
    gitState.selectedCommitShas = [];
    gitState.commitSelectionAnchor = -1;
    await refreshAllGit();
    if (action === 'abort') showToast('Cherry-pick aborted');
    else if (res && res.targetBranch) showToast('Copied ' + (res.count || 1) + ' commit(s) to ' + res.targetBranch);
    else showToast('Cherry-pick completed');
  } catch (err) {
    const parsed = parseRustError(err);
    await refreshGitStatus();
    if (parsed.hasConflicts) {
      showToast('Cherry-pick hit conflicts — resolve them in the popup');
      if (gitState.conflictModal.open) await refreshConflictModal('cherry-pick');
      else await openConflictModal('cherry-pick');
    } else {
      showToast('Cherry-pick issue: ' + parsed.message);
    }
  }
}

export async function runMergeAction(action, sourceBranch = '', refreshGitStatus) {
  try {
    await invoke('git_merge', { repoPath: gitState.repoRoot, sourceBranch, action });
    if (el.mergePanel) el.mergePanel.classList.remove('visible');
    if (gitState.conflictModal.open) closeConflictModal();
    await refreshAllGit();
    showToast(action === 'abort' ? 'Merge aborted' : 'Merged ' + sourceBranch);
  } catch (err) {
    const parsed = parseRustError(err);
    await refreshGitStatus();
    if (parsed.hasConflicts) {
      showToast('Merge hit conflicts — resolve them in the popup');
      if (gitState.conflictModal.open) await refreshConflictModal('merge');
      else await openConflictModal('merge');
    } else {
      showToast('Merge issue: ' + parsed.message);
    }
  }
}

export async function runRebaseAction(action, targetBranch = '', refreshGitStatus) {
  try {
    await invoke('git_rebase', { repoPath: gitState.repoRoot, targetBranch, action });
    el.rebasePanel.classList.remove('visible');
    if (gitState.conflictModal.open) closeConflictModal();
    await refreshAllGit();
    showToast('Rebase ' + action + ' completed');
  } catch (err) {
    const parsed = parseRustError(err);
    await refreshGitStatus();
    if (parsed.hasConflicts) {
      showToast('Rebase hit conflicts — resolve them in the popup');
      if (gitState.conflictModal.open) await refreshConflictModal('rebase');
      else await openConflictModal('rebase');
    } else {
      showToast('Rebase issue: ' + parsed.message);
    }
  }
}
