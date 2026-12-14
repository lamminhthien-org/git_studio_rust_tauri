import { escapeHtml, invoke, openFolderDialog, parseRustError, showToast } from './utils.js';
import { isFeatureEnabled } from './feature-flags.js';
import { openRepoTab } from './tabs.js';
import { appState, getAccountById, getActiveRepo, gitState } from './state.js';
import { el } from './dom.js';
import { applyTheme, applyZoom } from './theme.js';
import { bumpRefreshGeneration, getLastRefreshCompletedAt, refreshAllGit, refreshGitStatus, switchGitTab } from './stashes-sync.js';
import { closePrModal } from './pull-requests.js';
import { updatePrBadge } from './ci.js';
import { EDITOR_APP_MAP, loadSettings } from './settings-modal.js';
import { copyWithToast, openSimpleContextMenu } from './branches-commits.js';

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

function applyAppState(data) {
  appState.repositories = data.repositories || [];
  appState.accounts = data.accounts || [];
  appState.activeRepoId = data.activeRepoId || null;
  appState.defaultAccountId = data.defaultAccountId || null;
  appState.oauthClientId = data.oauthClientId || '';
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
  if (appState.oauthClientId && !el.oauthClientIdInput.value) {
    el.oauthClientIdInput.value = appState.oauthClientId;
  }
  renderRail();
}

let railRepoActionInFlight = false;

function renderRail() {
  const accts = appState.accounts;
  el.accountsCountBadge.textContent = accts.length ? String(accts.length) : '0';
  if (accts.length) {
    const def = getAccountById(appState.defaultAccountId) || accts[0];
    el.railAccountSummary.textContent = `Signed in: @${def.login}` + (accts.length > 1 ? ` (+${accts.length - 1} more)` : '');
  } else {
    el.railAccountSummary.textContent = 'No GitHub accounts signed in';
  }

  const query = (appState.repoFilter || '').trim().toLowerCase();
  const filtered = appState.repositories.filter(
    (r) => !query || r.name.toLowerCase().includes(query) || r.path.toLowerCase().includes(query)
  );

  el.repoList.innerHTML = '';
  if (!filtered.length) {
    el.repoList.innerHTML = '<div class="git-empty" style="padding:18px 8px">No repositories yet.<br/>Click <strong>Add ▾</strong> to clone or add a repo.</div>';
  } else {
    const frag = document.createDocumentFragment();
    const createRepoRow = (repo) => {
      const row = document.createElement('div');
      row.className = 'rail-repo-item' + (repo.id === appState.activeRepoId ? ' active' : '');
      const acct = getAccountById(repo.accountId);
      const isPrivate = Boolean(repo.isPrivate || repo.private);
      const iconHtml = isPrivate
        ? '<span class="rail-repo-icon" title="Private repository"><svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><rect width="18" height="11" x="3" y="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg></span>'
        : '<span class="rail-repo-icon" title="Repository"><svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/></svg></span>';
      row.innerHTML =
        '<div class="rail-repo-top">' +
          iconHtml +
          '<span class="rail-repo-name"></span>' +
          '<button class="rail-repo-popout" title="Open repository in new window"><svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/></svg></button>' +
          '<button class="rail-repo-remove" title="Remove from list (keeps files on disk)"><svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg></button>' +
        '</div>' +
        '<div class="rail-repo-path"></div>' +
        (acct ? '<div class="rail-repo-acct"><svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><circle cx="7.5" cy="15.5" r="5.5"/><path d="m21 2-9.6 9.6"/><path d="m15.5 7.5 3 3L22 7l-3-3"/></svg> @' + escapeHtml(acct.login) + ' (' + escapeHtml(acct.host) + ')</div>' : '');
      row.querySelector('.rail-repo-name').textContent = repo.name;
      row.querySelector('.rail-repo-path').textContent = repo.path;
      row.querySelector('.rail-repo-path').title = repo.path;
      row.querySelector('.rail-repo-popout').onclick = async (e) => {
        e.stopPropagation();
        try {
          await invoke('open_repo_window', { repoId: repo.id, repoName: repo.name });
        } catch (err) {
          showToast('Open window failed: ' + parseRustError(err).message);
        }
      };
      row.querySelector('.rail-repo-remove').onclick = async (e) => {
        e.stopPropagation();
        if (railRepoActionInFlight) return;
        railRepoActionInFlight = true;
        try {
          const updated = await invoke('remove_repository', { repoId: repo.id });
          applyAppState(updated);
          await syncActiveRepoView();
          showToast('Removed ' + repo.name + ' from list');
        } catch (err) {
          showToast('Remove repo failed: ' + parseRustError(err).message);
        } finally {
          railRepoActionInFlight = false;
        }
      };
      row.oncontextmenu = (e) => {
        e.preventDefault();
        e.stopPropagation();
        const settings = loadSettings();
        const editorInfo = EDITOR_APP_MAP[settings.externalEditor] || EDITOR_APP_MAP['Visual Studio Code'];
        const openExt = (app) =>
          invoke('open_external', { app, repoPath: repo.path }).catch((err) => showToast(parseRustError(err).message));
        openSimpleContextMenu(e.clientX, e.clientY, repo.name, [
          { label: 'Open on GitHub', onClick: () => openExt('github') },
          { label: 'Open in ' + (settings.externalEditor || 'External Editor'), onClick: () => openExt(editorInfo.app) },
          { label: 'Show in Finder', onClick: () => openExt('finder') },
          { sep: true },
          { label: 'Copy Repository Path', onClick: () => copyWithToast(repo.path, 'Copied repository path') },
          {
            label: 'Open in New Window',
            onClick: () =>
              invoke('open_repo_window', { repoId: repo.id, repoName: repo.name }).catch((err) =>
                showToast('Open window failed: ' + parseRustError(err).message)
              ),
          },
          { sep: true },
          {
            label: 'Remove from List',
            danger: true,
            onClick: async () => {
              if (railRepoActionInFlight) return;
              railRepoActionInFlight = true;
              try {
                const updated = await invoke('remove_repository', { repoId: repo.id });
                applyAppState(updated);
                await syncActiveRepoView();
                showToast('Removed ' + repo.name + ' from list');
              } catch (err) {
                showToast('Remove repo failed: ' + parseRustError(err).message);
              } finally {
                railRepoActionInFlight = false;
              }
            },
          },
        ]);
      };
      row.onclick = async () => {
        if (railRepoActionInFlight) return;
        railRepoActionInFlight = true;
        try {
          if (isFeatureEnabled('tabs')) {
            await openRepoTab(repo);
          } else {
            const updated = await invoke('set_active_repository', { repoId: repo.id });
            applyAppState(updated);
            await syncActiveRepoView();
          }
        } catch (err) {
          showToast('Switch repo failed: ' + parseRustError(err).message);
        } finally {
          railRepoActionInFlight = false;
        }
      };
      return row;
    };

    const appendGroup = (label, repos) => {
      if (!repos.length) return;
      const header = document.createElement('div');
      header.className = 'rail-group-header';
      header.textContent = label;
      frag.appendChild(header);
      repos.forEach((repo) => frag.appendChild(createRepoRow(repo)));
    };

    const groupedByAccount = new Map();
    const ungroupedRepos = [];
    filtered.forEach((repo) => {
      const acct = getAccountById(repo.accountId);
      if (acct) {
        if (!groupedByAccount.has(acct.id)) groupedByAccount.set(acct.id, { acct, repos: [] });
        groupedByAccount.get(acct.id).repos.push(repo);
      } else {
        ungroupedRepos.push(repo);
      }
    });
    groupedByAccount.forEach(({ acct, repos }) => {
      const displayName = acct.name ? `${acct.name} — @${acct.login}` : `@${acct.login}`;
      appendGroup(displayName, repos);
    });
    ungroupedRepos.forEach((repo) => frag.appendChild(createRepoRow(repo)));
    el.repoList.appendChild(frag);
  }
}

const WATCHER_SUPPRESS_MS = 600;
let repoWatcherListenerBound = false;
let repoWatcherBinding = false;
let repoWatcherUnlisten = null;
let repoWatcherRefreshInFlight = false;
let watcherPending = false;
let watcherPendingMeta = false;
let pendingWatcherRefresh = null;
let watcherVisibilityBound = false;

async function runWatcherRefresh(isMeta) {
  if (repoWatcherRefreshInFlight) {
    watcherPending = true;
    watcherPendingMeta = watcherPendingMeta || isMeta;
    return;
  }
  repoWatcherRefreshInFlight = true;
  let nextMeta = isMeta;
  try {
    while (true) {
      watcherPending = false;
      watcherPendingMeta = false;
      if (!gitState.repoRoot) break;
      if (document.hidden) {
        pendingWatcherRefresh = { full: Boolean(pendingWatcherRefresh?.full || nextMeta) };
        break;
      }
      if (nextMeta) {
        await refreshAllGit({ fromWatcher: true });
      } else {
        await refreshGitStatus({ fromWatcher: true });
      }
      if (!watcherPending) break;
      nextMeta = watcherPendingMeta;
    }
  } catch {
    // Ignore transient refresh errors during external git operations
  } finally {
    repoWatcherRefreshInFlight = false;
  }
}

function flushPendingWatcherRefresh() {
  if (document.hidden || !pendingWatcherRefresh) return;
  const { full } = pendingWatcherRefresh;
  pendingWatcherRefresh = null;
  if (!gitState.repoRoot) return;
  runWatcherRefresh(full);
}

function ensureRepoWatcherListener() {
  if (repoWatcherListenerBound || repoWatcherBinding) return;
  const tauriListen = window.__TAURI__?.event?.listen;
  if (!tauriListen) return;
  repoWatcherBinding = true;

  if (!watcherVisibilityBound) {
    watcherVisibilityBound = true;
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) flushPendingWatcherRefresh();
    });
    window.addEventListener('focus', flushPendingWatcherRefresh);
    window.addEventListener('beforeunload', () => {
      if (repoWatcherUnlisten) {
        try { repoWatcherUnlisten(); } catch {}
        repoWatcherUnlisten = null;
      }
    });
  }

  Promise.resolve(
    tauriListen('repo-fs-changed', (event) => {
      const payload = event?.payload;
      if (!payload || !gitState.repoRoot || payload.repoPath !== gitState.repoRoot) return;
      if (Date.now() - getLastRefreshCompletedAt() < WATCHER_SUPPRESS_MS) return;
      const isMeta = Boolean(payload.gitMetaChanged);
      if (document.hidden) {
        pendingWatcherRefresh = { full: Boolean(pendingWatcherRefresh?.full || isMeta) };
        return;
      }
      runWatcherRefresh(isMeta);
    })
  )
    .then((unlisten) => {
      repoWatcherUnlisten = typeof unlisten === 'function' ? unlisten : null;
      repoWatcherListenerBound = true;
    })
    .catch(() => {
      repoWatcherListenerBound = false;
    })
    .finally(() => {
      repoWatcherBinding = false;
    });
}

function resetGitViewState() {
  bumpRefreshGeneration();
  pendingWatcherRefresh = null;
  watcherPending = false;
  watcherPendingMeta = false;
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

  if (typeof updatePrBadge === 'function') updatePrBadge(null);
  if (typeof closePrModal === 'function') closePrModal();
}

async function syncActiveRepoView() {
  ensureRepoWatcherListener();
  const active = getActiveRepo();
  if (!active) {
    resetGitViewState();
    el.welcomeView.style.display = 'flex';
    el.gitView.classList.remove('active');
    invoke('unwatch_repo').catch(() => {});
    return;
  }
  el.welcomeView.style.display = 'none';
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
