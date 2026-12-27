import { confirmDialog, debounce, escapeHtml, invoke, openFolderDialog, openUrlInBrowser, parseRustError, showToast } from './utils.js';
import { appState, getActiveRepo, gitState } from './state.js';
import { el } from './dom.js';
import { closeThemeModal, openThemeModal, resetZoom, zoomIn, zoomOut } from './theme.js';
import { applyAppState, applyRepoRailCollapsed, handleAddLocalRepo, renderRail, REPO_RAIL_COLLAPSED_KEY, syncActiveRepoView, toggleRepoRail } from './rail.js';
import {
  closeRepoSettingsModal,
  closeRepositoryModal,
  openRepoSettingsModal,
  openRepositoryModal,
  repositoryUI,
  saveRepoSettings,
  switchRepoSettingsTab,
  withLoading,
} from './repository.js';
import { closeAccountsModal, loadSshKeySuggestions, openAccountsModal, renderAccountsList, resetSshLoginForm, setAccountLoginMode } from './accounts.js';
import { closeCloneModal, loadCloneGithubRepos, openCloneModal, renderCloneGithubRepoList, setCloneMode } from './clone.js';
import { buildGitHubBranchUrl, closeCommitContextMenu, copyWithToast, getSelectedCommitsChronological, isBranchPublished, openFilePathContextMenu, openSimpleContextMenu, refreshGitBranches, renderCommitRows } from './branches-commits.js';
import { closeHistoryActionModal, refreshGitCommits, runRevertAction } from './history-actions.js';
import { closeCherryPickModal, confirmCherryPickModal, openCherryPickModal, renderCherryPickBranchList } from './cherry-pick.js';
import { getIncludedFiles, getUnifiedChangedFiles, renderChangesList, selectAllChangedFiles } from './changes.js';
import { closeConflictModal, countConflictMarkerLines, refreshConflictModal, renderConflictFilesList, renderConflictHunks, resolveConflictStrategy } from './conflicts.js';
import {
  closeCreateStashModal,
  closeRenameStashModal,
  getRenameStashTarget,
  openCreateStashModal,
  refreshAllGit,
  refreshGitStatus,
  runCherryPickAction,
  runMergeAction,
  runRebaseAction,
  runStashAction,
  selectStash,
  switchGitTab,
} from './stashes-sync.js';
import { refreshGitWorktrees } from './worktrees.js';
import { closePrFindBar, closePrModal, prUI } from './pull-requests.js';
import { closeSettingsModal, EDITOR_APP_MAP, loadSettings, saveSettings } from './settings-modal.js';
import { closeGhExploreModal } from './gh-explore.js';
import { closeSearchableSelectPopup } from './searchable-select.js';
import { activateRelativeTab, closeActiveTab, isPrTabActive, reopenClosedTab } from './tabs.js';

async function runWithToast(fn, errorPrefix) {
  try {
    return await fn();
  } catch (err) {
    showToast(`${errorPrefix}: ${parseRustError(err).message}`);
  }
}

// ---- Wire Events ----
el.addLocalRepoBtn.onclick = handleAddLocalRepo;
el.welcomeAddRepoBtn.onclick = handleAddLocalRepo;
el.openCloneModalBtn.onclick = openCloneModal;
el.welcomeCloneBtn.onclick = openCloneModal;
el.openAccountsBtn.onclick = openAccountsModal;
if (el.toggleRepoRailBtn) {
  el.toggleRepoRailBtn.onclick = toggleRepoRail;
  applyRepoRailCollapsed(localStorage.getItem(REPO_RAIL_COLLAPSED_KEY) === 'true');
}
el.welcomeAccountsBtn.onclick = openAccountsModal;
document.getElementById('openCreateRepoBtn').onclick = () => openRepositoryModal('create');
document.getElementById('welcomeCreateRepoBtn').onclick = () => openRepositoryModal('create');
document.getElementById('publishRepositoryBtn').onclick = () => openRepositoryModal('publish');

el.repoFilterInput.oninput = debounce(() => {
  appState.repoFilter = el.repoFilterInput.value;
  renderRail();
}, 100);

const repoAddDropdownBtn = document.getElementById('repoAddDropdownBtn');
const repoAddMenu = document.getElementById('repoAddMenu');
if (repoAddDropdownBtn && repoAddMenu) {
  const closeRepoAddMenu = () => {
    repoAddMenu.style.display = 'none';
    repoAddDropdownBtn.setAttribute('aria-expanded', 'false');
  };
  repoAddDropdownBtn.onclick = (e) => {
    e.stopPropagation();
    const isOpen = repoAddMenu.style.display !== 'none';
    if (isOpen) {
      closeRepoAddMenu();
    } else {
      repoAddMenu.style.display = 'block';
      repoAddDropdownBtn.setAttribute('aria-expanded', 'true');
    }
  };
  repoAddMenu.addEventListener('click', () => closeRepoAddMenu());
  document.addEventListener('click', (e) => {
    if (repoAddMenu.style.display !== 'none' && !repoAddMenu.contains(e.target) && e.target !== repoAddDropdownBtn) {
      closeRepoAddMenu();
    }
  });
}

// Header dropdown menus (Branch actions, Push options, Open in, GitHub)
const headerDropdownClosers = [];
function closeAllHeaderDropdowns(exceptMenu) {
  let closed = false;
  headerDropdownClosers.forEach(({ menu, close }) => {
    if (menu !== exceptMenu && menu.style.display !== 'none') {
      close();
      closed = true;
    }
  });
  return closed;
}
function wireHeaderDropdown(btnId, menuId) {
  const btn = document.getElementById(btnId);
  const menu = document.getElementById(menuId);
  if (!btn || !menu) return;
  const close = () => {
    menu.style.display = 'none';
    btn.setAttribute('aria-expanded', 'false');
  };
  headerDropdownClosers.push({ menu, close });
  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    const isOpen = menu.style.display !== 'none';
    closeAllHeaderDropdowns(menu);
    if (isOpen) {
      close();
    } else {
      menu.style.display = 'block';
      btn.setAttribute('aria-expanded', 'true');
    }
  });
  menu.addEventListener('click', () => close());
  document.addEventListener('click', (e) => {
    if (menu.style.display !== 'none' && !menu.contains(e.target) && !btn.contains(e.target)) {
      close();
    }
  });
}
wireHeaderDropdown('gitBranchMenuBtn', 'gitBranchMenu');
wireHeaderDropdown('gitPushMenuBtn', 'gitPushMenu');
wireHeaderDropdown('gitOpenInMenuBtn', 'gitOpenInMenu');
wireHeaderDropdown('gitOpenTerminalMenuBtn', 'gitOpenTerminalMenu');
wireHeaderDropdown('gitGithubMenuBtn', 'gitGithubMenu');

// Accounts modal events
el.accountsModalCloseBtn.onclick = closeAccountsModal;
el.accountsDoneBtn.onclick = closeAccountsModal;
el.accountsModal.onclick = (e) => { if (e.target === el.accountsModal) closeAccountsModal(); };

el.importGhCliBtn.onclick = () => withLoading(el.importGhCliBtn, async () => {
  el.importGhCliBtn.disabled = true;
  el.importGhCliBtn.textContent = 'Importing...';
  try {
    const imported = await invoke('github_import_gh_cli');
    const state = await invoke('get_app_state');
    applyAppState(state);
    renderAccountsList();
    if (getActiveRepo()) refreshGitStatus().catch(() => {});
    showToast('Imported ' + imported.length + ' account(s) from gh CLI');
  } catch (err) {
    showToast(parseRustError(err).message);
  } finally {
    el.importGhCliBtn.disabled = false;
    el.importGhCliBtn.textContent = '⚡ Import from gh CLI';
  }
});

el.patLoginBtn.onclick = () => withLoading(el.patLoginBtn, async () => {
  const host = el.patHostInput.value.trim() || 'github.com';
  const token = el.patTokenInput.value.trim();
  if (!token) { showToast('Please enter a Personal Access Token'); return; }
  el.patLoginBtn.disabled = true;
  el.patLoginBtn.textContent = 'Signing in...';
  try {
    const acct = await invoke('github_login_pat', { host, token });
    el.patTokenInput.value = '';
    const state = await invoke('get_app_state');
    applyAppState(state);
    renderAccountsList();
    if (getActiveRepo()) refreshGitStatus().catch(() => {});
    showToast('Signed in as @' + acct.login);
  } catch (err) {
    showToast(parseRustError(err).message);
  } finally {
    el.patLoginBtn.disabled = false;
    el.patLoginBtn.textContent = 'Sign In with Token';
  }
});

document.querySelectorAll('[data-acct-tab]').forEach((btn) => {
  btn.onclick = () => setAccountLoginMode(btn.getAttribute('data-acct-tab'));
});

if (el.sshGenerateKeyBtn) {
  el.sshGenerateKeyBtn.onclick = () => withLoading(el.sshGenerateKeyBtn, async () => {
    const name = el.sshKeyNameInput ? el.sshKeyNameInput.value.trim() : '';
    if (!name) {
      showToast('Please enter a name for the SSH key');
      return;
    }
    el.sshGenerateKeyBtn.disabled = true;
    el.sshGenerateKeyBtn.textContent = 'Generating...';
    try {
      const generated = await invoke('github_generate_ssh_key', { name, comment: null });
      if (el.sshKeyPathInput) el.sshKeyPathInput.value = generated.privateKeyPath;
      if (el.sshPublicKeyOutput) el.sshPublicKeyOutput.value = generated.publicKey;
      if (el.sshGeneratedKeyBox) el.sshGeneratedKeyBox.classList.remove('hidden');
      loadSshKeySuggestions().catch(() => {});
      showToast('SSH key generated. Add the public key to GitHub, then sign in.');
    } catch (err) {
      showToast(parseRustError(err).message);
    } finally {
      el.sshGenerateKeyBtn.disabled = false;
      el.sshGenerateKeyBtn.textContent = 'Generate SSH Key';
    }
  });
}

if (el.sshCopyPubKeyBtn) {
  el.sshCopyPubKeyBtn.onclick = async () => {
    const pubKey = el.sshPublicKeyOutput ? el.sshPublicKeyOutput.value.trim() : '';
    if (!pubKey) return;
    try {
      await navigator.clipboard.writeText(pubKey);
      showToast('Public key copied to clipboard');
    } catch {
      showToast('Failed to copy public key');
    }
  };
}

if (el.sshOpenGithubSettingsBtn) {
  el.sshOpenGithubSettingsBtn.onclick = () => {
    const rawHost = el.sshHostInput ? el.sshHostInput.value.trim() : '';
    const host = rawHost.replace(/^https?:\/\//i, '').replace(/\/+$/, '') || 'github.com';
    openUrlInBrowser('https://' + host + '/settings/ssh/new');
  };
}

if (el.sshLoginBtn) {
  el.sshLoginBtn.onclick = () => withLoading(el.sshLoginBtn, async () => {
    const host = el.sshHostInput.value.trim() || 'github.com';
    const keyPath = el.sshKeyPathInput.value.trim();
    if (!keyPath) { showToast('Please enter an SSH private key path'); return; }
    el.sshLoginBtn.disabled = true;
    el.sshLoginBtn.textContent = 'Signing in...';
    try {
      const acct = await invoke('github_login_ssh', { host, keyPath });
      resetSshLoginForm();
      const state = await invoke('get_app_state');
      applyAppState(state);
      renderAccountsList();
      if (getActiveRepo()) refreshGitStatus().catch(() => {});
      showToast('Signed in via SSH as @' + acct.login);
    } catch (err) {
      showToast(parseRustError(err).message);
    } finally {
      el.sshLoginBtn.disabled = false;
      el.sshLoginBtn.textContent = 'Sign In with SSH Key';
    }
  });
}

// Clone modal events
el.cloneModalCloseBtn.onclick = closeCloneModal;
el.cloneCancelBtn.onclick = closeCloneModal;
el.cloneModal.onclick = (e) => { if (e.target === el.cloneModal) closeCloneModal(); };
el.cloneManageAccountsBtn.onclick = () => { closeCloneModal(); openAccountsModal(); };

document.querySelectorAll('[data-clone-tab]').forEach((btn) => {
  btn.onclick = () => setCloneMode(btn.getAttribute('data-clone-tab'));
});

el.cloneAccountSelect.onchange = () => {
  if (gitState.cloneModal.mode === 'github') loadCloneGithubRepos();
};
el.cloneRefreshReposBtn.onclick = () => withLoading(el.cloneRefreshReposBtn, () => loadCloneGithubRepos());
el.cloneRepoSearch.oninput = debounce(renderCloneGithubRepoList, 100);

el.cloneUrlInput.oninput = () => {
  const val = el.cloneUrlInput.value.trim().replace(/\/+$/, '');
  const seg = val.split('/').pop() || '';
  const derived = seg.replace(/\.git$/i, '');
  if (derived) el.cloneFolderNameInput.value = derived;
};

el.cloneBrowseDirBtn.onclick = async () => {
  const dir = await openFolderDialog('Choose destination folder for clone');
  if (dir) el.cloneParentDirInput.value = dir;
};

el.cloneConfirmBtn.onclick = () => withLoading(el.cloneConfirmBtn, async () => {
  const url = el.cloneUrlInput.value.trim();
  const parentDir = el.cloneParentDirInput.value.trim();
  const folderName = el.cloneFolderNameInput.value.trim();
  const accountId = el.cloneAccountSelect.value || null;
  const configureIdentity = el.cloneConfigureIdentity.checked;

  if (!url) { showToast('Please select a repository or enter a Git URL'); return; }
  if (!parentDir) { showToast('Please choose a destination folder'); return; }

  el.cloneConfirmBtn.disabled = true;
  el.cloneStatusText.textContent = 'Cloning repository...';
  try {
    const saved = await invoke('clone_repository', {
      url,
      parentDir,
      folderName,
      accountId,
      configureIdentity,
    });
    const state = await invoke('get_app_state');
    applyAppState(state);
    closeCloneModal();
    if (!document.body.classList.contains('explore-standalone-window')) {
      await syncActiveRepoView();
    }
    showToast('Cloned ' + saved.name);
  } catch (err) {
    el.cloneStatusText.textContent = '';
    showToast('Clone failed: ' + parseRustError(err).message);
  } finally {
    el.cloneConfirmBtn.disabled = false;
  }
});

// Git Studio events
el.refreshBtn.onclick = () => withLoading(el.refreshBtn, () => refreshAllGit()).catch((e) => showToast(parseRustError(e).message));

const TERMINAL_APP_MAP = {
  Ghostty: { app: 'ghostty', label: 'Ghostty' },
  Terminal: { app: 'terminal', label: 'Terminal' },
  iTerm2: { app: 'iterm2', label: 'iTerm2' },
  Warp: { app: 'warp', label: 'Warp' },
  Alacritty: { app: 'alacritty', label: 'Alacritty' },
  Kitty: { app: 'kitty', label: 'Kitty' },
};

function syncExternalOpenButtons() {
  const settings = loadSettings();
  const editorInfo = EDITOR_APP_MAP[settings.externalEditor] || EDITOR_APP_MAP['Visual Studio Code'];
  const terminalInfo = TERMINAL_APP_MAP[settings.shell] || TERMINAL_APP_MAP.Ghostty;

  if (el.openEditorLabel) el.openEditorLabel.textContent = editorInfo.label;
  if (el.openEditorBtn) el.openEditorBtn.title = `Open repository in ${editorInfo.label}`;
  if (el.openTerminalLabel) el.openTerminalLabel.textContent = terminalInfo.label;
  if (el.openTerminalDefaultBtn) el.openTerminalDefaultBtn.title = `Open repository in ${terminalInfo.label}`;

  document.querySelectorAll('#gitOpenInMenu [data-open-editor]').forEach((btn) => {
    const isDefault = btn.dataset.editorName === settings.externalEditor;
    btn.classList.toggle('is-active', isDefault);
  });
  document.querySelectorAll('#gitOpenTerminalMenu [data-open-terminal]').forEach((btn) => {
    const isDefault = btn.dataset.terminalName === settings.shell;
    btn.classList.toggle('is-active', isDefault);
  });
}

syncExternalOpenButtons();
window.addEventListener('git-studio-settings-changed', syncExternalOpenButtons);

el.openEditorBtn.onclick = () => {
  const settings = loadSettings();
  const editorInfo = EDITOR_APP_MAP[settings.externalEditor] || EDITOR_APP_MAP['Visual Studio Code'];
  invoke('open_external', { app: editorInfo.app, repoPath: gitState.repoRoot }).catch((e) => showToast(parseRustError(e).message));
};

document.getElementById('gitOpenInMenu')?.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-open-editor]');
  if (!btn) return;
  const settings = loadSettings();
  saveSettings({ ...settings, externalEditor: btn.dataset.editorName });
  syncExternalOpenButtons();
  invoke('open_external', { app: btn.dataset.openEditor, repoPath: gitState.repoRoot }).catch((err) => showToast(parseRustError(err).message));
});

el.openTerminalDefaultBtn.onclick = () => {
  const settings = loadSettings();
  const terminalInfo = TERMINAL_APP_MAP[settings.shell] || TERMINAL_APP_MAP.Ghostty;
  invoke('open_external', { app: terminalInfo.app, repoPath: gitState.repoRoot }).catch((e) => showToast(parseRustError(e).message));
};

document.getElementById('gitOpenTerminalMenu')?.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-open-terminal]');
  if (!btn) return;
  const settings = loadSettings();
  saveSettings({ ...settings, shell: btn.dataset.terminalName });
  syncExternalOpenButtons();
  invoke('open_external', { app: btn.dataset.openTerminal, repoPath: gitState.repoRoot }).catch((err) => showToast(parseRustError(err).message));
});
el.openFinderBtn.onclick = () => invoke('open_external', { app: 'finder', repoPath: gitState.repoRoot }).catch((e) => showToast(parseRustError(e).message));
el.openGithubBtn.onclick = () => invoke('open_external', { app: 'github', repoPath: gitState.repoRoot }).catch((e) => showToast(parseRustError(e).message));
el.openGithubActionsBtn.onclick = () => invoke('open_external', { app: 'github-actions', repoPath: gitState.repoRoot }).catch((e) => showToast(parseRustError(e).message));
el.openGithubDeploymentsBtn.onclick = () => invoke('open_external', { app: 'github-deployments', repoPath: gitState.repoRoot }).catch((e) => showToast(parseRustError(e).message));
el.openGithubIssuesBtn.onclick = () => invoke('open_external', { app: 'github-issues', repoPath: gitState.repoRoot }).catch((e) => showToast(parseRustError(e).message));
el.openGithubPullsBtn.onclick = () => invoke('open_external', { app: 'github-pulls', repoPath: gitState.repoRoot }).catch((e) => showToast(parseRustError(e).message));
el.openGithubReleasesBtn.onclick = () => invoke('open_external', { app: 'github-releases', repoPath: gitState.repoRoot }).catch((e) => showToast(parseRustError(e).message));
el.openGithubPackagesBtn.onclick = () => invoke('open_external', { app: 'github-packages', repoPath: gitState.repoRoot }).catch((e) => showToast(parseRustError(e).message));

if (el.repoSettingsBtn) el.repoSettingsBtn.onclick = () => openRepoSettingsModal();
if (el.repoSettingsCloseBtn) el.repoSettingsCloseBtn.onclick = () => closeRepoSettingsModal();
if (el.repoSettingsCancelBtn) el.repoSettingsCancelBtn.onclick = () => closeRepoSettingsModal();
if (el.repoSettingsSaveBtn) el.repoSettingsSaveBtn.onclick = () => saveRepoSettings().catch((e) => showToast(parseRustError(e).message, true));
if (el.repoSettingsModal) {
  el.repoSettingsModal.querySelectorAll('.repo-settings-tab').forEach((btn) => {
    btn.onclick = () => switchRepoSettingsTab(btn.dataset.tab);
  });
  el.repoSettingsModal.onclick = (e) => {
    if (e.target === el.repoSettingsModal) closeRepoSettingsModal();
  };
}

el.gitView.querySelectorAll('[data-git-tab]').forEach((btn) => {
  btn.onclick = () => switchGitTab(btn.getAttribute('data-git-tab'));
});
if (el.worktreesRefreshBtn) {
  el.worktreesRefreshBtn.onclick = () => refreshGitWorktrees();
}

el.changesDiffHead.oncontextmenu = (e) => {
  if (!gitState.selectedFile) return;
  e.preventDefault();
  e.stopPropagation();
  openFilePathContextMenu(e.clientX, e.clientY, gitState.selectedFile.path);
};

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

const repoContextHandler = (e) => {
  e.preventDefault();
  e.stopPropagation();
  openSimpleContextMenu(e.clientX, e.clientY, gitState.repoRoot, [
    { label: 'Copy Repository Path', onClick: () => copyWithToast(gitState.repoRoot, 'Copied repository path') },
  ]);
};
el.repoPath.oncontextmenu = repoContextHandler;
el.repoName.oncontextmenu = repoContextHandler;
el.repoPath.onclick = () => copyWithToast(gitState.repoRoot, 'Copied repository path');
el.repoPath.style.cursor = 'pointer';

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

function closeRenameBranchModal() {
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

function closeDeleteBranchModal() {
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

const commitGearBtn = document.getElementById('gitCommitGearBtn');
const commitGearMenu = document.getElementById('gitCommitGearMenu');
const coAuthorsToggleBtn = document.getElementById('gitCoAuthorsToggleBtn');
const coAuthorsRow = document.getElementById('gitCoAuthorsRow');
const coAuthorsInput = document.getElementById('gitCoAuthorsInput');
const coAuthorsPopover = document.getElementById('gitCoAuthorsPopover');

if (commitGearBtn && commitGearMenu) {
  commitGearBtn.onclick = (e) => {
    e.stopPropagation();
    const isOpen = commitGearMenu.style.display !== 'none';
    commitGearMenu.style.display = isOpen ? 'none' : 'block';
    commitGearBtn.setAttribute('aria-expanded', isOpen ? 'false' : 'true');
  };
  document.addEventListener('click', (e) => {
    if (commitGearMenu.style.display !== 'none' && !commitGearMenu.contains(e.target) && e.target !== commitGearBtn) {
      commitGearMenu.style.display = 'none';
      commitGearBtn.setAttribute('aria-expanded', 'false');
    }
  });
}

function getCoAuthorSuggestions(query) {
  const q = (query || '').replace(/^@/, '').trim().toLowerCase();
  const list = [];
  const seen = new Set();
  (gitState.commits || []).forEach((c) => {
    const email = (c.authorEmail || c.email || '').trim();
    const name = (c.author || c.authorName || '').trim();
    if (email && !seen.has(email.toLowerCase())) {
      seen.add(email.toLowerCase());
      list.push({ name: name || email, email });
    }
  });
  return list.filter((item) => !q || item.name.toLowerCase().includes(q) || item.email.toLowerCase().includes(q)).slice(0, 8);
}

function addCoAuthorToken(author) {
  const trailer = `${author.name} <${author.email}>`;
  const existing = coAuthorsInput.value.split(',').map((s) => s.trim()).filter(Boolean);
  if (!existing.includes(trailer)) {
    existing.push(trailer);
    coAuthorsInput.value = existing.join(', ');
  }
  coAuthorsPopover.style.display = 'none';
}

function renderCoAuthorsPopover() {
  if (!coAuthorsPopover || !coAuthorsInput) return;
  const lastPart = coAuthorsInput.value.split(',').pop() || '';
  const suggestions = getCoAuthorSuggestions(lastPart);
  if (!suggestions.length) {
    coAuthorsPopover.style.display = 'none';
    return;
  }
  coAuthorsPopover.innerHTML = '';
  suggestions.forEach((s) => {
    const item = document.createElement('button');
    item.type = 'button';
    item.className = 'ghd-dropdown-item';
    item.textContent = `${s.name} <${s.email}>`;
    item.onclick = () => addCoAuthorToken(s);
    coAuthorsPopover.appendChild(item);
  });
  coAuthorsPopover.style.display = 'block';
}

if (coAuthorsToggleBtn && coAuthorsRow) {
  coAuthorsToggleBtn.onclick = () => {
    const open = coAuthorsRow.style.display !== 'none';
    coAuthorsRow.style.display = open ? 'none' : 'block';
    if (!open && coAuthorsInput) {
      coAuthorsInput.focus();
      renderCoAuthorsPopover();
    }
  };
}

if (coAuthorsInput) {
  coAuthorsInput.oninput = debounce(renderCoAuthorsPopover, 100);
  coAuthorsInput.onfocus = renderCoAuthorsPopover;
  document.addEventListener('click', (e) => {
    if (coAuthorsPopover && coAuthorsPopover.style.display !== 'none' && !coAuthorsRow.contains(e.target)) {
      coAuthorsPopover.style.display = 'none';
    }
  });
}

el.commitBtn.onclick = () => withLoading(el.commitBtn, async () => {
  const message = el.commitSummary.value.trim();
  if (!message) { showToast('Please enter a commit summary'); return; }
  const includedFiles = getIncludedFiles(gitState.status);
  if (!includedFiles.length) { showToast('Please select at least one file to commit'); return; }
  const pushAfter = Boolean(document.getElementById('gitOptPushAfter')?.checked);
  const noVerify = Boolean(el.skipHuskyCheck.checked);
  const signoff = Boolean(document.getElementById('gitOptSignoff')?.checked);
  const allowEmpty = Boolean(document.getElementById('gitOptAllowEmpty')?.checked);
  const coAuthors = coAuthorsInput && coAuthorsInput.value.trim()
    ? coAuthorsInput.value.split(',').map((s) => s.trim()).filter(Boolean)
    : [];
  try {
    const staged = (gitState.status && gitState.status.staged) || [];
    const unstaged = (gitState.status && gitState.status.unstaged) || [];
    const toStage = unstaged.filter((f) => !gitState.excludedPaths.has(f.path)).map((f) => f.path);
    const toUnstage = staged.filter((f) => gitState.excludedPaths.has(f.path)).map((f) => f.path);
    if (toStage.length) {
      await invoke('git_stage', { repoPath: gitState.repoRoot, files: toStage, stage: true, all: false });
    }
    if (toUnstage.length) {
      await invoke('git_stage', { repoPath: gitState.repoRoot, files: toUnstage, stage: false, all: false });
    }
    await invoke('git_commit', {
      repoPath: gitState.repoRoot,
      message,
      description: el.commitDesc.value.trim(),
      skipHusky: noVerify,
      no_verify: noVerify,
      signoff,
      allow_empty: allowEmpty,
      co_authors: coAuthors,
      push_after: pushAfter,
      stageAll: false,
    });
    el.commitSummary.value = '';
    el.commitDesc.value = '';
    if (coAuthorsInput) coAuthorsInput.value = '';
    if (pushAfter) {
      await doPushOrPublish({ force: false });
    } else {
      await refreshAllGit();
    }
    showToast('Committed changes' + (noVerify ? ' (bypassed hooks)' : ''));
  } catch (err) {
    showToast('Commit failed: ' + parseRustError(err).message);
  }
});

// Changes filter & select-all events
if (el.changesFilterBtn && el.changesFilterPopover) {
  el.changesFilterBtn.onclick = (e) => {
    e.stopPropagation();
    const isHidden = el.changesFilterPopover.hidden;
    el.changesFilterPopover.hidden = !isHidden;
    el.changesFilterBtn.setAttribute('aria-expanded', String(isHidden));
  };
  if (el.changesFilterCloseBtn) {
    el.changesFilterCloseBtn.onclick = () => {
      el.changesFilterPopover.hidden = true;
      el.changesFilterBtn.setAttribute('aria-expanded', 'false');
    };
  }
  el.changesFilterPopover.querySelectorAll('input[data-filter-key]').forEach((cb) => {
    cb.onchange = () => {
      gitState.changesFilter[cb.dataset.filterKey] = cb.checked;
      const anyActive = Object.entries(gitState.changesFilter).some(([k, v]) => k !== 'text' && v);
      el.changesFilterBtn.classList.toggle('has-active-filters', anyActive);
      if (gitState.status) renderChangesList(gitState.status);
    };
  });
  document.addEventListener('click', (e) => {
    if (!el.changesFilterPopover.hidden && !el.changesFilterPopover.contains(e.target) && !el.changesFilterBtn.contains(e.target)) {
      el.changesFilterPopover.hidden = true;
      el.changesFilterBtn.setAttribute('aria-expanded', 'false');
    }
  });
}

if (el.changesFilterInput) {
  el.changesFilterInput.oninput = debounce(() => {
    gitState.changesFilter.text = el.changesFilterInput.value;
    if (gitState.status) renderChangesList(gitState.status);
  }, 120);
}

if (el.changesSelectAllCheckbox) {
  el.changesSelectAllCheckbox.onchange = () => {
    const files = getUnifiedChangedFiles(gitState.status);
    if (el.changesSelectAllCheckbox.checked) {
      gitState.excludedPaths.clear();
    } else {
      files.forEach((f) => gitState.excludedPaths.add(f.path));
    }
    if (gitState.status) renderChangesList(gitState.status);
  };
}

async function doPushOrPublish({ force = false } = {}) {
  const isForce = force === true;
  const active = getActiveRepo();
  const branchName = (gitState.status && gitState.status.branch) || 'current branch';
  const destination = (gitState.status && gitState.status.upstream) || ('origin/' + branchName);
  if (
    isForce &&
    !(await confirmDialog(
      'Force push "' +
        branchName +
        '" to "' +
        destination +
        '"?\n\nThis uses a lease-protected push and will be rejected if the remote branch changed since it was last fetched.',
      { title: 'Force Push' }
    ))
  ) {
    return;
  }
  try {
    const publish = !(gitState.status && gitState.status.upstream);
    const skipHusky = el.skipHuskyCheck.checked;
    const res = await invoke('git_push', {
      repoPath: gitState.repoRoot,
      publish,
      skipHusky,
      forceWithLease: isForce,
      accountId: active ? active.accountId : null,
    });
    await refreshAllGit();
    const actionLabel = isForce
      ? res.published
        ? 'Force published '
        : 'Force pushed '
      : res.published
        ? 'Published '
        : 'Pushed ';
    showToast(actionLabel + res.branch + (skipHusky ? ' (skipped Husky)' : ''));
  } catch (err) {
    showToast((isForce ? 'Force push failed: ' : 'Push failed: ') + parseRustError(err).message);
  }
}
const pushBtns = () => [el.pushHeaderBtn, el.publishBtn, el.forcePushHeaderBtn, el.forcePushBtn];
el.pushHeaderBtn.onclick = () => withLoading(pushBtns(), () => doPushOrPublish());
el.publishBtn.onclick = () => withLoading(pushBtns(), () => doPushOrPublish());
el.forcePushHeaderBtn.onclick = () => withLoading(pushBtns(), () => doPushOrPublish({ force: true }));
el.forcePushBtn.onclick = () => withLoading(pushBtns(), () => doPushOrPublish({ force: true }));

el.fetchBtn.onclick = () => withLoading(el.fetchBtn, () => runWithToast(async () => {
  const active = getActiveRepo();
  await invoke('git_fetch_or_pull', {
    repoPath: gitState.repoRoot,
    action: 'fetch',
    accountId: active ? active.accountId : null,
  });
  await refreshAllGit();
  showToast('Fetched remotes');
}, 'Fetch failed'));

el.pullBtn.onclick = () => withLoading(el.pullBtn, () => runWithToast(async () => {
  const active = getActiveRepo();
  await invoke('git_fetch_or_pull', {
    repoPath: gitState.repoRoot,
    action: 'pull',
    accountId: active ? active.accountId : null,
  });
  await refreshAllGit();
  showToast('Pulled latest changes');
}, 'Pull failed'));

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

// Conflict modal events
el.conflictModalCloseBtn.onclick = closeConflictModal;
el.conflictCloseFooterBtn.onclick = closeConflictModal;
el.conflictModal.onclick = (e) => { if (e.target === el.conflictModal) closeConflictModal(); };
el.conflictRecheckBtn.onclick = () => withLoading(el.conflictRecheckBtn, async () => {
  await refreshGitStatus();
  await refreshConflictModal();
});
el.resolverCloseBtn.onclick = () => {
  gitState.conflictModal.editingFile = null;
  gitState.conflictModal.editingContent = '';
  el.resolverTextarea.value = '';
  el.resolverHunks.innerHTML = '';
  el.inlineResolver.classList.remove('open');
  renderConflictFilesList();
};
const debouncedRenderConflictHunks = debounce(() => {
  gitState.conflictModal.editingContent = el.resolverTextarea.value;
  renderConflictHunks(el.resolverTextarea.value);
}, 200);
el.resolverTextarea.oninput = () => {
  gitState.conflictModal.editingContent = el.resolverTextarea.value;
  debouncedRenderConflictHunks();
};
el.resolverUseOursBtn.onclick = () => {
  if (gitState.conflictModal.editingFile) withLoading(el.resolverUseOursBtn, () => resolveConflictStrategy(gitState.conflictModal.editingFile, 'ours'));
};
el.resolverUseTheirsBtn.onclick = () => {
  if (gitState.conflictModal.editingFile) withLoading(el.resolverUseTheirsBtn, () => resolveConflictStrategy(gitState.conflictModal.editingFile, 'theirs'));
};
el.resolverSaveBtn.onclick = async () => {
  if (gitState.conflictModal.editingFile) {
    const content = el.resolverTextarea.value;
    const markerCount = countConflictMarkerLines(content);
    let strategy = 'content';
    if (markerCount > 0) {
      const confirmed = await confirmDialog(
        markerCount + ' conflict marker line(s) remain. Save and mark this file resolved anyway?',
        { title: 'Conflict Markers Remain' }
      );
      if (!confirmed) return;
      strategy = 'content-allow-markers';
    }
    withLoading(el.resolverSaveBtn, () => resolveConflictStrategy(gitState.conflictModal.editingFile, strategy, content));
  }
};
el.conflictAbortBtn.onclick = () => withLoading(el.conflictAbortBtn, async () => {
  const op = gitState.conflictModal.operation;
  if (op === 'rebase') await runRebaseAction('abort');
  else if (op === 'merge') await runMergeAction('abort');
  else if (op === 'cherry-pick') await runCherryPickAction({ action: 'abort' });
  else if (op === 'revert') await runRevertAction({ action: 'abort' });
  else closeConflictModal();
});
el.conflictContinueBtn.onclick = () => withLoading(el.conflictContinueBtn, async () => {
  const op = gitState.conflictModal.operation;
  if (op === 'rebase') await runRebaseAction('continue');
  else if (op === 'merge') await runMergeAction('continue');
  else if (op === 'cherry-pick') await runCherryPickAction({ action: 'continue' });
  else if (op === 'revert') await runRevertAction({ action: 'continue' });
  else closeConflictModal();
});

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

// Theme modal events
el.openThemeModalBtn.onclick = openThemeModal;
const openShortcutsHelpBtn = document.getElementById('openShortcutsHelpBtn');
if (openShortcutsHelpBtn) {
  openShortcutsHelpBtn.onclick = () => {
    if (typeof window.handleMenuAction === 'function') {
      window.handleMenuAction('show-keyboard-shortcuts');
    }
  };
}
el.themeModalCloseBtn.onclick = closeThemeModal;
el.themeDoneBtn.onclick = closeThemeModal;
el.themeModal.onclick = (e) => { if (e.target === el.themeModal) closeThemeModal(); };

const GIT_TABS_ORDER = ['changes', 'history', 'stashes', 'worktrees', 'search'];

function isEditableElement(target) {
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || Boolean(target.isContentEditable);
}

function isAnyModalOpen() {
  return Boolean(
    document.querySelector(
      '.modal-backdrop.open, .ghd-modal-backdrop.open, .settings-modal-backdrop.open, #keyboardShortcutsModal.open'
    )
  );
}

function closeTopmostPopup() {
  // 1. Floating dropdowns, searchable selects, context menus, and popovers
  if (closeSearchableSelectPopup()) return true;
  if (el.commitContextMenu && el.commitContextMenu.classList.contains('open')) {
    closeCommitContextMenu();
    return true;
  }
  const settingsAddAccountMenu = document.getElementById('settingsAddAccountMenu');
  if (settingsAddAccountMenu && settingsAddAccountMenu.classList.contains('open')) {
    settingsAddAccountMenu.classList.remove('open');
    return true;
  }
  if (closeAllHeaderDropdowns(null)) return true;
  if (repoAddMenu && repoAddMenu.style.display !== 'none') {
    repoAddMenu.style.display = 'none';
    if (repoAddDropdownBtn) repoAddDropdownBtn.setAttribute('aria-expanded', 'false');
    return true;
  }
  if (commitGearMenu && commitGearMenu.style.display !== 'none') {
    commitGearMenu.style.display = 'none';
    if (commitGearBtn) commitGearBtn.setAttribute('aria-expanded', 'false');
    return true;
  }
  if (coAuthorsPopover && coAuthorsPopover.style.display !== 'none') {
    coAuthorsPopover.style.display = 'none';
    return true;
  }
  if (el.changesFilterPopover && !el.changesFilterPopover.hidden) {
    el.changesFilterPopover.hidden = true;
    if (el.changesFilterBtn) el.changesFilterBtn.setAttribute('aria-expanded', 'false');
    return true;
  }
  if (closePrFindBar()) return true;

  // 2. Topmost modal dialogs
  const shortcutsModal = document.getElementById('keyboardShortcutsModal');
  if (shortcutsModal && shortcutsModal.classList.contains('open')) {
    shortcutsModal.classList.remove('open');
    return true;
  }
  const updaterModal = document.getElementById('appUpdaterModal');
  if (updaterModal && updaterModal.classList.contains('open')) {
    const updaterCloseBtn = updaterModal.querySelector('#updaterCloseBtn');
    if (!updaterCloseBtn || !updaterCloseBtn.disabled) {
      updaterModal.classList.remove('open');
    }
    return true;
  }
  const settingsModal = document.getElementById('settingsModal');
  if (settingsModal && settingsModal.classList.contains('open')) {
    closeSettingsModal();
    return true;
  }
  const isStandalonePr = document.body.classList.contains('pr-standalone-window');
  if (!isStandalonePr && prUI.modal && prUI.modal.classList.contains('open')) {
    closePrModal();
    return true;
  }
  const isStandaloneExplore = document.body.classList.contains('explore-standalone-window');
  const ghExploreModal = document.getElementById('ghExploreModal');
  if (!isStandaloneExplore && ghExploreModal && ghExploreModal.classList.contains('open')) {
    closeGhExploreModal();
    return true;
  }
  if (el.repoSettingsModal && el.repoSettingsModal.classList.contains('open')) {
    closeRepoSettingsModal();
    return true;
  }
  if (el.createStashModal && el.createStashModal.classList.contains('open')) {
    closeCreateStashModal();
    return true;
  }
  if (el.renameStashModal && el.renameStashModal.classList.contains('open')) {
    closeRenameStashModal();
    return true;
  }
  if (el.renameBranchModal && el.renameBranchModal.classList.contains('open')) {
    closeRenameBranchModal();
    return true;
  }
  if (el.deleteBranchModal && el.deleteBranchModal.classList.contains('open')) {
    closeDeleteBranchModal();
    return true;
  }
  if (gitState.historyActionModal.open) {
    closeHistoryActionModal();
    return true;
  }
  if (gitState.cpModal.open) {
    closeCherryPickModal();
    return true;
  }
  if (gitState.conflictModal.open) {
    if (el.inlineResolver && el.inlineResolver.classList.contains('open') && el.resolverCloseBtn) {
      el.resolverCloseBtn.click();
      return true;
    }
    closeConflictModal();
    return true;
  }
  if (gitState.cloneModal.open) {
    closeCloneModal();
    return true;
  }
  if (repositoryUI.Modal && repositoryUI.Modal.classList.contains('open')) {
    closeRepositoryModal();
    return true;
  }
  if (el.accountsModal && el.accountsModal.classList.contains('open')) {
    closeAccountsModal();
    return true;
  }
  if (el.themeModal && el.themeModal.classList.contains('open')) {
    closeThemeModal();
    return true;
  }

  // 3. Inline expandable action panels
  if (el.branchPanel && el.branchPanel.classList.contains('visible')) {
    el.branchPanel.classList.remove('visible');
    return true;
  }
  if (el.rebasePanel && el.rebasePanel.classList.contains('visible')) {
    el.rebasePanel.classList.remove('visible');
    return true;
  }
  if (el.squashBox && el.squashBox.style.display === 'flex') {
    el.squashBox.style.display = 'none';
    return true;
  }

  return false;
}

async function closeCurrentWindowSafe() {
  try {
    const getWin = window.__TAURI__?.webviewWindow?.getCurrentWebviewWindow
      || window.__TAURI__?.window?.getCurrentWindow;
    if (typeof getWin === 'function') {
      await getWin().close();
      return true;
    }
  } catch {
    // Fallback to window.close below
  }
  if (typeof window.close === 'function') {
    window.close();
    return true;
  }
  return false;
}

export async function handleCloseTabOrPopup() {
  if (closeTopmostPopup()) return true;
  if (await closeActiveTab()) return true;
  const params = new URLSearchParams(window.location.search);
  if (params.get('window')) {
    return closeCurrentWindowSafe();
  }
  return false;
}

export async function cycleWorkspaceOrGitTab(delta) {
  if (await activateRelativeTab(delta)) return true;
  if (!getActiveRepo() || isPrTabActive()) return false;
  const idx = GIT_TABS_ORDER.indexOf(gitState.activeTab || 'changes');
  const baseIdx = idx === -1 ? 0 : idx;
  const nextIdx = ((baseIdx + delta) % GIT_TABS_ORDER.length + GIT_TABS_ORDER.length) % GIT_TABS_ORDER.length;
  switchGitTab(GIT_TABS_ORDER[nextIdx]);
  return true;
}

function navigateActiveGitList(delta) {
  if (!getActiveRepo() || isPrTabActive()) return false;
  const tab = gitState.activeTab || 'changes';
  if (tab === 'changes' && el.changesList) {
    const rows = Array.from(el.changesList.querySelectorAll('.git-item[data-path]'));
    if (!rows.length) return false;
    const curIdx = rows.findIndex((r) => r.classList.contains('active'));
    const nextIdx = curIdx === -1
      ? (delta > 0 ? 0 : rows.length - 1)
      : Math.max(0, Math.min(rows.length - 1, curIdx + delta));
    const targetRow = rows[nextIdx];
    if (targetRow) {
      targetRow.click();
      targetRow.scrollIntoView({ block: 'nearest' });
      return true;
    }
  } else if (tab === 'history' && el.commitsList) {
    const rows = Array.from(el.commitsList.querySelectorAll('.git-item[data-commit-idx]'));
    if (!rows.length) return false;
    const curIdx = rows.findIndex((r) => r.classList.contains('active'));
    const nextIdx = curIdx === -1
      ? (delta > 0 ? 0 : rows.length - 1)
      : Math.max(0, Math.min(rows.length - 1, curIdx + delta));
    const targetRow = rows[nextIdx];
    if (targetRow) {
      targetRow.click();
      targetRow.scrollIntoView({ block: 'nearest' });
      return true;
    }
  } else if (tab === 'stashes' && el.stashesList) {
    const rows = Array.from(el.stashesList.querySelectorAll('.git-item'));
    if (!rows.length) return false;
    const curIdx = rows.findIndex((r) => r.classList.contains('active'));
    const nextIdx = curIdx === -1
      ? (delta > 0 ? 0 : rows.length - 1)
      : Math.max(0, Math.min(rows.length - 1, curIdx + delta));
    const targetRow = rows[nextIdx];
    if (targetRow) {
      targetRow.click();
      targetRow.scrollIntoView({ block: 'nearest' });
      return true;
    }
  }
  return false;
}

function toggleActiveChangedFileCheckbox() {
  if (!getActiveRepo() || isPrTabActive() || (gitState.activeTab || 'changes') !== 'changes' || !el.changesList) {
    return false;
  }
  const activeRow = el.changesList.querySelector('.changes-file-row.active')
    || el.changesList.querySelector('.changes-file-row');
  if (!activeRow) return false;
  const checkbox = activeRow.querySelector('.changes-file-checkbox');
  if (!checkbox) return false;
  checkbox.checked = !checkbox.checked;
  checkbox.dispatchEvent(new Event('change', { bubbles: true }));
  return true;
}

export function handleSelectAll() {
  const active = document.activeElement;
  if (active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA') && typeof active.select === 'function') {
    active.select();
    return true;
  }
  if (active && active.isContentEditable && window.getSelection && document.createRange) {
    const range = document.createRange();
    range.selectNodeContents(active);
    const sel = window.getSelection();
    if (sel) {
      sel.removeAllRanges();
      sel.addRange(range);
      return true;
    }
  }
  if (!isAnyModalOpen() && getActiveRepo() && !isPrTabActive() && (gitState.activeTab || 'changes') === 'changes') {
    return selectAllChangedFiles();
  }
  return false;
}

window.closeTabOrPopup = handleCloseTabOrPopup;
window.cycleWorkspaceOrGitTab = cycleWorkspaceOrGitTab;
window.reopenWorkspaceTab = reopenClosedTab;

document.addEventListener('keydown', (e) => {
  const hasPrimaryMod = e.ctrlKey || e.metaKey;

  // Ctrl+Tab / Ctrl+Shift+Tab cycles tabs on all platforms
  if (e.ctrlKey && !e.metaKey && !e.altKey && e.key === 'Tab') {
    e.preventDefault();
    cycleWorkspaceOrGitTab(e.shiftKey ? -1 : 1);
    return;
  }

  // Alt+Cmd/Ctrl+Left / Right cycles tabs
  if (hasPrimaryMod && e.altKey && !e.shiftKey && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) {
    e.preventDefault();
    cycleWorkspaceOrGitTab(e.key === 'ArrowRight' ? 1 : -1);
    return;
  }

  // Alt+Shift+Cmd/Ctrl+T reopens the last closed workspace tab
  if (hasPrimaryMod && e.altKey && e.shiftKey && (e.key === 't' || e.key === 'T' || e.code === 'KeyT')) {
    e.preventDefault();
    reopenClosedTab();
    return;
  }

  if (hasPrimaryMod && !e.altKey) {
    // Cmd/Ctrl + A -> select all changed files when on Changes tab (outside inputs/modals)
    if (!e.shiftKey && (e.key === 'a' || e.key === 'A' || e.code === 'KeyA')) {
      if (
        !isEditableElement(e.target) &&
        !isAnyModalOpen() &&
        getActiveRepo() &&
        !isPrTabActive() &&
        (gitState.activeTab || 'changes') === 'changes'
      ) {
        if (selectAllChangedFiles()) {
          e.preventDefault();
          return;
        }
      }
    }

    // Cmd/Ctrl + W -> close topmost popup/modal first, otherwise close active workspace tab
    if (!e.shiftKey && (e.key === 'w' || e.key === 'W' || e.code === 'KeyW')) {
      e.preventDefault();
      handleCloseTabOrPopup();
      return;
    }

    // Shift + Cmd/Ctrl + [ or ] -> previous / next tab
    if (e.shiftKey && (e.key === ']' || e.key === '}' || e.code === 'BracketRight')) {
      e.preventDefault();
      cycleWorkspaceOrGitTab(1);
      return;
    }
    if (e.shiftKey && (e.key === '[' || e.key === '{' || e.code === 'BracketLeft')) {
      e.preventDefault();
      cycleWorkspaceOrGitTab(-1);
      return;
    }

    // Cmd/Ctrl + 1..5 -> switch repository sub-tabs when no modal is open
    if (!e.shiftKey && !isAnyModalOpen()) {
      const digitMap = {
        '1': 'changes',
        '2': 'history',
        '3': 'stashes',
        '4': 'worktrees',
        '5': 'search',
      };
      const targetTab = digitMap[e.key];
      if (targetTab && getActiveRepo()) {
        e.preventDefault();
        switchGitTab(targetTab);
        return;
      }
    }

    // Cmd/Ctrl + / or Cmd/Ctrl + ? -> toggle Keyboard Shortcuts modal
    if (e.key === '/' || e.key === '?' || e.code === 'Slash') {
      e.preventDefault();
      const shortcutsModal = document.getElementById('keyboardShortcutsModal');
      if (shortcutsModal && shortcutsModal.classList.contains('open')) {
        shortcutsModal.classList.remove('open');
      } else if (typeof window.handleMenuAction === 'function') {
        window.handleMenuAction('show-keyboard-shortcuts');
      }
      return;
    }

    // Cmd/Ctrl + Shift + F -> open repository code/file Search tab
    if (e.shiftKey && (e.key === 'f' || e.key === 'F') && !isAnyModalOpen() && getActiveRepo()) {
      // Note: macOS menu maps Shift+Cmd+F to Show in Finder; keep Ctrl+Shift+F or non-menu fallback working smoothly
    }

    // Cmd/Ctrl + K -> focus repository filter (quick switch repository)
    if (!e.shiftKey && (e.key === 'k' || e.key === 'K') && !isAnyModalOpen()) {
      e.preventDefault();
      if (el.appShell && el.appShell.classList.contains('repo-rail-collapsed')) {
        applyRepoRailCollapsed(false, { persist: true });
      }
      if (el.repoFilterInput) {
        el.repoFilterInput.focus();
        el.repoFilterInput.select();
      }
      return;
    }

    // Cmd/Ctrl + Enter -> Commit changes
    if (!e.shiftKey && (e.key === 'Enter' || e.code === 'Enter' || e.code === 'NumpadEnter')) {
      const target = e.target;
      const inCommitBox = Boolean(
        target === el.commitSummary ||
        target === el.commitDesc ||
        (coAuthorsInput && target === coAuthorsInput)
      );
      const anyModalOpen = isAnyModalOpen();
      const changesTabActive = Boolean(
        document.querySelector('[data-git-tab="changes"].active')
      );
      const inOtherInput = Boolean(!inCommitBox && isEditableElement(target));
      if ((inCommitBox || (changesTabActive && !inOtherInput)) && !anyModalOpen && el.commitBtn && !el.commitBtn.disabled) {
        e.preventDefault();
        el.commitBtn.click();
        return;
      }
    }

    if (e.key === '+' || e.key === '=' || e.code === 'Equal' || e.code === 'NumpadAdd') {
      e.preventDefault();
      zoomIn();
      return;
    }
    if (e.key === '-' || e.key === '_' || e.code === 'Minus' || e.code === 'NumpadSubtract') {
      e.preventDefault();
      zoomOut();
      return;
    }
    if (e.key === '0' || e.code === 'Digit0' || e.code === 'Numpad0') {
      e.preventDefault();
      resetZoom();
      return;
    }
  }

  // F5 -> Refresh repository status (when no modal is open)
  if (e.key === 'F5' && !hasPrimaryMod && !e.altKey && !isAnyModalOpen()) {
    e.preventDefault();
    if (el.refreshBtn && !el.refreshBtn.disabled) {
      el.refreshBtn.click();
    }
    return;
  }

  if (e.key === 'Escape') {
    if (closeTopmostPopup()) {
      e.preventDefault();
      return;
    }
    if (isEditableElement(e.target) && typeof e.target.blur === 'function') {
      e.target.blur();
    }
    return;
  }

  // Single-key list navigation when focus is not inside an input/button/modal
  if (!hasPrimaryMod && !e.altKey && !isAnyModalOpen() && !isEditableElement(e.target)) {
    const tag = e.target?.tagName;
    const onInteractiveControl = tag === 'BUTTON' || tag === 'A' || tag === 'SUMMARY';
    if ((e.key === 'ArrowDown' || e.key === 'j') && !e.shiftKey) {
      if (navigateActiveGitList(1)) {
        e.preventDefault();
        return;
      }
    }
    if ((e.key === 'ArrowUp' || e.key === 'k') && !e.shiftKey) {
      if (navigateActiveGitList(-1)) {
        e.preventDefault();
        return;
      }
    }
    if (e.key === ' ' && !e.shiftKey && !onInteractiveControl) {
      if (toggleActiveChangedFileCheckbox()) {
        e.preventDefault();
      }
    }
  }
});
