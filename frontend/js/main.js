import { invoke, parseRustError, showToast } from './utils.js';
import { appState, gitState } from './state.js';
import { applyTheme } from './theme.js';
import { applyAppState, applyRepoRailCollapsed, renderRail, syncActiveRepoView } from './rail.js';
import { openPrStandalone } from './pull-requests.js';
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
import { openExploreStandalone } from './gh-explore.js';

// ---- Boot ----
const urlParams = new URLSearchParams(window.location.search);
const standaloneWindow = urlParams.get('window');
if (standaloneWindow === 'pr') {
  document.body.classList.add('pr-standalone-window');
} else if (standaloneWindow === 'explore') {
  document.body.classList.add('explore-standalone-window');
}

applyTheme(appState.theme, { persist: false });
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
    await syncActiveRepoView();
  } catch (err) {
    showToast('Init error: ' + parseRustError(err).message);
  }
})();
