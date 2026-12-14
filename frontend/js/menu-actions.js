import { openPrModal } from './pull-requests.js';
import { openRepoSettingsModal } from './repository.js';
import { getConfiguredExternalEditor, openSettingsModal } from './settings-modal.js';
import { getActiveRepo, gitState } from './state.js';
import { resetZoom, zoomIn, zoomOut } from './theme.js';
import { invoke, openUrlInBrowser, parseRustError, showToast } from './utils.js';

function clickIfPresent(selector) {
  const node = document.querySelector(selector);
  if (node) {
    node.click();
    return true;
  }
  return false;
}

function toggleElementDisplay(selector) {
  const node = document.querySelector(selector);
  if (!node) return false;
  const isHidden = getComputedStyle(node).display === 'none';
  node.style.display = isHidden ? '' : 'none';
  return true;
}

function focusIfPresent(selector) {
  const node = document.querySelector(selector);
  if (node) {
    node.focus();
    return true;
  }
  return false;
}

function getGithubRepoBaseUrl() {
  const repo = getActiveRepo();
  const raw = repo?.remoteUrl || '';
  if (!raw) return null;
  const match = raw.match(/github\.com[:/]([^/]+)\/([^/.]+?)(?:\.git)?$/i);
  if (!match) return null;
  return `https://github.com/${match[1]}/${match[2]}`;
}

export function handleMenuAction(action) {
  if (!action || typeof action !== 'string') return;

  switch (action) {
    // App / Settings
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
    case 'show-changes':
    case 'tab-changes':
      clickIfPresent('[data-git-tab="changes"]');
      break;
    case 'show-history':
    case 'tab-history':
      clickIfPresent('[data-git-tab="history"]');
      break;
    case 'show-stashed-changes':
      clickIfPresent('[data-git-tab="stashes"]');
      break;
    case 'go-to-summary':
      focusIfPresent('#gitCommitSummary');
      break;
    case 'find':
      if (!focusIfPresent('#prModal.open #prFilterInput')) {
        focusIfPresent('#repoFilterInput');
      }
      break;
    case 'show-repository-list':
    case 'toggle-repo-list':
      toggleElementDisplay('.repo-rail');
      break;
    case 'show-branches-list':
    case 'toggle-branches-list':
      focusIfPresent('#gitBranchSelect');
      break;
    case 'show-worktrees-list':
    case 'toggle-worktrees-list':
      clickIfPresent('[data-git-tab="worktrees"]');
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
    case 'open-in-terminal':
      clickIfPresent('#gitOpenTerminalBtn');
      break;
    case 'show-in-finder':
      clickIfPresent('#gitOpenFinderBtn');
      break;
    case 'view-on-github':
      clickIfPresent('#gitOpenGithubBtn');
      break;
    case 'open-in-external-editor': {
      const repo = getActiveRepo();
      if (repo) {
        const editorInfo = getConfiguredExternalEditor();
        invoke('open_external', { app: editorInfo.app, repoPath: repo.path }).catch((e) => showToast(parseRustError(e).message));
      } else {
        showToast('Select a repository first', true);
      }
      break;
    }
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
    case 'create-pull-request': {
      const baseUrl = getGithubRepoBaseUrl();
      if (!baseUrl) {
        showToast('No GitHub remote configured for this repository', true);
        break;
      }
      const branch = gitState.currentBranch;
      const url = branch
        ? `${baseUrl}/compare/${encodeURIComponent(branch)}?expand=1`
        : `${baseUrl}/compare`;
      openUrlInBrowser(url);
      break;
    }
    case 'create-issue-on-github': {
      const baseUrl = getGithubRepoBaseUrl();
      if (!baseUrl) {
        showToast('No GitHub remote configured for this repository', true);
        break;
      }
      openUrlInBrowser(`${baseUrl}/issues/new`);
      break;
    }
    case 'compare-on-github': {
      const baseUrl = getGithubRepoBaseUrl();
      if (!baseUrl) {
        showToast('No GitHub remote configured for this repository', true);
        break;
      }
      const branch = gitState.currentBranch;
      openUrlInBrowser(branch ? `${baseUrl}/compare/${encodeURIComponent(branch)}` : `${baseUrl}/compare`);
      break;
    }
    case 'view-branch-on-github': {
      const baseUrl = getGithubRepoBaseUrl();
      if (!baseUrl) {
        showToast('No GitHub remote configured for this repository', true);
        break;
      }
      const branch = gitState.currentBranch;
      openUrlInBrowser(branch ? `${baseUrl}/tree/${encodeURIComponent(branch)}` : baseUrl);
      break;
    }
    case 'new-repository':
      clickIfPresent('#openCreateRepoBtn');
      break;
    case 'add-local-repository':
      clickIfPresent('#addLocalRepoBtn');
      break;
    case 'clone-repository':
      clickIfPresent('#openCloneModalBtn');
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
