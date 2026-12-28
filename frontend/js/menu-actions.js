import { cycleWorkspaceOrGitTab, handleCloseTabOrPopup, handleSelectAll } from './events.js';
import { openPrModal } from './pull-requests.js';
import { applyRepoRailCollapsed, toggleRepoRail } from './rail.js';
import { openRepoSettingsModal } from './repository.js';
import { toggleSearchableSelect } from './searchable-select.js';
import { openSettingsModal } from './settings-modal.js';
import { getActiveRepo, gitState } from './state.js';
import { reopenClosedTab } from './tabs.js';
import { resetZoom, zoomIn, zoomOut } from './theme.js';
import { openUpdaterModal } from './updater.js';
import { invoke, openUrlInBrowser, parseRustError, showToast } from './utils.js';
import { openKeyboardShortcutsModal } from './menu-actions/shortcuts-modal.js';
import {
  clickIfPresent,
  focusIfPresent,
  handleDiscardAllChanges,
  handleGithubBranchUrlAction,
  handleOpenExternalEditor,
  handleRemoveRepository,
  handleUpdateFromMain,
} from './menu-actions/repo-actions.js';

export { openKeyboardShortcutsModal };

export function handleMenuAction(action) {
  if (!action || typeof action !== 'string') return;

  switch (action) {
    // App / Settings
    case 'check-for-updates':
      openUpdaterModal({ autoCheck: true });
      break;
    case 'open-settings':
    case 'settings':
    case 'preferences':
      openSettingsModal('accounts');
      break;
    case 'open-settings-accounts':
      openSettingsModal('accounts');
      break;
    case 'open-settings-appearance':
      openSettingsModal('appearance');
      break;
    case 'repository-settings':
      openRepoSettingsModal();
      break;

    // View / Tabs
    case 'select-all':
      if (!handleSelectAll() && typeof document.execCommand === 'function') {
        document.execCommand('selectAll');
      }
      break;
    case 'close-tab-or-popup':
      handleCloseTabOrPopup();
      break;
    case 'reopen-closed-tab':
      reopenClosedTab();
      break;
    case 'next-tab':
      cycleWorkspaceOrGitTab(1);
      break;
    case 'previous-tab':
      cycleWorkspaceOrGitTab(-1);
      break;
    case 'show-changes':
    case 'tab-changes':
      clickIfPresent('[data-git-tab="changes"]');
      break;
    case 'show-history':
    case 'tab-history':
      clickIfPresent('[data-git-tab="history"]');
      break;
    case 'show-stashed-changes':
    case 'show-stashed-changes-tab':
    case 'tab-stashes':
      clickIfPresent('[data-git-tab="stashes"]');
      break;
    case 'show-worktrees-tab':
    case 'show-worktrees-list':
    case 'toggle-worktrees-list':
      clickIfPresent('[data-git-tab="worktrees"]');
      break;
    case 'show-search':
    case 'tab-search':
      clickIfPresent('[data-git-tab="search"]');
      break;
    case 'go-to-summary':
      clickIfPresent('[data-git-tab="changes"]');
      focusIfPresent('#gitCommitSummary');
      break;
    case 'hide-changes-filter': {
      clickIfPresent('[data-git-tab="changes"]');
      const filterInput = document.querySelector('#changesFilterInput');
      if (filterInput) {
        if (document.activeElement === filterInput) filterInput.blur();
        else filterInput.focus();
      }
      break;
    }
    case 'find': {
      if (focusIfPresent('#prModal.open #prFilterInput')) break;
      if (focusIfPresent('#cloneModal.open #cloneRepoSearch')) break;
      if (focusIfPresent('#ghExploreModal.open #ghExploreQuery')) break;
      if (gitState.activeTab === 'search' && focusIfPresent('#repoSearchInput')) break;
      if (gitState.activeTab === 'changes' && getActiveRepo() && focusIfPresent('#changesFilterInput')) break;
      const appShell = document.querySelector('.app-shell');
      if (appShell && appShell.classList.contains('repo-rail-collapsed')) {
        applyRepoRailCollapsed(false, { persist: true });
      }
      focusIfPresent('#repoFilterInput');
      break;
    }
    case 'show-repository-list':
    case 'toggle-repo-list':
      toggleRepoRail();
      break;
    case 'show-branches-list':
    case 'toggle-branches-list':
      toggleSearchableSelect(document.getElementById('gitBranchSelect'));
      break;

    // Zoom
    case 'zoom-in':
      zoomIn();
      break;
    case 'zoom-out':
      zoomOut();
      break;
    case 'reset-zoom':
    case 'zoom-reset':
      resetZoom();
      break;

    // Repository / Git actions
    case 'push':
      clickIfPresent('#gitPushHeaderBtn');
      break;
    case 'pull':
      clickIfPresent('#gitPullBtn');
      break;
    case 'fetch':
      clickIfPresent('#gitFetchBtn');
      break;
    case 'new-branch':
      clickIfPresent('#gitNewBranchBtn');
      break;
    case 'rename-branch':
      clickIfPresent('#gitRenameBranchBtn');
      break;
    case 'delete-branch':
      clickIfPresent('#gitDeleteBranchBtn');
      break;
    case 'rebase-current-branch':
      clickIfPresent('#gitRebaseOpenBtn');
      break;
    case 'stash-all-changes':
      clickIfPresent('#gitChangesStashAllBtn');
      break;
    case 'discard-all-changes':
      handleDiscardAllChanges();
      break;
    case 'remove-repository':
      handleRemoveRepository();
      break;
    case 'open-in-terminal':
      clickIfPresent('#gitOpenTerminalDefaultBtn');
      break;
    case 'show-in-finder':
      clickIfPresent('#gitOpenFinderBtn');
      break;
    case 'view-on-github':
      clickIfPresent('#gitOpenGithubBtn');
      break;
    case 'open-in-external-editor':
      handleOpenExternalEditor();
      break;
    case 'open-with': {
      const repo = getActiveRepo();
      if (repo) invoke('open_with_default_program', { path: repo.path }).catch((e) => showToast(parseRustError(e).message));
      else showToast('Select a repository first', true);
      break;
    }
    case 'show-logs-in-finder':
      invoke('show_logs_in_finder').catch((e) => showToast(parseRustError(e).message));
      break;
    case 'preview-pull-request':
      openPrModal();
      break;
    case 'create-pull-request':
      handleGithubBranchUrlAction('create-pr');
      break;
    case 'create-issue-on-github':
      handleGithubBranchUrlAction('create-issue');
      break;
    case 'compare-on-github':
    case 'compare-to-branch':
      handleGithubBranchUrlAction('compare');
      break;
    case 'view-branch-on-github':
      handleGithubBranchUrlAction('view-branch');
      break;
    case 'new-repository':
      clickIfPresent('#openCreateRepoBtn');
      break;
    case 'add-local-repository':
      clickIfPresent('#addLocalRepoBtn');
      break;
    case 'clone-repository':
      clickIfPresent('#openCloneModalBtn');
      break;
    case 'new-worktree':
      clickIfPresent('[data-git-tab="worktrees"]');
      break;
    case 'squash-and-merge':
      clickIfPresent('[data-git-tab="history"]');
      clickIfPresent('#gitToggleSquashBtn');
      break;
    case 'merge-into-current-branch':
      if (!gitState.repoRoot) {
        showToast('Select a repository first', true);
        break;
      }
      document.getElementById('gitBranchPanel')?.classList.remove('visible');
      document.getElementById('gitRebasePanel')?.classList.remove('visible');
      document.getElementById('gitMergePanel')?.classList.add('visible');
      break;
    case 'update-from-main':
      handleUpdateFromMain();
      break;
    case 'show-user-guides':
      openUrlInBrowser('https://docs.github.com/en/get-started');
      break;
    case 'report-issue':
      openUrlInBrowser('https://github.com/lamminhthien-org/git_studio_rust_tauri/issues/new');
      break;
    case 'contact-github-support':
      openUrlInBrowser('https://support.github.com/contact');
      break;
    case 'toggle-devtools':
      break;
    case 'show-keyboard-shortcuts':
      openKeyboardShortcutsModal();
      break;

    default:
      showToast(`Menu action: ${action}`);
      break;
  }
}

window.handleMenuAction = handleMenuAction;

let menuActionUnlisten = null;

(async function initMenuActionListener() {
  const tauriListen = window.__TAURI__?.event?.listen;
  if (typeof tauriListen !== 'function') return;

  try {
    const unlisten = await tauriListen('menu-action', (event) => {
      const payload = event?.payload;
      const action = typeof payload === 'string' ? payload : payload?.action;
      handleMenuAction(action);
    });
    menuActionUnlisten = typeof unlisten === 'function' ? unlisten : null;
    window.addEventListener('beforeunload', () => {
      if (menuActionUnlisten) {
        try { menuActionUnlisten(); } catch {}
        menuActionUnlisten = null;
      }
    });
  } catch (err) {
    console.warn('Failed to register menu-action listener:', err);
  }
})();
