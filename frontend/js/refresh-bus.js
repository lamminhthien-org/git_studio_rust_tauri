/**
 * @module refresh-bus
 * Lightweight callback bus used to trigger a full Git workspace refresh without
 * introducing circular ES module imports between leaf UI modules and `stashes-sync.js`.
 *
 * @example
 * // In stashes-sync.js (provider):
 * registerRefreshAllGit(refreshAllGitImpl);
 *
 * // In any leaf module (consumer):
 * await refreshAllGit();
 */
let refreshAllGitImpl = null;

/**
 * Registers the concrete `refreshAllGit` implementation.
 * @param {Function|null} fn - Async refresh function, or `null` to clear.
 */
function registerRefreshAllGit(fn) {
  refreshAllGitImpl = typeof fn === 'function' ? fn : null;
}

/**
 * Invokes the registered `refreshAllGit` handler if present.
 * @param {...*} args - Arguments forwarded to the registered handler.
 * @returns {Promise<*>} Resolves when the refresh finishes (or immediately if unregistered).
 */
function triggerRefreshAllGit(...args) {
  if (typeof refreshAllGitImpl === 'function') {
    return refreshAllGitImpl(...args);
  }
  return Promise.resolve();
}

export {
  registerRefreshAllGit,
  triggerRefreshAllGit,
  triggerRefreshAllGit as refreshAllGit,
};
