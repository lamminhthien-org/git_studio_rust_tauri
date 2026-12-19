let refreshAllGitImpl = null;

function registerRefreshAllGit(fn) {
  refreshAllGitImpl = typeof fn === 'function' ? fn : null;
}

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
