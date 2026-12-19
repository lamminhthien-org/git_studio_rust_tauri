import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const withLoadingMock = vi.fn((_btns, fn) => fn());
const renderUnifiedDiffMock = vi.fn();
const renderChangesListMock = vi.fn();
const renderCredentialsBannerMock = vi.fn();
const renderInProgressBannerMock = vi.fn();
const updatePushButtonsMock = vi.fn();
const refreshGitBranchesMock = vi.fn();
const refreshGitCommitsMock = vi.fn();
const closeConflictModalMock = vi.fn();
const openConflictModalMock = vi.fn();
const refreshConflictModalMock = vi.fn();
const pollBranchCiMock = vi.fn();
const refreshGitWorktreesMock = vi.fn();

vi.mock('../js/repository.js', () => ({ withLoading: (...a) => withLoadingMock(...a) }));
vi.mock('../js/diff.js', () => ({ renderUnifiedDiff: (...a) => renderUnifiedDiffMock(...a) }));
vi.mock('../js/changes.js', () => ({
  renderChangesList: (...a) => renderChangesListMock(...a),
  renderCredentialsBanner: (...a) => renderCredentialsBannerMock(...a),
  renderInProgressBanner: (...a) => renderInProgressBannerMock(...a),
  updatePushButtons: (...a) => updatePushButtonsMock(...a),
}));
vi.mock('../js/branches-commits.js', () => ({ refreshGitBranches: (...a) => refreshGitBranchesMock(...a) }));
vi.mock('../js/history-actions.js', () => ({ refreshGitCommits: (...a) => refreshGitCommitsMock(...a) }));
vi.mock('../js/conflicts.js', () => ({
  closeConflictModal: (...a) => closeConflictModalMock(...a),
  openConflictModal: (...a) => openConflictModalMock(...a),
  refreshConflictModal: (...a) => refreshConflictModalMock(...a),
}));
vi.mock('../js/ci.js', () => ({ pollBranchCi: (...a) => pollBranchCiMock(...a) }));
vi.mock('../js/worktrees.js', () => ({ refreshGitWorktrees: (...a) => refreshGitWorktreesMock(...a) }));

function createDom() {
  document.body.innerHTML = `
    <div id="gitStudioView">
      <button data-git-tab="changes"></button>
      <button data-git-tab="history"></button>
      <button data-git-tab="stashes"></button>
      <button data-git-tab="worktrees"></button>
      <button data-git-tab="search"></button>
    </div>
    <div id="gitTabChanges"></div>
    <div id="gitTabHistory"></div>
    <div id="gitTabStashes"></div>
    <div id="gitTabWorktrees"></div>
    <div id="gitTabSearch"></div>
    <input id="repoSearchInput" />
    <span id="gitRepoName"></span>
    <span id="gitRepoPath"></span>
    <div id="gitRebasePanel"></div>
    <span id="gitStashesCount"></span>
    <div id="gitStashesList"></div>
    <div id="gitStashDiffHead"></div>
    <div id="gitStashDiffBody"></div>
    <input id="gitStashMessage" />
    <input id="gitStashUntracked" type="checkbox" />
    <input id="gitStashAll" type="checkbox" />
    <div id="gitCreateStashModal">
      <input id="gitCreateStashMessage" />
      <input id="gitCreateStashUntracked" type="checkbox" />
      <input id="gitCreateStashAll" type="checkbox" />
      <div id="gitCreateStashError"></div>
      <button id="gitCreateStashConfirmBtn"></button>
    </div>
    <div id="gitRenameStashModal">
      <div id="gitRenameStashMessage"></div>
      <input id="gitRenameStashInput" />
      <div id="gitRenameStashError"></div>
      <button id="gitRenameStashConfirmBtn"></button>
    </div>
    <div id="toast"></div>
  `;
}

describe('stashes-sync', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.useFakeTimers();
    withLoadingMock.mockReset().mockImplementation((_btns, fn) => fn());
    renderUnifiedDiffMock.mockReset();
    renderChangesListMock.mockReset();
    renderCredentialsBannerMock.mockReset();
    renderInProgressBannerMock.mockReset();
    updatePushButtonsMock.mockReset();
    refreshGitBranchesMock.mockReset().mockResolvedValue(undefined);
    refreshGitCommitsMock.mockReset().mockResolvedValue(undefined);
    closeConflictModalMock.mockReset();
    openConflictModalMock.mockReset().mockResolvedValue(undefined);
    refreshConflictModalMock.mockReset().mockResolvedValue(undefined);
    pollBranchCiMock.mockReset();
    refreshGitWorktreesMock.mockReset();
    createDom();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('handles create/rename stash modals, runStashAction, and selectStash', async () => {
    const { gitState } = await import('../js/state.js');
    const { el } = await import('../js/dom.js');
    const {
      bumpRefreshGeneration,
      openCreateStashModal,
      closeCreateStashModal,
      openRenameStashModal,
      closeRenameStashModal,
      getRenameStashTarget,
      runStashAction,
      selectStash,
    } = await import('../js/stashes-sync.js');

    // Guards when repoRoot is empty
    openCreateStashModal();
    openRenameStashModal('stash@{0}');
    expect(el.createStashModal.classList.contains('open')).toBe(false);
    expect(el.renameStashModal.classList.contains('open')).toBe(false);

    gitState.repoRoot = '/repo';

    openCreateStashModal({ message: 'WIP', includeAll: true });
    vi.advanceTimersByTime(5);
    expect(el.createStashUntracked.disabled).toBe(true);
    closeCreateStashModal();

    openCreateStashModal();
    expect(el.createStashUntracked.checked).toBe(true);
    openCreateStashModal({ includeUntracked: false });
    expect(el.createStashUntracked.checked).toBe(false);

    openRenameStashModal(''); // empty ref guard
    openRenameStashModal('stash@{0}');
    openRenameStashModal('stash@{0}', 'old msg');
    vi.advanceTimersByTime(5);
    expect(getRenameStashTarget()).toBe('stash@{0}');
    closeRenameStashModal();

    // runStashAction push (clears input) + overrides + error
    el.stashMessage.value = 'my stash';
    window.__TAURI__.core.invoke.mockResolvedValueOnce(undefined);
    await runStashAction('push', '');
    expect(el.stashMessage.value).toBe('');

    window.__TAURI__.core.invoke.mockResolvedValueOnce(undefined);
    await runStashAction('apply', 'stash@{0}', { message: 'm', includeUntracked: true, includeAll: false, toast: 'Applied!' });

    window.__TAURI__.core.invoke.mockRejectedValueOnce(new Error('stash fail'));
    await runStashAction('drop', 'stash@{0}');

    // selectStash success, error, stale success, stale error
    window.__TAURI__.core.invoke.mockResolvedValueOnce('diff');
    await selectStash('stash@{0}');
    expect(renderUnifiedDiffMock).toHaveBeenCalledWith(el.stashDiffBody, 'diff');

    window.__TAURI__.core.invoke.mockRejectedValueOnce(new Error('diff fail'));
    await selectStash('stash@{0}');
    expect(el.stashDiffBody.textContent).toContain('diff fail');

    let resStale;
    window.__TAURI__.core.invoke.mockReturnValueOnce(new Promise((r) => { resStale = r; }));
    const pStale = selectStash('stash@{1}');
    bumpRefreshGeneration();
    resStale('ignored');
    await pStale;

    let rejStale;
    window.__TAURI__.core.invoke.mockReturnValueOnce(new Promise((_, rej) => { rejStale = rej; }));
    const pStaleErr = selectStash('stash@{2}');
    bumpRefreshGeneration();
    rejStale(new Error('ignored err'));
    await pStaleErr;
  });

  it('handles runCherryPickAction and runRebaseAction across success, conflict, and error paths', async () => {
    const { gitState } = await import('../js/state.js');
    const { runCherryPickAction, runRebaseAction } = await import('../js/stashes-sync.js');

    gitState.repoRoot = '/repo';

    // Cherry-pick: abort with open modal, targetBranch result, plain result
    gitState.conflictModal.open = true;
    window.__TAURI__.core.invoke.mockResolvedValueOnce({});
    await runCherryPickAction({ action: 'abort' });
    expect(closeConflictModalMock).toHaveBeenCalledTimes(1);

    gitState.conflictModal.open = false;
    window.__TAURI__.core.invoke.mockResolvedValueOnce({ targetBranch: 'main' });
    await runCherryPickAction({ shas: ['a'], targetBranch: 'main' });

    window.__TAURI__.core.invoke.mockResolvedValueOnce({});
    await runCherryPickAction({ action: 'continue' });

    // Cherry-pick: conflicts (closed & open) and generic error
    window.__TAURI__.core.invoke.mockRejectedValueOnce(JSON.stringify({ message: 'conflict', hasConflicts: true }));
    await runCherryPickAction({ shas: ['a'] });
    expect(openConflictModalMock).toHaveBeenCalledWith('cherry-pick');

    gitState.conflictModal.open = true;
    window.__TAURI__.core.invoke.mockRejectedValueOnce(JSON.stringify({ message: 'conflict', hasConflicts: true }));
    await runCherryPickAction({ shas: ['a'] });
    expect(refreshConflictModalMock).toHaveBeenCalledWith('cherry-pick');

    window.__TAURI__.core.invoke.mockRejectedValueOnce(new Error('cp error'));
    await runCherryPickAction({ shas: ['a'] });

    // Rebase: success (modal open & closed), conflicts (modal closed & open), generic error
    gitState.conflictModal.open = true;
    window.__TAURI__.core.invoke.mockResolvedValueOnce(undefined);
    await runRebaseAction('start', 'main');
    expect(closeConflictModalMock).toHaveBeenCalledTimes(2);

    gitState.conflictModal.open = false;
    window.__TAURI__.core.invoke.mockResolvedValueOnce(undefined);
    await runRebaseAction('start', 'main');

    gitState.conflictModal.open = false;
    window.__TAURI__.core.invoke.mockRejectedValueOnce(JSON.stringify({ message: 'conflict', hasConflicts: true }));
    await runRebaseAction('start', 'main');
    expect(openConflictModalMock).toHaveBeenCalledWith('rebase');

    gitState.conflictModal.open = true;
    window.__TAURI__.core.invoke.mockRejectedValueOnce(JSON.stringify({ message: 'conflict', hasConflicts: true }));
    await runRebaseAction('continue');
    expect(refreshConflictModalMock).toHaveBeenCalledWith('rebase');

    window.__TAURI__.core.invoke.mockRejectedValueOnce(new Error('rebase error'));
    await runRebaseAction('abort');
  });

  it('refreshes status, all git state (including coalescing), stashes list, and switches tabs', async () => {
    const { appState, gitState } = await import('../js/state.js');
    const { el } = await import('../js/dom.js');
    const {
      bumpRefreshGeneration,
      getLastRefreshCompletedAt,
      refreshGitStatus,
      refreshAllGit,
      switchGitTab,
    } = await import('../js/stashes-sync.js');

    // No active repo -> no-op
    await refreshGitStatus();
    await refreshAllGit();

    appState.repositories = [{ id: 'r1', name: 'Repo', path: '/repo', accountId: null }];
    appState.activeRepoId = 'r1';

    const statusPayload = {
      repoRoot: '/repo',
      status: { staged: [], unstaged: [] },
      credentials: { userName: 'A' },
    };

    // refreshGitStatus fromWatcher: true vs false, plus stale gen
    window.__TAURI__.core.invoke.mockResolvedValueOnce(statusPayload);
    await refreshGitStatus({ fromWatcher: true });
    expect(getLastRefreshCompletedAt()).toBe(0);

    let resStatus;
    window.__TAURI__.core.invoke.mockReturnValueOnce(new Promise((r) => { resStatus = r; }));
    const pStatus = refreshGitStatus();
    bumpRefreshGeneration();
    resStatus(statusPayload);
    await pStatus;

    // refreshAllGit on 'changes' tab (marks history & stashes dirty) + coalesced calls (watcher & non-watcher)
    gitState.repoRoot = '';
    gitState.activeTab = 'changes';
    window.__TAURI__.core.invoke.mockResolvedValue(statusPayload);
    const pAll1 = refreshAllGit({ fromWatcher: true });
    const pAll2 = refreshAllGit({ fromWatcher: true });
    const pAll3 = refreshAllGit({ fromWatcher: false });
    expect(pAll1).toBe(pAll2);
    expect(pAll1).toBe(pAll3);
    await pAll1;
    expect(getLastRefreshCompletedAt()).toBeGreaterThan(0);
    expect(pollBranchCiMock).toHaveBeenCalled();

    // switchGitTab to history (dirty -> refreshGitCommits error path)
    refreshGitCommitsMock.mockRejectedValueOnce(new Error('hist err'));
    switchGitTab('history');
    await Promise.resolve();

    // switchGitTab to stashes (dirty -> refreshGitStashes empty, then populated with button clicks)
    window.__TAURI__.core.invoke.mockResolvedValueOnce([]);
    switchGitTab('stashes');
    await Promise.resolve();
    expect(el.stashesList.textContent).toContain('No stashes saved.');

    // refreshAllGit on 'stashes' tab with populated stashes
    gitState.selectedStashRef = 'stash@{0}';
    window.__TAURI__.core.invoke
      .mockResolvedValueOnce(statusPayload)
      .mockResolvedValueOnce([
        { ref: 'stash@{0}', message: 'WIP 0', relativeDate: '1m' },
        { ref: 'stash@{1}', message: 'WIP 1', relativeDate: '2m' },
      ]);
    await refreshAllGit();
    const rows = el.stashesList.querySelectorAll('.git-item');
    expect(rows.length).toBe(2);
    expect(rows[0].classList.contains('active')).toBe(true);

    // Click rename, apply, pop, drop, and row
    rows[0].querySelector('.rename-btn').click();
    expect(el.renameStashModal.classList.contains('open')).toBe(true);
    window.__TAURI__.core.invoke.mockImplementation((cmd) => {
      if (cmd === 'git_status_and_creds') return Promise.resolve(statusPayload);
      if (cmd === 'git_stashes') return Promise.resolve([]);
      return Promise.resolve('');
    });
    rows[0].querySelector('.apply-btn').click();
    rows[0].querySelector('.pop-btn').click();
    rows[0].querySelector('.drop-btn').click();
    rows[1].click();
    await Promise.resolve();

    // switchGitTab to worktrees, search, changes, and stashes error + stale refreshAllGit
    switchGitTab('worktrees');
    expect(refreshGitWorktreesMock).toHaveBeenCalledTimes(1);
    switchGitTab('search');
    vi.advanceTimersByTime(5);
    switchGitTab('changes');

    // Missing optional tabWorktrees/tabSearch/repoSearchInput
    const savedWT = el.tabWorktrees;
    const savedSearch = el.tabSearch;
    const savedInput = el.repoSearchInput;
    el.tabWorktrees = null;
    el.tabSearch = null;
    el.repoSearchInput = null;
    switchGitTab('search');
    el.tabWorktrees = savedWT;
    el.tabSearch = savedSearch;
    el.repoSearchInput = savedInput;

    // refreshAllGit on 'history' tab -> marks stashes dirty, then switchGitTab('stashes') rejects
    gitState.activeTab = 'history';
    window.__TAURI__.core.invoke.mockResolvedValueOnce(statusPayload);
    await refreshAllGit();
    expect(refreshGitCommitsMock).toHaveBeenCalled();

    window.__TAURI__.core.invoke.mockRejectedValueOnce(new Error('stashes err'));
    switchGitTab('stashes');
    await Promise.resolve();

    // Stale refreshAllGit after first Promise.all (line 251)
    let resBranch;
    refreshGitBranchesMock.mockReturnValueOnce(new Promise((r) => { resBranch = r; }));
    window.__TAURI__.core.invoke.mockResolvedValueOnce(statusPayload);
    const pStaleAll1 = refreshAllGit();
    bumpRefreshGeneration();
    resBranch();
    await pStaleAll1;

    // Stale refreshAllGit after tabTasks (line 269) & stale refreshGitStashes (line 37)
    gitState.activeTab = 'stashes';
    let resStashes;
    window.__TAURI__.core.invoke.mockImplementation((cmd) => {
      if (cmd === 'git_status_and_creds') return Promise.resolve(statusPayload);
      if (cmd === 'git_stashes') {
        return new Promise((r) => {
          resStashes = r;
          bumpRefreshGeneration();
        });
      }
      return Promise.resolve([]);
    });
    const pStaleAll2 = refreshAllGit();
    await vi.waitFor(() => expect(resStashes).toBeDefined());
    resStashes([]);
    await pStaleAll2;

    // refreshGitStashes with empty repoRoot (line 34)
    gitState.repoRoot = '';
    gitState.activeTab = 'stashes';
    window.__TAURI__.core.invoke.mockImplementation((cmd) => {
      if (cmd === 'git_status_and_creds') {
        return Promise.resolve({ repoRoot: '', status: { staged: [], unstaged: [] }, credentials: null });
      }
      return Promise.resolve([]);
    });
    await refreshAllGit();
  });

  it('handles runMergeAction across success, conflict, and error paths', async () => {
    const { gitState } = await import('../js/state.js');
    const { runMergeAction } = await import('../js/stashes-sync.js');
    const { el } = await import('../js/dom.js');
    const mergePanel = document.createElement('div');
    mergePanel.className = 'visible';
    el.mergePanel = mergePanel;
    gitState.repoRoot = '/repo';

    gitState.conflictModal.open = true;
    window.__TAURI__.core.invoke.mockResolvedValueOnce(undefined);
    await runMergeAction('abort');
    expect(closeConflictModalMock).toHaveBeenCalled();

    gitState.conflictModal.open = false;
    window.__TAURI__.core.invoke.mockResolvedValueOnce(undefined);
    await runMergeAction('start', 'dev');
    expect(document.getElementById('toast').textContent).toBe('Merged dev');

    window.__TAURI__.core.invoke.mockRejectedValueOnce(JSON.stringify({ message: 'c', hasConflicts: true }));
    await runMergeAction('start', 'dev');
    expect(openConflictModalMock).toHaveBeenCalledWith('merge');

    gitState.conflictModal.open = true;
    window.__TAURI__.core.invoke.mockRejectedValueOnce(JSON.stringify({ message: 'c', hasConflicts: true }));
    await runMergeAction('continue');
    expect(refreshConflictModalMock).toHaveBeenCalledWith('merge');

    window.__TAURI__.core.invoke.mockRejectedValueOnce(new Error('merge error'));
    await runMergeAction('start', 'dev');
    expect(document.getElementById('toast').textContent).toBe('Merge issue: merge error');

    // no merge panel element
    el.mergePanel = null;
    gitState.conflictModal.open = false;
    window.__TAURI__.core.invoke.mockResolvedValueOnce(undefined);
    await runMergeAction('start', 'dev');
  });
});
