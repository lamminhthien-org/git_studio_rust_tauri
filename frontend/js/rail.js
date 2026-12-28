import { invoke, openFolderDialog, parseRustError, showToast } from './utils.js';
import { appState, getActiveRepo, gitState } from './state.js';
import { el } from './dom.js';
import { applyTheme, applyZoom } from './theme.js';
import { bumpRefreshGeneration, refreshAllGit, switchGitTab } from './stashes-sync.js';
import { closePrModal } from './pull-requests.js';
import { updatePrBadge } from './ci.js';
import { ensureRepoWatcherListener, resetWatcherState } from './rail/watcher.js';
import { renderRailList } from './rail/repo-list.js';

// ---- App State Sync & Rail Rendering ----
const REPO_RAIL_COLLAPSED_KEY = 'git-studio-rail-collapsed';
const RAIL_COLLAPSE_ICON = '<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect width="18" height="18" x="3" y="3" rx="2"/><path d="M9 3v18"/><path d="m16 15-3-3 3-3"/></svg>';
const RAIL_EXPAND_ICON = '<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect width="18" height="18" x="3" y="3" rx="2"/><path d="M9 3v18"/><path d="m14 9 3 3-3 3"/></svg>';

function applyRepoRailCollapsed(collapsed, { persist = false } = {}) {
  const isCollapsed = Boolean(collapsed);
  if (el.appShell) {
    el.appShell.classList.toggle('repo-rail-collapsed', isCollapsed);
  }
  if (el.toggleRepoRailBtn) {
    const label = isCollapsed ? 'Expand Repository List' : 'Collapse Repository List';
    el.toggleRepoRailBtn.title = label;
    el.toggleRepoRailBtn.setAttribute('aria-label', label);
    el.toggleRepoRailBtn.setAttribute('aria-expanded', String(!isCollapsed));
    el.toggleRepoRailBtn.innerHTML = isCollapsed ? RAIL_EXPAND_ICON : RAIL_COLLAPSE_ICON;
  }
  if (persist) {
    localStorage.setItem(REPO_RAIL_COLLAPSED_KEY, String(isCollapsed));
  }
}

function toggleRepoRail() {
  const isCollapsed = el.appShell ? el.appShell.classList.contains('repo-rail-collapsed') : false;
  applyRepoRailCollapsed(!isCollapsed, { persist: true });
}

function renderRail() {
  renderRailList({
    onApplyAppState: applyAppState,
    onSyncActiveRepoView: syncActiveRepoView,
  });
}

function applyAppState(data) {
  appState.repositories = data.repositories || [];
  appState.accounts = data.accounts || [];
  appState.activeRepoId = data.activeRepoId || null;
  appState.defaultAccountId = data.defaultAccountId || null;
  if (data.theme) {
    applyTheme(data.theme, { persist: false });
  } else {
    applyTheme(appState.theme, { persist: false });
  }
  if (typeof data.zoom === 'number') {
    applyZoom(data.zoom, { persist: false });
  } else {
    applyZoom(appState.zoom, { persist: true });
  }
  renderRail();
}

function resetGitViewState() {
  bumpRefreshGeneration();
  resetWatcherState();
  gitState.repoRoot = '';
  gitState.status = null;
  gitState.credentials = null;
  gitState.branches = null;
  gitState.commits = [];
  gitState.selectedFile = null;
  gitState.selectedCommitSha = null;
  gitState.selectedCommitShas = [];
  gitState.commitSelectionAnchor = -1;
  gitState.selectedStashRef = null;
  if (gitState.excludedPaths) gitState.excludedPaths.clear();

  if (el.changesDiffBody) el.changesDiffBody.innerHTML = '';
  if (el.historyDiffBody) el.historyDiffBody.innerHTML = '';
  if (el.stashDiffBody) el.stashDiffBody.innerHTML = '';
  if (el.changesList) el.changesList.innerHTML = '';
  if (el.commitsList) el.commitsList.innerHTML = '';
  if (el.stashesList) el.stashesList.innerHTML = '';
  if (el.stashesCount) el.stashesCount.textContent = '';
  if (el.changesCount) el.changesCount.textContent = '';

  updatePrBadge(null);
  closePrModal();
}

async function syncActiveRepoView() {
  ensureRepoWatcherListener();
  const active = getActiveRepo();
  if (!active) {
    resetGitViewState();
    el.welcomeView.style.display = 'flex';
    el.gitView.classList.remove('active');
    el.gitView.style.display = '';
    invoke('unwatch_repo').catch(() => {});
    return;
  }
  el.welcomeView.style.display = 'none';
  el.gitView.style.display = '';
  el.gitView.classList.add('active');
  invoke('watch_repo', { repoPath: active.path }).catch(() => {});

  const changed = gitState.repoRoot !== active.path;
  if (changed) {
    resetGitViewState();
    gitState.repoRoot = active.path;
    switchGitTab('changes');
    el.changesDiffHead.textContent = 'Select a file to view code changes';
    el.changesDiffBody.innerHTML = '<div class="git-empty">Loading repository...</div>';
  } else {
    gitState.repoRoot = active.path;
  }
  try {
    await refreshAllGit();
    if (changed && gitState.repoRoot === active.path && !gitState.selectedFile) {
      el.changesDiffBody.innerHTML = '<div class="git-empty">Select a changed file on the left to inspect its diff.</div>';
    }
  } catch (err) {
    showToast('Git error: ' + parseRustError(err).message);
  }
}

async function handleAddLocalRepo() {
  try {
    const selected = await openFolderDialog('Select a local Git repository folder');
    if (!selected) return;
    const saved = await invoke('add_local_repository', { path: selected, accountId: null });
    const state = await invoke('get_app_state');
    applyAppState(state);
    await syncActiveRepoView();
    showToast('Added repository: ' + saved.name);
  } catch (err) {
    showToast('Add repo failed: ' + parseRustError(err).message);
  }
}

export { applyAppState, applyRepoRailCollapsed, handleAddLocalRepo, renderRail, REPO_RAIL_COLLAPSED_KEY, syncActiveRepoView, toggleRepoRail };
