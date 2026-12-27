import { invoke, parseRustError, showToast } from './utils.js';
import { appState, gitState } from './state.js';
import { applyTheme } from './theme.js';
import { applyAppState, applyRepoRailCollapsed, renderRail, syncActiveRepoView } from './rail.js';
import { openPrInTab, openPrStandalone } from './pull-requests.js';
import { isFeatureEnabled } from './feature-flags.js';
import { getActiveTab, initTabs, openRepoTab, tabsState } from './tabs.js';
import './dom.js';
import './repository.js';
import './accounts.js';
import './clone.js';
import './diff.js';
import './changes.js';
import './branches-commits.js';
import './history-actions.js';
import './cherry-pick.js';
import './conflicts.js';
import './stashes-sync.js';
import './searchable-select.js';
import './events.js';
import './ci.js';
import { initSearchHandlers } from './search.js';
import { initColumnResizers } from './resizer.js';
import { openExploreStandalone } from './gh-explore.js';
import { initAutoUpdater } from './updater.js';
import { initTagsUI } from './tags.js';
import { initHistorySearch } from './history-search.js';
import { initBlameModal, openBlameModal } from './blame.js';
import { initCommandPalette, openCommandPalette } from './command-palette.js';
import { initReflogModal, openReflogModal } from './reflog.js';
import { renderCommitRows } from './branches-commits.js';
import { refreshAllGit, switchGitTab } from './stashes-sync.js';

// ---- Boot ----
const urlParams = new URLSearchParams(window.location.search);
const standaloneWindow = urlParams.get('window');
if (standaloneWindow === 'pr') {
  document.body.classList.add('pr-standalone-window');
} else if (standaloneWindow === 'explore') {
  document.body.classList.add('explore-standalone-window');
}

applyTheme(appState.theme, { persist: false });
initSearchHandlers();
initColumnResizers();
initTagsUI();
initBlameModal();
initReflogModal({
  onRecovered: () => refreshAllGit().catch(() => {}),
});
initHistorySearch({
  onResults: (commits) => {
    gitState.commits = Array.isArray(commits) ? commits : [];
    renderCommitRows(gitState.commits);
  },
  onClear: () => {
    if (gitState.repoRoot) {
      refreshAllGit().catch(() => {});
    }
  },
});
initCommandPalette(() => [
  { id: 'tab-changes', category: 'Navigation', title: 'Switch to Changes Tab', shortcut: '⌘1', run: () => switchGitTab('changes') },
  { id: 'tab-history', category: 'Navigation', title: 'Switch to History Tab', shortcut: '⌘2', run: () => switchGitTab('history') },
  { id: 'tab-stashes', category: 'Navigation', title: 'Switch to Stashes Tab', shortcut: '⌘3', run: () => switchGitTab('stashes') },
  { id: 'tab-tags', category: 'Navigation', title: 'Switch to Tags Tab', run: () => switchGitTab('tags') },
  { id: 'tab-worktrees', category: 'Navigation', title: 'Switch to Worktrees Tab', run: () => switchGitTab('worktrees') },
  { id: 'tab-search', category: 'Navigation', title: 'Switch to Search Tab', run: () => switchGitTab('search') },
  { id: 'git-fetch', category: 'Git', title: 'Fetch All Remotes', keywords: ['sync', 'remote'], run: () => document.getElementById('gitFetchBtn')?.click() },
  { id: 'git-pull', category: 'Git', title: 'Pull Current Branch', keywords: ['sync', 'remote'], run: () => document.getElementById('gitPullBtn')?.click() },
  { id: 'git-push', category: 'Git', title: 'Push Current Branch', keywords: ['sync', 'remote'], run: () => document.getElementById('gitPushHeaderBtn')?.click() },
  { id: 'git-new-branch', category: 'Branch', title: 'Create New Branch', keywords: ['branch'], run: () => document.getElementById('gitNewBranchBtn')?.click() },
  { id: 'git-reflog', category: 'Recovery', title: 'Open Git Reflog & Recovery', keywords: ['undo', 'recover', 'lost'], run: () => openReflogModal() },
  { id: 'git-blame', category: 'Inspect', title: 'Git Blame Current File', keywords: ['annotate', 'author'], run: () => {
    if (gitState.selectedFile?.path) openBlameModal(gitState.selectedFile.path, 'blame');
    else showToast('Select a file in Changes first.');
  } },
  { id: 'git-file-history', category: 'Inspect', title: 'File History for Current File', keywords: ['log', 'follow'], run: () => {
    if (gitState.selectedFile?.path) openBlameModal(gitState.selectedFile.path, 'history');
    else showToast('Select a file in Changes first.');
  } },
  { id: 'open-pr', category: 'GitHub', title: 'Open Pull Requests', keywords: ['pr', 'review'], run: () => document.getElementById('gitPrOpenBtn')?.click() },
  { id: 'open-theme', category: 'Preferences', title: 'Change Appearance & Theme', keywords: ['dark', 'light', 'color'], run: () => document.getElementById('openThemeModalBtn')?.click() },
  { id: 'open-settings', category: 'Preferences', title: 'Open Repository Settings', keywords: ['config', 'remote', 'gitignore'], run: () => document.getElementById('gitRepoSettingsBtn')?.click() },
]);

const openCmdPaletteBtn = document.getElementById('openCommandPaletteBtn');
if (openCmdPaletteBtn) openCmdPaletteBtn.onclick = () => openCommandPalette();
const openReflogBtn = document.getElementById('gitReflogOpenBtn');
if (openReflogBtn) openReflogBtn.onclick = () => openReflogModal();
const changesBlameBtn = document.getElementById('gitChangesBlameBtn');
if (changesBlameBtn) {
  changesBlameBtn.onclick = () => {
    if (!gitState.selectedFile?.path) {
      showToast('Select a file first to view Git Blame.');
      return;
    }
    openBlameModal(gitState.selectedFile.path, 'blame');
  };
}
const changesFileHistoryBtn = document.getElementById('gitChangesFileHistoryBtn');
if (changesFileHistoryBtn) {
  changesFileHistoryBtn.onclick = () => {
    if (!gitState.selectedFile?.path) {
      showToast('Select a file first to view File History.');
      return;
    }
    openBlameModal(gitState.selectedFile.path, 'history');
  };
}
(async function init() {
  try {
    const state = await invoke('get_app_state');
    applyAppState(state);
    if (standaloneWindow === 'pr') {
      const repoPath = urlParams.get('repoPath');
      if (repoPath) gitState.repoRoot = repoPath;
      const prNumRaw = urlParams.get('prNumber');
      const prNumber = prNumRaw ? Number(prNumRaw) : null;
      openPrStandalone(Number.isFinite(prNumber) && prNumber > 0 ? prNumber : null);
      return;
    }
    if (standaloneWindow === 'explore') {
      openExploreStandalone();
      return;
    }
    if (standaloneWindow === 'repo') {
      applyRepoRailCollapsed(true);
      const repoId = urlParams.get('repoId');
      if (repoId && appState.repositories.some((r) => r.id === repoId)) {
        appState.activeRepoId = repoId;
        renderRail();
      }
    }
    initTabs({
      persist: standaloneWindow !== 'repo',
      onActivateRepo: async (repoId) => {
        const prTabView = document.getElementById('prTabView');
        if (prTabView) prTabView.style.display = 'none';
        if (appState.activeRepoId !== repoId) {
          const updated = await invoke('set_active_repository', { repoId });
          applyAppState(updated);
        }
        await syncActiveRepoView();
      },
      onActivatePr: async (repoId, prNumber) => {
        if (appState.activeRepoId !== repoId) {
          const updated = await invoke('set_active_repository', { repoId });
          applyAppState(updated);
        }
        const welcomeView = document.getElementById('welcomeView');
        const gitStudioView = document.getElementById('gitStudioView');
        const prTabView = document.getElementById('prTabView');
        if (welcomeView) welcomeView.style.display = 'none';
        if (gitStudioView) gitStudioView.style.display = 'none';
        if (prTabView) prTabView.style.display = 'flex';
        await openPrInTab(prNumber);
      },
      onPopoutRepo: async (repoId) => {
        const repo = appState.repositories.find((r) => r.id === repoId);
        if (!repo) return;
        await invoke('open_repo_window', { repoId: repo.id, repoName: repo.name });
      },
      onPopoutPr: async (repoId, prNumber) => {
        const repo = appState.repositories.find((r) => r.id === repoId);
        if (!repo) return;
        await invoke('open_pr_window', { repoPath: repo.path, repoName: repo.name, prNumber });
      },
      onAllClosed: async () => {
        const prTabView = document.getElementById('prTabView');
        if (prTabView) prTabView.style.display = 'none';
        await syncActiveRepoView();
      },
    });
    if (isFeatureEnabled('tabs')) {
      const activeTab = getActiveTab();
      if (activeTab && activeTab.type === 'pr') {
        const prTabView = document.getElementById('prTabView');
        const welcomeView = document.getElementById('welcomeView');
        const gitStudioView = document.getElementById('gitStudioView');
        if (welcomeView) welcomeView.style.display = 'none';
        if (gitStudioView) gitStudioView.style.display = 'none';
        if (prTabView) prTabView.style.display = 'flex';
        if (appState.activeRepoId !== activeTab.repoId && appState.repositories.some((r) => r.id === activeTab.repoId)) {
          const updated = await invoke('set_active_repository', { repoId: activeTab.repoId });
          applyAppState(updated);
        }
        await openPrInTab(activeTab.prNumber);
      } else {
        await syncActiveRepoView();
        const activeRepo = appState.repositories.find((r) => r.id === appState.activeRepoId);
        if (activeRepo && tabsState.tabs.length === 0) {
          await openRepoTab(activeRepo);
        }
      }
    } else {
      await syncActiveRepoView();
    }
    initAutoUpdater();
    const tauriListen = window.__TAURI__?.event?.listen;
    if (tauriListen) {
      Promise.resolve(
        tauriListen('repositories-changed', async (event) => {
          try {
            const saved = event?.payload;
            const prevActiveId = appState.activeRepoId;
            const hadRepo = Boolean(saved?.id && appState.repositories.some((r) => r.id === saved.id));
            const state = await invoke('get_app_state');
            applyAppState(state);
            if (!standaloneWindow && (!hadRepo || prevActiveId !== appState.activeRepoId)) {
              await syncActiveRepoView();
              const activeRepo = appState.repositories.find((r) => r.id === appState.activeRepoId);
              if (activeRepo && isFeatureEnabled('tabs')) {
                await openRepoTab(activeRepo);
              }
            }
          } catch {}
        })
      ).catch(() => {});
    }
  } catch (err) {
    showToast('Init error: ' + parseRustError(err).message);
  }
})();
