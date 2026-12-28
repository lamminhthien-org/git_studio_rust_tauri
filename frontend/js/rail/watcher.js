import { gitState } from '../state.js';
import { getLastRefreshCompletedAt, refreshAllGit, refreshGitStatus } from '../stashes-sync.js';

const WATCHER_SUPPRESS_MS = 600;
let repoWatcherListenerBound = false;
let repoWatcherBinding = false;
let repoWatcherUnlisten = null;
let repoWatcherRefreshInFlight = false;
let watcherPending = false;
let watcherPendingMeta = false;
let pendingWatcherRefresh = null;
let watcherVisibilityBound = false;

export function resetWatcherState() {
  pendingWatcherRefresh = null;
  watcherPending = false;
  watcherPendingMeta = false;
}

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

export function ensureRepoWatcherListener() {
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
