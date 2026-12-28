import { debounce, invoke, parseRustError, showToast } from '../utils.js';
import { gitState } from '../state.js';
import { el } from '../dom.js';
import { withLoading } from '../repository.js';
import {
  closeCommitContextMenu,
  getSelectedCommitsChronological,
  renderCommitRows,
} from '../branches-commits.js';
import { closeHistoryActionModal, refreshGitCommits } from '../history-actions.js';
import {
  closeCherryPickModal,
  confirmCherryPickModal,
  openCherryPickModal,
  renderCherryPickBranchList,
} from '../cherry-pick.js';
import {
  closeCreateStashModal,
  closeRenameStashModal,
  getRenameStashTarget,
  openCreateStashModal,
  refreshAllGit,
  selectStash,
} from '../stashes-sync.js';

el.historyBranchSelect.onchange = () => {
  gitState.selectedCommitSha = null;
  gitState.selectedCommitShas = [];
  gitState.commitSelectionAnchor = -1;
  refreshGitCommits().catch((e) => showToast(parseRustError(e).message));
};
el.toggleSquashBtn.onclick = () => {
  const opening = el.squashBox.style.display !== 'flex';
  el.squashBox.style.display = opening ? 'flex' : 'none';
  if (opening && gitState.selectedCommitShas.length >= 2) {
    el.squashCount.value = String(Math.min(gitState.selectedCommitShas.length, 50));
  }
};
el.squashConfirmBtn.onclick = () => withLoading(el.squashConfirmBtn, async () => {
  try {
    const count = Number(el.squashCount.value);
    const message = el.squashMessage.value.trim();
    const result = await invoke('git_squash', {
      repoPath: gitState.repoRoot,
      count,
      message,
      skipHusky: el.skipHuskyCheck.checked,
    });
    el.squashMessage.value = '';
    el.squashBox.style.display = 'none';
    await refreshAllGit();
    const retainedAt = typeof result === 'string' && result.includes('Inspect or remove it at: ')
      ? result.split('Inspect or remove it at: ').pop()
      : null;
    showToast(retainedAt
      ? 'Squash succeeded; recovery workspace retained at: ' + retainedAt
      : 'Squashed last ' + count + ' commits');
  } catch (err) {
    try {
      await refreshAllGit();
    } catch (refreshErr) {
      showToast('Could not refresh repository state after squash failure: ' + parseRustError(refreshErr).message);
    }
    showToast('Squash failed: ' + parseRustError(err).message);
  }
});

el.stashAll.onchange = () => {
  if (el.stashAll.checked) {
    el.stashUntracked.checked = true;
    el.stashUntracked.disabled = true;
  } else {
    el.stashUntracked.disabled = false;
  }
};
el.stashPushBtn.onclick = () =>
  openCreateStashModal({
    message: el.stashMessage.value,
    includeUntracked: el.stashUntracked.checked,
    includeAll: el.stashAll.checked,
  });
el.changesStashAllBtn.onclick = () =>
  openCreateStashModal({
    message: '',
    includeUntracked: true,
    includeAll: false,
  });

// Create Stash modal events
el.createStashAll.onchange = () => {
  if (el.createStashAll.checked) {
    el.createStashUntracked.checked = true;
    el.createStashUntracked.disabled = true;
  } else {
    el.createStashUntracked.disabled = false;
  }
};
el.createStashCloseBtn.onclick = closeCreateStashModal;
el.createStashCancelBtn.onclick = closeCreateStashModal;
el.createStashModal.onclick = (e) => {
  if (e.target === el.createStashModal) closeCreateStashModal();
};
el.createStashMessage.onkeydown = (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    el.createStashConfirmBtn.click();
  }
};
el.createStashConfirmBtn.onclick = () => withLoading(el.createStashConfirmBtn, async () => {
  const message = el.createStashMessage.value.trim();
  const includeUntracked = el.createStashUntracked.checked;
  const includeAll = el.createStashAll.checked;
  el.createStashConfirmBtn.disabled = true;
  el.createStashConfirmBtn.textContent = 'Creating…';
  el.createStashError.style.display = 'none';
  try {
    await invoke('git_stash_action', {
      repoPath: gitState.repoRoot,
      action: 'push',
      stashRef: 'stash@{0}',
      message,
      includeUntracked,
      includeAll,
    });
    el.stashMessage.value = '';
    closeCreateStashModal();
    await refreshAllGit();
    showToast(message ? ('Stashed: ' + message) : 'Changes stashed');
  } catch (err) {
    el.createStashConfirmBtn.disabled = false;
    el.createStashConfirmBtn.textContent = 'Create Stash';
    el.createStashError.textContent = parseRustError(err).message;
    el.createStashError.style.display = 'block';
  }
});

// Rename Stash modal events
el.renameStashCloseBtn.onclick = closeRenameStashModal;
el.renameStashCancelBtn.onclick = closeRenameStashModal;
el.renameStashModal.onclick = (e) => {
  if (e.target === el.renameStashModal) closeRenameStashModal();
};
el.renameStashInput.onkeydown = (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    el.renameStashConfirmBtn.click();
  }
};
el.renameStashConfirmBtn.onclick = () => withLoading(el.renameStashConfirmBtn, async () => {
  const stashRef = getRenameStashTarget();
  const newName = el.renameStashInput.value.trim();
  if (!newName) {
    el.renameStashError.textContent = 'Please enter a stash name.';
    el.renameStashError.style.display = 'block';
    el.renameStashInput.focus();
    return;
  }
  el.renameStashConfirmBtn.disabled = true;
  el.renameStashConfirmBtn.textContent = 'Saving…';
  el.renameStashError.style.display = 'none';
  const wasSelected = gitState.selectedStashRef === stashRef;
  try {
    await invoke('git_stash_action', {
      repoPath: gitState.repoRoot,
      action: 'rename',
      stashRef,
      message: newName,
      includeUntracked: false,
      includeAll: false,
    });
    closeRenameStashModal();
    await refreshAllGit();
    if (wasSelected) selectStash('stash@{0}');
    showToast('Stash renamed to "' + newName + '"');
  } catch (err) {
    el.renameStashConfirmBtn.disabled = false;
    el.renameStashConfirmBtn.textContent = 'Save Name';
    el.renameStashError.textContent = parseRustError(err).message;
    el.renameStashError.style.display = 'block';
  }
});

el.selectionCherryPickBtn.onclick = () => {
  const selected = getSelectedCommitsChronological();
  if (selected.length) openCherryPickModal(selected);
};
el.selectionClearBtn.onclick = () => {
  gitState.selectedCommitShas = [];
  gitState.commitSelectionAnchor = -1;
  renderCommitRows();
};

// Cherry-pick modal events
el.cpModalCloseBtn.onclick = closeCherryPickModal;
el.cpCancelBtn.onclick = closeCherryPickModal;
el.cpModal.onclick = (e) => { if (e.target === el.cpModal) closeCherryPickModal(); };
el.cpBranchFilter.oninput = debounce(() => {
  gitState.cpModal.filter = el.cpBranchFilter.value;
  renderCherryPickBranchList();
}, 100);
el.cpBranchFilter.onkeydown = (e) => {
  if (e.key === 'Enter' && gitState.cpModal.targetBranch) {
    e.preventDefault();
    confirmCherryPickModal();
  }
};
el.cpConfirmBtn.onclick = () => withLoading(el.cpConfirmBtn, () => confirmCherryPickModal());

// History Action modal & context menu dismissal events
el.histActionCloseBtn.onclick = closeHistoryActionModal;
el.histActionCancelBtn.onclick = closeHistoryActionModal;
el.histActionModal.onclick = (e) => { if (e.target === el.histActionModal) closeHistoryActionModal(); };
el.histActionConfirmBtn.onclick = () => withLoading(el.histActionConfirmBtn, async () => {
  if (!gitState.historyActionModal.onConfirm) return;
  el.histActionConfirmBtn.disabled = true;
  try {
    await gitState.historyActionModal.onConfirm();
  } catch (err) {
    showToast('Action failed: ' + parseRustError(err).message);
  } finally {
    if (gitState.historyActionModal.open) {
      el.histActionConfirmBtn.disabled = false;
    }
  }
});
el.histActionFields.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && e.target && e.target.tagName === 'INPUT' && e.target.type !== 'checkbox') {
    e.preventDefault();
    el.histActionConfirmBtn.click();
  }
});

document.addEventListener('click', (e) => {
  if (el.commitContextMenu.classList.contains('open') && !el.commitContextMenu.contains(e.target)) {
    closeCommitContextMenu();
  }
});
document.addEventListener('contextmenu', (e) => {
  const target = e.target;
  if (
    target instanceof HTMLElement &&
    (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)
  ) {
    return;
  }
  e.preventDefault();
});
window.addEventListener('blur', closeCommitContextMenu);
window.addEventListener('resize', closeCommitContextMenu);
el.commitsList.addEventListener('scroll', closeCommitContextMenu);
