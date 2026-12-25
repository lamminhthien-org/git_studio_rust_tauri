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
