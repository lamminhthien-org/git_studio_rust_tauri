import { invoke, parseRustError, showToast } from './utils.js';
import { getActiveRepo, gitState } from './state.js';
import { el } from './dom.js';
import { renderChangesList, renderCredentialsBanner, renderInProgressBanner, updatePushButtons } from './changes.js';
import { refreshGitBranches } from './branches-commits.js';
import { refreshGitCommits } from './history-actions.js';
import { pollBranchCi } from './ci.js';
import { refreshGitWorktrees } from './worktrees.js';
import { loadTags } from './tags.js';
import { registerRefreshAllGit } from './refresh-bus.js';
import {
  closeCreateStashModal,
  closeRenameStashModal,
  getRenameStashTarget,
  openCreateStashModal,
  openRenameStashModal,
  refreshGitStashes as refreshGitStashesImpl,
  runStashAction,
  selectStash as selectStashImpl,
} from './stashes-sync/stashes.js';
import {
  runCherryPickAction as runCherryPickActionImpl,
  runMergeAction as runMergeActionImpl,
  runRebaseAction as runRebaseActionImpl,
} from './stashes-sync/git-ops.js';

let refreshGeneration = 0;
let lastRefreshCompletedAt = 0;
let refreshAllInFlight = null;
let refreshAllPending = false;
let refreshAllPendingFromWatcher = true;
const dirtyTabs = { history: false, stashes: false };

function getRefreshGeneration() {
  return refreshGeneration;
}

function bumpRefreshGeneration() {
  refreshGeneration += 1;
  dirtyTabs.history = false;
  dirtyTabs.stashes = false;
  return refreshGeneration;
}

function getLastRefreshCompletedAt() {
  return lastRefreshCompletedAt;
}

function refreshGitStashes() {
  return refreshGitStashesImpl(getRefreshGeneration);
}

function selectStash(ref) {
  return selectStashImpl(ref, getRefreshGeneration);
}

function runCherryPickAction(opts) {
  return runCherryPickActionImpl(opts, refreshGitStatus);
}

function runMergeAction(action, sourceBranch = '') {
  return runMergeActionImpl(action, sourceBranch, refreshGitStatus);
}

function runRebaseAction(action, targetBranch = '') {
  return runRebaseActionImpl(action, targetBranch, refreshGitStatus);
}

async function refreshGitStatus({ fromWatcher = false } = {}) {
  const active = getActiveRepo();
  if (!active) return;
  const gen = refreshGeneration;
  const data = await invoke('git_status_and_creds', {
    repoPath: active.path,
    accountId: active.accountId || null,
  });
  if (gen !== refreshGeneration || getActiveRepo()?.path !== active.path) return;
  gitState.repoRoot = data.repoRoot;
  gitState.status = data.status;
  gitState.credentials = data.credentials;

  el.repoName.textContent = active.name;
  el.repoPath.textContent = data.repoRoot;
  el.repoPath.title = data.repoRoot;

  renderCredentialsBanner(data.credentials);
  renderInProgressBanner(data.status);
  updatePushButtons(data.status);
  renderChangesList(data.status);
  if (!fromWatcher) lastRefreshCompletedAt = Date.now();
}

async function runRefreshAllOnce({ fromWatcher = false } = {}) {
  const active = getActiveRepo();
  if (!active) return;
  if (!gitState.repoRoot) gitState.repoRoot = active.path;
  const gen = refreshGeneration;
  await Promise.all([refreshGitStatus({ fromWatcher }), refreshGitBranches()]);
  if (gen !== refreshGeneration || getActiveRepo()?.path !== active.path) return;

  const tabTasks = [];
  if (gitState.activeTab === 'history') {
    dirtyTabs.history = false;
    tabTasks.push(refreshGitCommits());
  } else {
    dirtyTabs.history = true;
  }
  if (gitState.activeTab === 'stashes') {
    dirtyTabs.stashes = false;
    tabTasks.push(refreshGitStashes());
  } else {
    dirtyTabs.stashes = true;
  }
  if (tabTasks.length) {
    await Promise.all(tabTasks);
  }
  if (gen !== refreshGeneration || getActiveRepo()?.path !== active.path) return;
  if (!fromWatcher) lastRefreshCompletedAt = Date.now();
  pollBranchCi();
}

function refreshAllGit({ fromWatcher = false } = {}) {
  if (refreshAllInFlight) {
    refreshAllPending = true;
    if (!fromWatcher) refreshAllPendingFromWatcher = false;
    return refreshAllInFlight;
  }
  refreshAllPending = false;
  refreshAllPendingFromWatcher = true;
  refreshAllInFlight = (async () => {
    let currentFromWatcher = fromWatcher;
    try {
      do {
        refreshAllPending = false;
        refreshAllPendingFromWatcher = true;
        await runRefreshAllOnce({ fromWatcher: currentFromWatcher });
        currentFromWatcher = refreshAllPendingFromWatcher;
      } while (refreshAllPending);
    } finally {
      refreshAllInFlight = null;
      refreshAllPending = false;
      refreshAllPendingFromWatcher = true;
    }
  })();
  return refreshAllInFlight;
}

function switchGitTab(tabName) {
  gitState.activeTab = tabName;
  el.gitView.querySelectorAll('[data-git-tab]').forEach((btn) => {
    btn.classList.toggle('active', btn.getAttribute('data-git-tab') === tabName);
  });
  el.tabChanges.style.display = tabName === 'changes' ? 'grid' : 'none';
  el.tabHistory.style.display = tabName === 'history' ? 'grid' : 'none';
  el.tabStashes.style.display = tabName === 'stashes' ? 'grid' : 'none';
  if (el.tabTags) {
    el.tabTags.style.display = tabName === 'tags' ? 'grid' : 'none';
  }
  if (el.tabWorktrees) {
    el.tabWorktrees.style.display = tabName === 'worktrees' ? 'grid' : 'none';
  }
  if (el.tabSearch) {
    el.tabSearch.style.display = tabName === 'search' ? 'grid' : 'none';
  }

  if (tabName === 'history' && dirtyTabs.history && gitState.repoRoot) {
    dirtyTabs.history = false;
    refreshGitCommits().catch((err) => showToast('History error: ' + parseRustError(err).message));
  } else if (tabName === 'stashes' && dirtyTabs.stashes && gitState.repoRoot) {
    dirtyTabs.stashes = false;
    refreshGitStashes().catch((err) => showToast('Stashes error: ' + parseRustError(err).message));
  } else if (tabName === 'tags' && gitState.repoRoot) {
    loadTags();
  } else if (tabName === 'worktrees' && gitState.repoRoot) {
    refreshGitWorktrees();
  } else if (tabName === 'search' && el.repoSearchInput) {
    setTimeout(() => el.repoSearchInput.focus(), 0);
  }
}

registerRefreshAllGit(refreshAllGit);

export {
  runMergeAction,
  bumpRefreshGeneration,
  closeCreateStashModal,
  closeRenameStashModal,
  getLastRefreshCompletedAt,
  getRenameStashTarget,
  openCreateStashModal,
  openRenameStashModal,
  refreshAllGit,
  refreshGitStatus,
  runCherryPickAction,
  runRebaseAction,
  runStashAction,
  selectStash,
  switchGitTab,
};
