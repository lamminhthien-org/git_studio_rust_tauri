import { debounce, invoke, parseRustError, showToast } from '../utils.js';
import { appState, gitState } from '../state.js';
import { el } from '../dom.js';
import { closeThemeModal, openThemeModal } from '../theme.js';
import { applyRepoRailCollapsed, handleAddLocalRepo, renderRail, REPO_RAIL_COLLAPSED_KEY, toggleRepoRail } from '../rail.js';
import {
  closeRepoSettingsModal,
  openRepoSettingsModal,
  openRepositoryModal,
  saveRepoSettings,
  switchRepoSettingsTab,
  withLoading,
} from '../repository.js';
import { openAccountsModal } from '../accounts.js';
import { openCloneModal } from '../clone.js';
import { copyWithToast, openFilePathContextMenu, openSimpleContextMenu } from '../branches-commits.js';
import { refreshAllGit, switchGitTab } from '../stashes-sync.js';
import { refreshGitWorktrees } from '../worktrees.js';
import { EDITOR_APP_MAP, loadSettings, saveSettings } from '../settings-modal.js';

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

el.repoFilterInput.oninput = () => {
  appState.repoFilter = el.repoFilterInput.value;
  renderRail();
};

// Git Studio events
el.refreshBtn.onclick = () => withLoading(el.refreshBtn, () => refreshAllGit()).catch((e) => showToast(parseRustError(e).message));

const TERMINAL_APP_MAP = {
  Ghostty: { app: 'ghostty', label: 'Ghostty' },
  Terminal: { app: 'terminal', label: 'Terminal' },
  iTerm2: { app: 'iterm2', label: 'iTerm2' },
  Warp: { app: 'warp', label: 'Warp' },
  Alacritty: { app: 'alacritty', label: 'Alacritty' },
  Kitty: { app: 'kitty', label: 'Kitty' },
  Herdr: { app: 'herdr', label: 'Herdr' },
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
