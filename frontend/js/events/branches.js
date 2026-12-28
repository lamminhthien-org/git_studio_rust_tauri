import { escapeHtml, invoke, openUrlInBrowser, parseRustError, showToast } from '../utils.js';
import { gitState } from '../state.js';
import { el } from '../dom.js';
import { withLoading } from '../repository.js';
import { buildGitHubBranchUrl, copyWithToast, isBranchPublished, openSimpleContextMenu, refreshGitBranches } from '../branches-commits.js';
import { refreshAllGit, runMergeAction, runRebaseAction } from '../stashes-sync.js';

async function runWithToast(fn, errorPrefix) {
  try {
    return await fn();
  } catch (err) {
    showToast(`${errorPrefix}: ${parseRustError(err).message}`);
  }
}

el.branchSelect.oncontextmenu = (e) => {
  e.preventDefault();
  e.stopPropagation();
  const name = el.branchSelect.value;
  const data = gitState.branches || {};
  const isLocal = (data.local || []).some((b) => b.name === name);
  const isPublished = isBranchPublished(name);
  const githubUrl = isPublished ? buildGitHubBranchUrl(name) : null;
  const menuItems = [
    {
      label: 'Rename...',
      disabled: !isLocal,
      title: isLocal ? 'Rename this branch' : 'Only local branches can be renamed',
      onClick: () => { if (el.renameBranchBtn) el.renameBranchBtn.click(); },
    },
    { label: 'Copy Branch Name', onClick: () => copyWithToast(name, 'Copied branch name') },
  ];
  if (isPublished) {
    menuItems.push({
      label: 'View Branch on GitHub',
      disabled: !githubUrl,
      title: githubUrl ? 'Open ' + githubUrl + ' in browser' : 'No GitHub remote configured for this repository',
      onClick: () => {
        if (githubUrl) openUrlInBrowser(githubUrl);
      },
    });
  }
  menuItems.push(
    { sep: true },
    {
      label: 'Delete...',
      danger: true,
      disabled: !isLocal || data.local.length <= 1,
      title: isLocal ? 'Delete this branch locally (remote is untouched)' : 'Only local branches can be deleted',
      onClick: () => openDeleteBranchModal(name),
    },
  );
  openSimpleContextMenu(e.clientX, e.clientY, name, menuItems);
};

let branchSwitchInFlight = false;
el.branchSelect.onchange = async () => {
  if (branchSwitchInFlight) return;
  const targetBranch = el.branchSelect.value;
  branchSwitchInFlight = true;
  el.branchSelect.disabled = true;
  try {
    await invoke('git_switch_branch', { repoPath: gitState.repoRoot, name: targetBranch });
    await refreshAllGit();
    showToast('Switched to ' + targetBranch);
  } catch (err) {
    showToast('Switch failed: ' + parseRustError(err).message);
    await refreshGitBranches();
  } finally {
    el.branchSelect.disabled = false;
    branchSwitchInFlight = false;
  }
};

el.newBranchBtn.onclick = () => {
  el.rebasePanel.classList.remove('visible');
  el.branchPanel.classList.toggle('visible');
  el.newBranchInput.focus();
};
el.branchPanelCancelBtn.onclick = () => el.branchPanel.classList.remove('visible');

function getFallbackBranchName(excludeBranch) {
  const branches = gitState.branches;
  if (!branches) return '';
  const localNames = (branches.local || []).map((b) => b.name).filter((n) => n && n !== excludeBranch);
  if (branches.defaultBranch && branches.defaultBranch !== excludeBranch && localNames.includes(branches.defaultBranch)) {
    return branches.defaultBranch;
  }
  for (const candidate of ['main', 'master', 'develop', 'trunk']) {
    if (candidate !== excludeBranch && localNames.includes(candidate)) return candidate;
  }
  return localNames[0] || '';
}

export function closeRenameBranchModal() {
  el.renameBranchModal.classList.remove('open');
  el.renameBranchConfirmBtn.disabled = false;
  el.renameBranchConfirmBtn.textContent = 'Rename Branch';
}

let renameBranchTarget = '';

function openRenameBranchModal() {
  const currentBranch = (gitState.branches && gitState.branches.current) || '';
  renameBranchTarget = currentBranch;
  if (!currentBranch) {
    showToast('No active branch selected to rename');
    return;
  }

  el.branchPanel.classList.remove('visible');
  el.rebasePanel.classList.remove('visible');
  el.renameBranchMessage.innerHTML =
    'Rename local branch <strong>' + escapeHtml(currentBranch) + '</strong> to:';
  el.renameBranchInput.value = currentBranch;
  el.renameBranchError.style.display = 'none';
  el.renameBranchError.textContent = '';
  el.renameBranchConfirmBtn.disabled = false;
  el.renameBranchConfirmBtn.textContent = 'Rename Branch';
  el.renameBranchModal.classList.add('open');
  setTimeout(() => {
    el.renameBranchInput.focus();
    el.renameBranchInput.select();
  }, 0);
}

el.renameBranchBtn.onclick = () => openRenameBranchModal();
el.renameBranchCloseBtn.onclick = closeRenameBranchModal;
el.renameBranchCancelBtn.onclick = closeRenameBranchModal;
el.renameBranchModal.onclick = (e) => {
  if (e.target === el.renameBranchModal) closeRenameBranchModal();
};
el.renameBranchInput.onkeydown = (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    el.renameBranchConfirmBtn.click();
  }
};
el.renameBranchConfirmBtn.onclick = () => withLoading(el.renameBranchConfirmBtn, async () => {
  const oldName = renameBranchTarget;
  const newName = el.renameBranchInput.value.trim();
  if (!oldName) return;
  if (!newName) {
    el.renameBranchError.textContent = 'Please enter a new branch name.';
    el.renameBranchError.style.display = 'block';
    return;
  }
  if (newName === oldName) {
    closeRenameBranchModal();
    return;
  }
  el.renameBranchConfirmBtn.disabled = true;
  el.renameBranchConfirmBtn.textContent = 'Renaming…';
  el.renameBranchError.style.display = 'none';
  try {
    const renamed = await invoke('git_rename_branch', {
      repoPath: gitState.repoRoot,
      oldName,
      newName,
    });
    closeRenameBranchModal();
    await refreshAllGit();
    showToast('Renamed branch "' + oldName + '" to "' + renamed + '"');
  } catch (err) {
    el.renameBranchConfirmBtn.disabled = false;
    el.renameBranchConfirmBtn.textContent = 'Rename Branch';
    el.renameBranchError.textContent = parseRustError(err).message;
    el.renameBranchError.style.display = 'block';
  }
});

export function closeDeleteBranchModal() {
  el.deleteBranchModal.classList.remove('open');
  el.deleteBranchConfirmBtn.disabled = false;
  el.deleteBranchConfirmBtn.textContent = 'Delete Branch';
}

let deleteBranchTarget = '';

function openDeleteBranchModal(targetName) {
  const activeBranch = (gitState.branches && gitState.branches.current) || '';
  const currentBranch = typeof targetName === 'string' && targetName ? targetName : activeBranch;
  deleteBranchTarget = currentBranch;
  if (!currentBranch) {
    showToast('No active branch selected to delete');
    return;
  }
  const fallbackBranch = getFallbackBranchName(currentBranch);
  const isActive = currentBranch === activeBranch;
  if (isActive && !fallbackBranch) {
    showToast('Cannot delete the only local branch in this repository');
    return;
  }

  el.branchPanel.classList.remove('visible');
  el.rebasePanel.classList.remove('visible');
  el.deleteBranchMessage.innerHTML =
    '<span>⚠️</span><span>Are you sure you want to delete branch <strong>' +
    escapeHtml(currentBranch) +
    '</strong> from your local repository? The remote branch is not affected. This action cannot be undone.</span>';
  el.deleteBranchTargetNote.innerHTML = isActive
    ? 'After deleting, the repository will switch to <strong>' + escapeHtml(fallbackBranch) + '</strong>.'
    : '';
  el.deleteBranchForceCheck.checked = false;
  el.deleteBranchError.style.display = 'none';
  el.deleteBranchError.textContent = '';
  el.deleteBranchConfirmBtn.disabled = false;
  el.deleteBranchConfirmBtn.textContent = 'Delete Branch';
  el.deleteBranchModal.classList.add('open');
}

el.deleteBranchBtn.onclick = () => openDeleteBranchModal();
el.deleteBranchCloseBtn.onclick = closeDeleteBranchModal;
el.deleteBranchCancelBtn.onclick = closeDeleteBranchModal;
el.deleteBranchModal.onclick = (e) => {
  if (e.target === el.deleteBranchModal) closeDeleteBranchModal();
};
el.deleteBranchConfirmBtn.onclick = () => withLoading(el.deleteBranchConfirmBtn, async () => {
  const currentBranch = deleteBranchTarget;
  if (!currentBranch) return;
  const force = el.deleteBranchForceCheck.checked;
  const wasActive = currentBranch === ((gitState.branches && gitState.branches.current) || '');
  el.deleteBranchConfirmBtn.disabled = true;
  el.deleteBranchConfirmBtn.textContent = 'Deleting…';
  el.deleteBranchError.style.display = 'none';
  try {
    const res = await invoke('git_delete_branch', {
      repoPath: gitState.repoRoot,
      name: currentBranch,
      force,
    });
    closeDeleteBranchModal();
    await refreshAllGit();
    showToast('Deleted local branch "' + res.deletedBranch + '"' + (deleteBranchTarget === res.currentBranch || !wasActive ? '' : ' and switched to "' + res.currentBranch + '"'));
  } catch (err) {
    el.deleteBranchConfirmBtn.disabled = false;
    el.deleteBranchConfirmBtn.textContent = 'Delete Branch';
    el.deleteBranchError.textContent = parseRustError(err).message;
    el.deleteBranchError.style.display = 'block';
  }
});
el.createBranchConfirmBtn.onclick = () => withLoading(el.createBranchConfirmBtn, () => runWithToast(async () => {
  const name = el.newBranchInput.value.trim();
  await invoke('git_create_branch', {
    repoPath: gitState.repoRoot,
    name,
    startPoint: el.newBranchBase.value,
    checkout: true,
  });
  el.newBranchInput.value = '';
  el.branchPanel.classList.remove('visible');
  await refreshAllGit();
  showToast('Created & checked out ' + name);
}, 'Branch error'));

el.rebaseOpenBtn.onclick = () => {
  el.branchPanel.classList.remove('visible');
  el.rebasePanel.classList.toggle('visible');
};
el.rebaseCancelBtn.onclick = () => el.rebasePanel.classList.remove('visible');
el.mergeCancelBtn.onclick = () => el.mergePanel.classList.remove('visible');
el.mergeConfirmBtn.onclick = () => withLoading(el.mergeConfirmBtn, () => runMergeAction('start', el.mergeSourceSelect.value));
el.rebaseConfirmBtn.onclick = () => withLoading(el.rebaseConfirmBtn, () => runRebaseAction('start', el.rebaseTargetSelect.value));
