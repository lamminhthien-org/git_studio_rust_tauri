import { escapeHtml, invoke, parseRustError, showToast } from './utils.js';
import { getActiveRepo, gitState } from './state.js';
import { el } from './dom.js';
import { withLoading } from './repository.js';
import { renderUnifiedDiff } from './diff.js';
import { renderChangesList, renderCredentialsBanner, renderInProgressBanner, updatePushButtons } from './changes.js';
import { refreshGitBranches } from './branches-commits.js';
import { refreshGitCommits } from './history-actions.js';
import { closeConflictModal, openConflictModal, refreshConflictModal } from './conflicts.js';
import { pollBranchCi } from './ci.js';
import { refreshGitWorktrees } from './worktrees.js';
import { loadTags } from './tags.js';
import { registerRefreshAllGit } from './refresh-bus.js';

let refreshGeneration = 0;
let lastRefreshCompletedAt = 0;
let refreshAllInFlight = null;
let refreshAllPending = false;
let refreshAllPendingFromWatcher = true;
const dirtyTabs = { history: false, stashes: false };

function bumpRefreshGeneration() {
  refreshGeneration += 1;
  dirtyTabs.history = false;
  dirtyTabs.stashes = false;
  return refreshGeneration;
}

function getLastRefreshCompletedAt() {
  return lastRefreshCompletedAt;
}

// ---- Stashes ----
async function refreshGitStashes() {
  const reqRepo = gitState.repoRoot;
  if (!reqRepo) return;
  const gen = refreshGeneration;
  const stashes = await invoke('git_stashes', { repoPath: reqRepo });
  if (gen !== refreshGeneration || gitState.repoRoot !== reqRepo) return;

  el.stashesCount.textContent = stashes.length ? '(' + stashes.length + ')' : '';
  el.stashesList.innerHTML = '';

  if (!stashes.length) {
    el.stashesList.innerHTML = '<div class="git-empty">No stashes saved.</div>';
    return;
  }

  const frag = document.createDocumentFragment();
  stashes.forEach((s) => {
    const row = document.createElement('div');
    row.className = 'git-item' + (gitState.selectedStashRef === s.ref ? ' active' : '');
    row.style.flexDirection = 'column';
    row.style.alignItems = 'stretch';
    row.innerHTML =
      '<div style="display:flex;align-items:center;justify-content:space-between;gap:6px">' +
        '<span class="git-item-name" style="font-weight:600"></span>' +
        '<span style="font-size:10.5px;color:var(--muted)">' + escapeHtml(s.ref) + '</span>' +
      '</div>' +
      '<div style="display:flex;align-items:center;justify-content:space-between;gap:4px;margin-top:4px">' +
        '<span style="font-size:11px;color:var(--muted)">' + escapeHtml(s.relativeDate) + '</span>' +
        '<div style="display:flex;gap:4px">' +
          '<button class="git-btn git-btn-sm rename-btn" title="Set stash name">Rename</button>' +
          '<button class="git-btn git-btn-sm apply-btn">Apply</button>' +
          '<button class="git-btn git-btn-sm pop-btn">Pop</button>' +
          '<button class="git-btn git-btn-danger git-btn-sm drop-btn">Drop</button>' +
        '</div>' +
      '</div>';
    row.querySelector('.git-item-name').textContent = s.message;
    const renameBtn = row.querySelector('.rename-btn');
    const applyBtn = row.querySelector('.apply-btn');
    const popBtn = row.querySelector('.pop-btn');
    const dropBtn = row.querySelector('.drop-btn');
    const rowBtns = [renameBtn, applyBtn, popBtn, dropBtn];
    renameBtn.onclick = (e) => { e.stopPropagation(); openRenameStashModal(s.ref, s.message); };
    applyBtn.onclick = (e) => { e.stopPropagation(); withLoading(rowBtns, () => runStashAction('apply', s.ref)); };
    popBtn.onclick = (e) => { e.stopPropagation(); withLoading(rowBtns, () => runStashAction('pop', s.ref)); };
    dropBtn.onclick = (e) => { e.stopPropagation(); withLoading(rowBtns, () => runStashAction('drop', s.ref)); };
    row.onclick = () => selectStash(s.ref);
    frag.appendChild(row);
  });
  el.stashesList.appendChild(frag);
}

async function selectStash(ref) {
  const reqRepo = gitState.repoRoot;
  const gen = refreshGeneration;
  gitState.selectedStashRef = ref;
  el.stashDiffHead.textContent = ref;
  el.stashDiffBody.innerHTML = '<div class="git-empty">Loading stash diff...</div>';
  try {
    const diff = await invoke('git_stash_diff', { repoPath: reqRepo, stashRef: ref });
    if (gen !== refreshGeneration || gitState.repoRoot !== reqRepo || gitState.selectedStashRef !== ref) return;
    renderUnifiedDiff(el.stashDiffBody, diff);
  } catch (err) {
    if (gen !== refreshGeneration || gitState.repoRoot !== reqRepo || gitState.selectedStashRef !== ref) return;
    el.stashDiffBody.innerHTML = '<div class="git-empty error">' + escapeHtml(parseRustError(err).message) + '</div>';
  }
}

let renameStashTarget = '';

function openCreateStashModal(defaults = {}) {
  if (!gitState.repoRoot) return;
  const includeAll = Boolean(defaults.includeAll);
  const includeUntracked = includeAll ? true : (defaults.includeUntracked !== undefined ? Boolean(defaults.includeUntracked) : true);
  el.createStashMessage.value = defaults.message || '';
  el.createStashAll.checked = includeAll;
  el.createStashUntracked.checked = includeUntracked;
  el.createStashUntracked.disabled = includeAll;
  el.createStashError.style.display = 'none';
  el.createStashError.textContent = '';
  el.createStashConfirmBtn.disabled = false;
  el.createStashConfirmBtn.textContent = 'Create Stash';
  el.createStashModal.classList.add('open');
  setTimeout(() => {
    el.createStashMessage.focus();
    el.createStashMessage.select();
  }, 0);
}

function closeCreateStashModal() {
  el.createStashModal.classList.remove('open');
  el.createStashConfirmBtn.disabled = false;
  el.createStashConfirmBtn.textContent = 'Create Stash';
}

function openRenameStashModal(stashRef, currentMessage = '') {
  if (!gitState.repoRoot || !stashRef) return;
  renameStashTarget = stashRef;
  el.renameStashMessage.innerHTML = 'Set a new name for stash <strong>' + escapeHtml(stashRef) + '</strong>:';
  el.renameStashInput.value = currentMessage || '';
  el.renameStashError.style.display = 'none';
  el.renameStashError.textContent = '';
  el.renameStashConfirmBtn.disabled = false;
  el.renameStashConfirmBtn.textContent = 'Save Name';
  el.renameStashModal.classList.add('open');
  setTimeout(() => {
    el.renameStashInput.focus();
    el.renameStashInput.select();
  }, 0);
}

function closeRenameStashModal() {
  el.renameStashModal.classList.remove('open');
  el.renameStashConfirmBtn.disabled = false;
  el.renameStashConfirmBtn.textContent = 'Save Name';
}

function getRenameStashTarget() {
  return renameStashTarget;
}

async function runStashAction(action, stashRef, overrides = {}) {
  try {
    const message = overrides.message !== undefined ? overrides.message : el.stashMessage.value;
    const includeUntracked = overrides.includeUntracked !== undefined ? overrides.includeUntracked : el.stashUntracked.checked;
    const includeAll = overrides.includeAll !== undefined ? overrides.includeAll : el.stashAll.checked;
    await invoke('git_stash_action', {
      repoPath: gitState.repoRoot,
      action,
      stashRef,
      message,
      includeUntracked,
      includeAll,
    });
    if (action === 'push' && overrides.message === undefined) el.stashMessage.value = '';
    await refreshAllGit();
    showToast(overrides.toast || ('Stash ' + action + ' completed'));
  } catch (err) {
    showToast('Stash error: ' + parseRustError(err).message);
  }
}

async function runCherryPickAction({ shas = [], targetBranch = '', action = 'pick' }) {
  try {
    const res = await invoke('git_cherry_pick', {
      repoPath: gitState.repoRoot,
      shas,
      targetBranch,
      action,
    });
    if (gitState.conflictModal.open) closeConflictModal();
    gitState.selectedCommitShas = [];
    gitState.commitSelectionAnchor = -1;
    await refreshAllGit();
    if (action === 'abort') showToast('Cherry-pick aborted');
    else if (res && res.targetBranch) showToast('Copied ' + (res.count || 1) + ' commit(s) to ' + res.targetBranch);
    else showToast('Cherry-pick completed');
  } catch (err) {
    const parsed = parseRustError(err);
    await refreshGitStatus();
    if (parsed.hasConflicts) {
      showToast('Cherry-pick hit conflicts — resolve them in the popup');
      if (gitState.conflictModal.open) await refreshConflictModal('cherry-pick');
      else await openConflictModal('cherry-pick');
    } else {
      showToast('Cherry-pick issue: ' + parsed.message);
    }
  }
}

async function runMergeAction(action, sourceBranch = '') {
  try {
    await invoke('git_merge', { repoPath: gitState.repoRoot, sourceBranch, action });
    if (el.mergePanel) el.mergePanel.classList.remove('visible');
    if (gitState.conflictModal.open) closeConflictModal();
    await refreshAllGit();
    showToast(action === 'abort' ? 'Merge aborted' : 'Merged ' + sourceBranch);
  } catch (err) {
    const parsed = parseRustError(err);
    await refreshGitStatus();
    if (parsed.hasConflicts) {
      showToast('Merge hit conflicts — resolve them in the popup');
      if (gitState.conflictModal.open) await refreshConflictModal('merge');
      else await openConflictModal('merge');
    } else {
      showToast('Merge issue: ' + parsed.message);
    }
  }
}

async function runRebaseAction(action, targetBranch = '') {
  try {
    await invoke('git_rebase', { repoPath: gitState.repoRoot, targetBranch, action });
    el.rebasePanel.classList.remove('visible');
    if (gitState.conflictModal.open) closeConflictModal();
    await refreshAllGit();
    showToast('Rebase ' + action + ' completed');
  } catch (err) {
    const parsed = parseRustError(err);
    await refreshGitStatus();
    if (parsed.hasConflicts) {
      showToast('Rebase hit conflicts — resolve them in the popup');
      if (gitState.conflictModal.open) await refreshConflictModal('rebase');
      else await openConflictModal('rebase');
    } else {
      showToast('Rebase issue: ' + parsed.message);
    }
  }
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
