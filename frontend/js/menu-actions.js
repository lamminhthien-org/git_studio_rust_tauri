import { isBranchPublished } from './branches-commits.js';
import { cycleWorkspaceOrGitTab, handleCloseTabOrPopup, handleSelectAll } from './events.js';
import { openPrModal } from './pull-requests.js';
import { applyAppState, applyRepoRailCollapsed, syncActiveRepoView, toggleRepoRail } from './rail.js';
import { openRepoSettingsModal } from './repository.js';
import { toggleSearchableSelect } from './searchable-select.js';
import { getConfiguredExternalEditor, loadSettings, openSettingsModal } from './settings-modal.js';
import { getActiveRepo, gitState } from './state.js';
import { reopenClosedTab } from './tabs.js';
import { resetZoom, zoomIn, zoomOut } from './theme.js';
import { openUpdaterModal } from './updater.js';
import { confirmDialog, invoke, openUrlInBrowser, parseRustError, showToast } from './utils.js';

function clickIfPresent(selector) {
  const node = document.querySelector(selector);
  if (node) {
    node.click();
    return true;
  }
  return false;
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

export function openKeyboardShortcutsModal() {
  let modal = document.getElementById('keyboardShortcutsModal');
  if (!modal) {
    modal = document.createElement('div');
    modal.id = 'keyboardShortcutsModal';
    modal.className = 'modal-backdrop';
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('aria-label', 'Keyboard Shortcuts');

    const isMac = /Mac|iPod|iPhone|iPad/i.test(navigator.platform || navigator.userAgent || '');
    const formatShortcut = (s) => {
      const trimmed = s.trim();
      if (isMac) return trimmed;
      return trimmed
        .replace(/⌥⇧⌘/g, 'Ctrl+Alt+Shift+')
        .replace(/⇧⌘/g, 'Ctrl+Shift+')
        .replace(/⌥⌘/g, 'Ctrl+Alt+')
        .replace(/⌘/g, 'Ctrl+')
        .replace(/⌃/g, 'Ctrl+')
        .replace(/⌥/g, 'Alt+')
        .replace(/⇧/g, 'Shift+')
        .replace(/↩/g, 'Enter')
        .replace(/⌫/g, 'Backspace');
    };

    const sections = [
      {
        title: 'Tabs, Popups & Navigation',
        items: [
          ['⌘W', 'Close popup / modal or active tab'],
          ['Esc', 'Dismiss popup, menu, or dialog'],
          ['⇧⌘] / ⇧⌘[', 'Next / Previous tab'],
          ['⌃Tab / ⌃⇧Tab', 'Cycle open tabs'],
          ['⌥⇧⌘T', 'Reopen last closed tab'],
          ['⌘K', 'Quick filter repositories'],
          ['↑ / ↓ or J / K', 'Navigate files, commits, or stashes'],
          ['Space', 'Toggle include/exclude on selected file'],
        ],
      },
      {
        title: 'Changes & Commit',
        items: [
          ['⌘A', 'Select all changed files'],
          ['⌘↩', 'Commit changes'],
          ['⌘G', 'Go to commit summary'],
          ['⌘L', 'Focus changes filter'],
          ['⇧⌘S', 'Stash all changes'],
          ['⇧⌘⌫', 'Discard all changes'],
          ['⌃H', 'Show stashed changes'],
        ],
      },
      {
        title: 'View & Workspace',
        items: [
          ['⌘1', 'Show Changes'],
          ['⌘2', 'Show History'],
          ['⌘3', 'Show Stashes'],
          ['⌘4 / ⌥⌘W', 'Show Worktrees'],
          ['⌘5', 'Show Search'],
          ['⌘T', 'Toggle Repository List'],
          ['⌘B', 'Open Branches Picker'],
          ['⌘F', 'Find / Filter in active view'],
          ['F5', 'Refresh repository status'],
          ['⌘,', 'Settings'],
          ['⌘/', 'Show Keyboard Shortcuts'],
          ['⌘= / ⌘- / ⌘0', 'Zoom In / Out / Reset'],
        ],
      },
      {
        title: 'Repository',
        items: [
          ['⌘P', 'Push'],
          ['⇧⌘P', 'Pull'],
          ['⇧⌘T', 'Fetch'],
          ['⌘N', 'New Repository'],
          ['⌘O', 'Add Local Repository'],
          ['⇧⌘O', 'Clone Repository'],
          ['⌘⌫', 'Remove Repository from list'],
          ['⌃`', 'Open in Terminal'],
          ['⇧⌘F', 'Show in Finder'],
          ['⇧⌘A', 'Open in External Editor'],
          ['⇧⌘G', 'View on GitHub'],
          ['⌘I', 'Create Issue on GitHub'],
        ],
      },
      {
        title: 'Branch & Pull Requests',
        items: [
          ['⇧⌘N', 'New Branch'],
          ['⇧⌘R', 'Rename Branch'],
          ['⇧⌘D', 'Delete Branch'],
          ['⇧⌘E', 'Rebase Current Branch'],
          ['⇧⌘H', 'Squash Commits'],
          ['⌘R', 'Create Pull Request'],
          ['⌥⌘P', 'Preview Pull Requests'],
          ['⇧⌘C', 'Compare on GitHub'],
          ['⌥⌘B', 'View Branch on GitHub'],
        ],
      },
    ];

    const bodyHtml = sections.map((sec) => `
      <div style="margin-bottom:14px">
        <div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.05em;color:var(--text-muted);margin-bottom:6px">${sec.title}</div>
        <div style="display:grid;grid-template-columns:1fr;gap:4px">
          ${sec.items.map(([keys, label]) => `
            <div style="display:flex;align-items:center;justify-content:space-between;padding:4px 8px;border-radius:6px;background:var(--bg-subtle, rgba(128,128,128,0.08));font-size:12px;gap:12px">
              <span>${label}</span>
              <kbd style="font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px;padding:2px 6px;border-radius:4px;border:1px solid var(--border);background:var(--bg);color:var(--text);white-space:nowrap">${formatShortcut(keys)}</kbd>
            </div>
          `).join('')}
        </div>
      </div>
    `).join('');

    modal.innerHTML = `
      <div class="modal-dialog" style="max-width:520px;width:92vw;max-height:80vh;display:flex;flex-direction:column;background:var(--bg);color:var(--text);border:1px solid var(--border);border-radius:10px;overflow:hidden">
        <div style="display:flex;align-items:center;justify-content:space-between;padding:12px 16px;border-bottom:1px solid var(--border)">
          <strong style="font-size:14px">Keyboard Shortcuts</strong>
          <button type="button" id="keyboardShortcutsCloseBtn" class="git-btn git-btn-sm">Close</button>
        </div>
        <div style="padding:14px 16px;overflow-y:auto">${bodyHtml}</div>
      </div>
    `;

    modal.addEventListener('click', (e) => {
      if (e.target === modal) modal.classList.remove('open');
    });
    modal.querySelector('#keyboardShortcutsCloseBtn').onclick = () => {
      modal.classList.remove('open');
    };
    document.body.appendChild(modal);
  }
  modal.classList.add('open');
}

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
    case 'discard-all-changes': {
      const repo = getActiveRepo();
      if (!repo || !gitState.repoRoot) {
        showToast('Select a repository first', true);
        break;
      }
      const staged = (gitState.status && gitState.status.staged) || [];
      const unstaged = (gitState.status && gitState.status.unstaged) || [];
      const byPath = new Map();
      staged.forEach((f) => byPath.set(f.path, Boolean(f.untracked)));
      unstaged.forEach((f) => {
        if (!byPath.has(f.path)) byPath.set(f.path, Boolean(f.untracked));
      });
      if (!byPath.size) {
        showToast('No local changes to discard');
        break;
      }
      const settings = loadSettings();
      (async () => {
        if (
          settings.promptDiscardChanges !== false &&
          !(await confirmDialog(`Discard all changes in ${byPath.size} changed file(s)? This cannot be undone.`, {
            title: 'Discard All Changes',
          }))
        ) {
          return;
        }
        try {
          for (const [filePath, untracked] of byPath.entries()) {
            await invoke('git_discard', { repoPath: gitState.repoRoot, filePath, untracked });
          }
          clickIfPresent('#gitRefreshBtn');
          showToast(`Discarded changes in ${byPath.size} file(s)`);
        } catch (e) {
          showToast('Discard failed: ' + parseRustError(e).message);
        }
      })();
      break;
    }
    case 'remove-repository': {
      const repo = getActiveRepo();
      if (!repo) {
        showToast('Select a repository first', true);
        break;
      }
      const settings = loadSettings();
      (async () => {
        if (
          settings.promptRemoveRepo !== false &&
          !(await confirmDialog(`Remove "${repo.name}" from Git Studio? (Files on disk are kept.)`, {
            title: 'Remove Repository',
          }))
        ) {
          return;
        }
        try {
          const updated = await invoke('remove_repository', { repoId: repo.id });
          applyAppState(updated);
          await syncActiveRepoView();
          showToast(`Removed ${repo.name} from list`);
        } catch (e) {
          showToast('Remove repo failed: ' + parseRustError(e).message);
        }
      })();
      break;
    }
    case 'open-in-terminal':
      clickIfPresent('#gitOpenTerminalDefaultBtn');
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
      if (branch && !isBranchPublished(branch)) {
        showToast('Branch has not been published yet', true);
        break;
      }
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
    case 'update-from-main': {
      if (!gitState.repoRoot) {
        showToast('Select a repository first', true);
        break;
      }
      const remotes = (gitState.branches?.remote || []).map((b) => b.name);
      const locals = (gitState.branches?.local || []).map((b) => b.name);
      const source = ['origin/main', 'origin/master'].find((n) => remotes.includes(n))
        || ['main', 'master'].find((n) => locals.includes(n));
      if (!source) {
        showToast('No main or master branch found', true);
        break;
      }
      import('./stashes-sync.js').then((m) => m.runMergeAction('start', source));
      break;
    }
    case 'compare-to-branch': {
      const baseUrl = getGithubRepoBaseUrl();
      if (!baseUrl) {
        showToast('No GitHub remote configured for this repository', true);
        break;
      }
      const branch = gitState.currentBranch;
      openUrlInBrowser(branch ? `${baseUrl}/compare/${encodeURIComponent(branch)}` : `${baseUrl}/compare`);
      break;
    }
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
