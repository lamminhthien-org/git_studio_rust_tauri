import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const mockInvoke = vi.fn();
const mockOpenFolderDialog = vi.fn();
const mockParseRustError = vi.fn((err) => ({ message: err?.message || String(err) }));
const mockShowToast = vi.fn();
const mockIsFeatureEnabled = vi.fn(() => false);
const mockOpenRepoTab = vi.fn();
const mockApplyTheme = vi.fn();
const mockApplyZoom = vi.fn();
const mockBumpRefreshGeneration = vi.fn();
const mockGetLastRefreshCompletedAt = vi.fn(() => 0);
const mockRefreshAllGit = vi.fn();
const mockRefreshGitStatus = vi.fn();
const mockSwitchGitTab = vi.fn();
const mockClosePrModal = vi.fn();
const mockUpdatePrBadge = vi.fn();
const mockLoadSettings = vi.fn(() => ({ externalEditor: 'Visual Studio Code' }));
const mockCopyWithToast = vi.fn();
const mockOpenSimpleContextMenu = vi.fn();

const mockAppState = {
  repositories: [],
  accounts: [],
  activeRepoId: null,
  defaultAccountId: null,
  theme: 'dark',
  zoom: 1,
  repoFilter: '',
};

const mockGitState = {
  repoRoot: '',
  status: null,
  credentials: null,
  branches: null,
  commits: [],
  selectedFile: null,
  selectedCommitSha: null,
  selectedCommitShas: [],
  commitSelectionAnchor: -1,
  selectedStashRef: null,
  excludedPaths: new Set(),
};

const mockEl = {};

vi.mock('../js/utils.js', () => ({
  escapeHtml: (s) => String(s ?? ''),
  invoke: (...args) => mockInvoke(...args),
  openFolderDialog: (...args) => mockOpenFolderDialog(...args),
  parseRustError: (...args) => mockParseRustError(...args),
  showToast: (...args) => mockShowToast(...args),
}));
vi.mock('../js/feature-flags.js', () => ({
  isFeatureEnabled: (...args) => mockIsFeatureEnabled(...args),
}));
vi.mock('../js/tabs.js', () => ({
  openRepoTab: (...args) => mockOpenRepoTab(...args),
}));
vi.mock('../js/state.js', () => ({
  appState: mockAppState,
  gitState: mockGitState,
  getAccountById: (id) => mockAppState.accounts.find((a) => a.id === id) || null,
  getActiveRepo: () => mockAppState.repositories.find((r) => r.id === mockAppState.activeRepoId) || null,
}));
vi.mock('../js/dom.js', () => ({ el: mockEl }));
vi.mock('../js/theme.js', () => ({
  applyTheme: (...args) => mockApplyTheme(...args),
  applyZoom: (...args) => mockApplyZoom(...args),
}));
vi.mock('../js/stashes-sync.js', () => ({
  bumpRefreshGeneration: (...args) => mockBumpRefreshGeneration(...args),
  getLastRefreshCompletedAt: (...args) => mockGetLastRefreshCompletedAt(...args),
  refreshAllGit: (...args) => mockRefreshAllGit(...args),
  refreshGitStatus: (...args) => mockRefreshGitStatus(...args),
  switchGitTab: (...args) => mockSwitchGitTab(...args),
}));
vi.mock('../js/pull-requests.js', () => ({
  closePrModal: (...args) => mockClosePrModal(...args),
}));
vi.mock('../js/ci.js', () => ({
  updatePrBadge: (...args) => mockUpdatePrBadge(...args),
}));
vi.mock('../js/settings-modal.js', () => ({
  EDITOR_APP_MAP: {
    'Visual Studio Code': { app: 'vscode' },
    Cursor: { app: 'cursor' },
  },
  loadSettings: (...args) => mockLoadSettings(...args),
}));
vi.mock('../js/branches-commits.js', () => ({
  copyWithToast: (...args) => mockCopyWithToast(...args),
  openSimpleContextMenu: (...args) => mockOpenSimpleContextMenu(...args),
}));

function setupDom() {
  document.body.innerHTML = `
    <div id="appShell"></div>
    <button id="toggleRepoRailBtn"></button>
    <span id="accountsCountBadge"></span>
    <div id="repoList"></div>
    <div id="welcomeView"></div>
    <div id="gitView"></div>
    <div id="changesDiffHead"></div>
    <div id="changesDiffBody"></div>
    <div id="historyDiffBody"></div>
    <div id="stashDiffBody"></div>
    <div id="changesList"></div>
    <div id="commitsList"></div>
    <div id="stashesList"></div>
    <div id="stashesCount"></div>
    <div id="changesCount"></div>
  `;
  const ids = [
    'appShell', 'toggleRepoRailBtn', 'accountsCountBadge',
    'repoList', 'welcomeView', 'gitView', 'changesDiffHead', 'changesDiffBody',
    'historyDiffBody', 'stashDiffBody', 'changesList', 'commitsList',
    'stashesList', 'stashesCount', 'changesCount',
  ];
  ids.forEach((id) => { mockEl[id] = document.getElementById(id); });
}

describe('rail.js', () => {
  beforeEach(() => {
    vi.resetModules();
    localStorage.clear();
    setupDom();
    Object.assign(mockAppState, {
      repositories: [],
      accounts: [],
      activeRepoId: null,
      defaultAccountId: null,
      theme: 'dark',
      zoom: 1,
      repoFilter: '',
    });
    Object.assign(mockGitState, {
      repoRoot: '',
      status: null,
      credentials: null,
      branches: null,
      commits: [],
      selectedFile: null,
      selectedCommitSha: null,
      selectedCommitShas: [],
      commitSelectionAnchor: -1,
      selectedStashRef: null,
      excludedPaths: new Set(),
    });
    mockInvoke.mockReset().mockResolvedValue({});
    mockOpenFolderDialog.mockReset();
    mockShowToast.mockReset();
    mockIsFeatureEnabled.mockReset().mockReturnValue(false);
    mockOpenRepoTab.mockReset();
    mockApplyTheme.mockReset();
    mockApplyZoom.mockReset();
    mockBumpRefreshGeneration.mockReset();
    mockGetLastRefreshCompletedAt.mockReset().mockReturnValue(0);
    mockRefreshAllGit.mockReset().mockResolvedValue(undefined);
    mockRefreshGitStatus.mockReset().mockResolvedValue(undefined);
    mockSwitchGitTab.mockReset();
    mockClosePrModal.mockReset();
    mockUpdatePrBadge.mockReset();
    mockLoadSettings.mockReset().mockReturnValue({ externalEditor: 'Visual Studio Code' });
    mockCopyWithToast.mockReset();
    mockOpenSimpleContextMenu.mockReset();
    Object.defineProperty(document, 'hidden', { value: false, configurable: true });
    window.__TAURI__ = {
      core: { invoke: vi.fn() },
      event: { listen: vi.fn(async () => () => {}) },
    };
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('applyRepoRailCollapsed and toggleRepoRail handle DOM present/absent and persistence', async () => {
    const { applyRepoRailCollapsed, toggleRepoRail, REPO_RAIL_COLLAPSED_KEY } = await import('../js/rail.js');

    applyRepoRailCollapsed(true, { persist: true });
    expect(mockEl.appShell.classList.contains('repo-rail-collapsed')).toBe(true);
    expect(localStorage.getItem(REPO_RAIL_COLLAPSED_KEY)).toBe('true');

    toggleRepoRail();
    expect(mockEl.appShell.classList.contains('repo-rail-collapsed')).toBe(false);
    expect(localStorage.getItem(REPO_RAIL_COLLAPSED_KEY)).toBe('false');

    // Without DOM elements
    mockEl.appShell = null;
    mockEl.toggleRepoRailBtn = null;
    toggleRepoRail();
    expect(localStorage.getItem(REPO_RAIL_COLLAPSED_KEY)).toBe('true');
  });

  it('applyAppState and renderRail render accounts, grouped/ungrouped repos, filters, and row actions', async () => {
    const { applyAppState, renderRail } = await import('../js/rail.js');

    // Empty state + defaults
    applyAppState({});
    expect(mockApplyTheme).toHaveBeenCalledWith('dark', { persist: false });
    expect(mockApplyZoom).toHaveBeenCalledWith(1, { persist: true });
    expect(mockEl.accountsCountBadge.textContent).toBe('0');
    expect(mockEl.repoList.textContent).toContain('No repositories yet');

    // With explicit theme, zoom, multiple accounts, grouped & ungrouped repos
    applyAppState({
      theme: 'light',
      zoom: 1.25,
      defaultAccountId: 'a1',
      activeRepoId: 'r1',
      accounts: [
        { id: 'a1', login: 'alice', name: 'Alice', host: 'github.com' },
        { id: 'a2', login: 'bob', name: '', host: 'ghe.local' },
      ],
      repositories: [
        { id: 'r1', name: 'Alpha', path: '/alpha', accountId: 'a1', isPrivate: true },
        { id: 'r1b', name: 'Alpha2', path: '/alpha2', accountId: 'a1', isPrivate: false },
        { id: 'r2', name: 'Beta', path: '/beta', accountId: 'a2', private: false },
        { id: 'r3', name: 'LocalOnly', path: '/local', accountId: null },
      ],
    });
    expect(mockApplyTheme).toHaveBeenCalledWith('light', { persist: false });
    expect(mockApplyZoom).toHaveBeenCalledWith(1.25, { persist: false });
    expect(mockEl.repoList.querySelectorAll('.rail-group-header')).toHaveLength(2);
    expect(mockEl.repoList.querySelectorAll('.rail-repo-item')).toHaveLength(4);

    // Filter repos
    mockAppState.repoFilter = 'local';
    renderRail();
    expect(mockEl.repoList.querySelectorAll('.rail-repo-item')).toHaveLength(1);

    mockAppState.repoFilter = '';
    mockAppState.defaultAccountId = 'missing';
    mockAppState.accounts = [{ id: 'a1', login: 'alice', name: 'Alice', host: 'github.com' }];
    renderRail();
    expect(mockEl.accountsCountBadge.textContent).toBe('1');

    // Popout success & failure
    const rows = mockEl.repoList.querySelectorAll('.rail-repo-item');
    mockInvoke.mockResolvedValueOnce(undefined);
    await rows[0].querySelector('.rail-repo-popout').onclick(new MouseEvent('click'));
    expect(mockInvoke).toHaveBeenCalledWith('open_repo_window', { repoId: 'r1', repoName: 'Alpha' });

    mockInvoke.mockRejectedValueOnce(new Error('popout err'));
    await rows[0].querySelector('.rail-repo-popout').onclick(new MouseEvent('click'));
    expect(mockShowToast).toHaveBeenCalledWith('Open window failed: popout err');

    // Click row: non-tabs mode success, failure, and tabs mode
    mockInvoke.mockResolvedValueOnce({ repositories: mockAppState.repositories, accounts: mockAppState.accounts, activeRepoId: 'r1' });
    await rows[0].onclick();
    expect(mockInvoke).toHaveBeenCalledWith('set_active_repository', { repoId: 'r1' });

    mockIsFeatureEnabled.mockReturnValueOnce(true);
    await rows[0].onclick();
    expect(mockOpenRepoTab).toHaveBeenCalled();

    mockInvoke.mockRejectedValueOnce(new Error('switch err'));
    await rows[0].onclick();
    expect(mockShowToast).toHaveBeenCalledWith('Switch repo failed: switch err');

    // Re-entrancy guard on row.onclick and remove
    let resolveInFlight;
    mockInvoke.mockReturnValueOnce(new Promise((r) => { resolveInFlight = r; }));
    const p = rows[0].onclick();
    await rows[0].onclick(); // ignored
    await rows[0].querySelector('.rail-repo-remove').onclick(new MouseEvent('click')); // ignored
    resolveInFlight({ repositories: mockAppState.repositories, accounts: mockAppState.accounts, activeRepoId: 'r1' });
    await p;

    // Remove button success & failure
    mockInvoke.mockResolvedValueOnce({ repositories: [], accounts: [], activeRepoId: null });
    await rows[0].querySelector('.rail-repo-remove').onclick(new MouseEvent('click'));
    expect(mockShowToast).toHaveBeenCalledWith('Removed Alpha from list');

    mockInvoke.mockRejectedValueOnce(new Error('rm err'));
    await rows[0].querySelector('.rail-repo-remove').onclick(new MouseEvent('click'));
    expect(mockShowToast).toHaveBeenCalledWith('Remove repo failed: rm err');
  });

  it('handles repo row context menu actions', async () => {
    const { applyAppState } = await import('../js/rail.js');
    applyAppState({
      repositories: [{ id: 'r1', name: 'Alpha', path: '/alpha', accountId: null }],
      accounts: [],
      activeRepoId: 'r1',
    });

    const row = mockEl.repoList.querySelector('.rail-repo-item');
    mockLoadSettings.mockReturnValueOnce({ externalEditor: '' });
    row.oncontextmenu(new MouseEvent('contextmenu', { clientX: 10, clientY: 20 }));
    expect(mockOpenSimpleContextMenu).toHaveBeenCalledTimes(1);

    const items = mockOpenSimpleContextMenu.mock.calls[0][3];
    // Open on GitHub (success & error)
    mockInvoke.mockResolvedValueOnce(undefined);
    await items[0].onClick();
    expect(mockInvoke).toHaveBeenCalledWith('open_external', { app: 'github', repoPath: '/alpha' });

    mockInvoke.mockRejectedValueOnce(new Error('ext err'));
    await items[0].onClick();
    expect(mockShowToast).toHaveBeenCalledWith('ext err');

    // Open in External Editor & Show in Finder & Copy Path
    mockInvoke.mockResolvedValue(undefined);
    await items[1].onClick();
    await items[2].onClick();
    items[4].onClick();
    expect(mockCopyWithToast).toHaveBeenCalledWith('/alpha', 'Copied repository path');

    // Open in New Window (error)
    mockInvoke.mockRejectedValueOnce(new Error('win err'));
    await items[5].onClick();
    await vi.waitFor(() => expect(mockShowToast).toHaveBeenCalledWith('Open window failed: win err'));

    // Remove from List (success, error, and in-flight guard)
    mockInvoke.mockResolvedValueOnce({ repositories: [], accounts: [], activeRepoId: null });
    await items[7].onClick();
    expect(mockShowToast).toHaveBeenCalledWith('Removed Alpha from list');

    mockInvoke.mockRejectedValueOnce(new Error('ctx rm err'));
    await items[7].onClick();
    expect(mockShowToast).toHaveBeenCalledWith('Remove repo failed: ctx rm err');

    let resolveCtx;
    mockInvoke.mockReturnValueOnce(new Promise((r) => { resolveCtx = r; }));
    const p = items[7].onClick();
    await items[7].onClick(); // guarded
    resolveCtx({ repositories: [], accounts: [], activeRepoId: null });
    await p;
  });

  it('syncActiveRepoView, watcher events, visibility/focus/beforeunload, and handleAddLocalRepo', async () => {
    let watcherCb = null;
    const unlistenMock = vi.fn(() => { throw new Error('unlisten err'); });
    window.__TAURI__.event.listen = vi.fn(async (_evt, cb) => {
      watcherCb = cb;
      return unlistenMock;
    });

    const { syncActiveRepoView, handleAddLocalRepo } = await import('../js/rail.js');

    // No active repo -> welcomeView (with unwatch_repo rejection caught)
    mockInvoke.mockRejectedValueOnce(new Error('unwatch fail'));
    await syncActiveRepoView();
    expect(mockEl.welcomeView.style.display).toBe('flex');
    expect(mockInvoke).toHaveBeenCalledWith('unwatch_repo');

    // Active repo -> changed = true (with watch_repo rejection caught)
    mockAppState.repositories = [{ id: 'r1', name: 'Alpha', path: '/alpha' }];
    mockAppState.activeRepoId = 'r1';
    mockGitState.excludedPaths.add('foo');
    mockInvoke.mockRejectedValueOnce(new Error('watch fail'));
    await syncActiveRepoView();
    expect(mockEl.welcomeView.style.display).toBe('none');
    expect(mockEl.gitView.classList.contains('active')).toBe(true);
    expect(mockRefreshAllGit).toHaveBeenCalled();

    // Same active repo -> changed = false, and refresh error
    mockRefreshAllGit.mockRejectedValueOnce(new Error('git fail'));
    await syncActiveRepoView();
    expect(mockShowToast).toHaveBeenCalledWith('Git error: git fail');

    // Watcher events
    await vi.waitFor(() => expect(watcherCb).toBeTypeOf('function'));
    // Ignored: missing payload / wrong repoPath / suppressed
    watcherCb({});
    watcherCb({ payload: { repoPath: '/other' } });
    mockGetLastRefreshCompletedAt.mockReturnValueOnce(Date.now());
    watcherCb({ payload: { repoPath: '/alpha' } });

    // Non-meta refresh + pending coalescing while in-flight
    let resolveStatus;
    mockRefreshGitStatus.mockReturnValueOnce(new Promise((r) => { resolveStatus = r; }));
    watcherCb({ payload: { repoPath: '/alpha', gitMetaChanged: false } });
    // Second event while in-flight -> queued with meta=true
    watcherCb({ payload: { repoPath: '/alpha', gitMetaChanged: true } });
    resolveStatus();
    await vi.waitFor(() => expect(mockRefreshAllGit).toHaveBeenCalledWith({ fromWatcher: true }));

    // Document becomes hidden mid-flight while watcherPending is true -> hits lines 236-238
    let resolveStatus2;
    mockRefreshGitStatus.mockReturnValueOnce(new Promise((r) => { resolveStatus2 = r; }));
    watcherCb({ payload: { repoPath: '/alpha', gitMetaChanged: false } });
    watcherCb({ payload: { repoPath: '/alpha', gitMetaChanged: false } });
    Object.defineProperty(document, 'hidden', { value: true, configurable: true });
    resolveStatus2();
    await Promise.resolve();
    await Promise.resolve();
    Object.defineProperty(document, 'hidden', { value: false, configurable: true });
    window.dispatchEvent(new Event('focus'));
    await vi.waitFor(() => expect(mockRefreshGitStatus).toHaveBeenCalled());

    // repoRoot cleared mid-flight while watcherPending is true -> hits line 235 break
    let resolveStatus3;
    mockRefreshGitStatus.mockReturnValueOnce(new Promise((r) => { resolveStatus3 = r; }));
    watcherCb({ payload: { repoPath: '/alpha', gitMetaChanged: false } });
    watcherCb({ payload: { repoPath: '/alpha', gitMetaChanged: false } });
    mockGitState.repoRoot = '';
    resolveStatus3();
    await Promise.resolve();
    await Promise.resolve();
    mockGitState.repoRoot = '/alpha';

    // Watcher error is swallowed
    mockRefreshGitStatus.mockRejectedValueOnce(new Error('transient'));
    watcherCb({ payload: { repoPath: '/alpha', gitMetaChanged: false } });
    await vi.waitFor(() => expect(mockRefreshGitStatus).toHaveBeenCalled());

    // Document hidden -> defers refresh until visibilitychange / focus
    Object.defineProperty(document, 'hidden', { value: true, configurable: true });
    watcherCb({ payload: { repoPath: '/alpha', gitMetaChanged: true } });
    document.dispatchEvent(new Event('visibilitychange')); // still hidden -> no-op
    Object.defineProperty(document, 'hidden', { value: false, configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
    await vi.waitFor(() => expect(mockRefreshAllGit).toHaveBeenCalled());

    // Hidden during runWatcherRefresh loop & flush when repoRoot cleared
    Object.defineProperty(document, 'hidden', { value: true, configurable: true });
    watcherCb({ payload: { repoPath: '/alpha', gitMetaChanged: false } });
    gitStateRootClear: {
      mockGitState.repoRoot = '';
      Object.defineProperty(document, 'hidden', { value: false, configurable: true });
      window.dispatchEvent(new Event('focus'));
    }

    // beforeunload calls unlisten (even if it throws)
    window.dispatchEvent(new Event('beforeunload'));
    expect(unlistenMock).toHaveBeenCalled();

    // handleAddLocalRepo: cancel, success, error
    mockOpenFolderDialog.mockResolvedValueOnce(null);
    await handleAddLocalRepo();

    mockOpenFolderDialog.mockResolvedValueOnce('/new/repo');
    mockInvoke.mockResolvedValueOnce({ name: 'NewRepo' });
    mockInvoke.mockResolvedValueOnce({ repositories: [], accounts: [], activeRepoId: null });
    await handleAddLocalRepo();
    expect(mockShowToast).toHaveBeenCalledWith('Added repository: NewRepo');

    mockOpenFolderDialog.mockRejectedValueOnce(new Error('dialog err'));
    await handleAddLocalRepo();
    expect(mockShowToast).toHaveBeenCalledWith('Add repo failed: dialog err');
  });

  it('handles missing tauriListen, non-function unlisten, rejected listen, and missing reset DOM elements', async () => {
    window.__TAURI__ = {};
    const { syncActiveRepoView, applyRepoRailCollapsed } = await import('../js/rail.js');
    applyRepoRailCollapsed(false); // default options {}

    // Clear resetGitViewState DOM elements & excludedPaths
    mockGitState.excludedPaths = null;
    [
      'changesDiffBody', 'historyDiffBody', 'stashDiffBody', 'changesList',
      'commitsList', 'stashesList', 'stashesCount', 'changesCount',
    ].forEach((k) => { mockEl[k] = null; });
    await syncActiveRepoView();

    // Rejected listen
    window.__TAURI__ = { event: { listen: vi.fn().mockRejectedValueOnce(new Error('listen fail')) } };
    await syncActiveRepoView();
    await new Promise((r) => setTimeout(r, 0));

    // Non-function unlisten + beforeunload when repoWatcherUnlisten is null
    window.__TAURI__ = { event: { listen: vi.fn().mockResolvedValueOnce('not-a-fn') } };
    await syncActiveRepoView();
    await new Promise((r) => setTimeout(r, 0));
    window.dispatchEvent(new Event('beforeunload'));
  });

  it('clears inline display:none on gitView when returning from a PR tab', async () => {
    mockAppState.repositories = [{ id: 'r1', name: 'Alpha', path: '/alpha' }];
    mockAppState.activeRepoId = 'r1';
    mockEl.gitView.style.display = 'none';

    const { syncActiveRepoView } = await import('../js/rail.js');
    await syncActiveRepoView();

    expect(mockEl.welcomeView.style.display).toBe('none');
    expect(mockEl.gitView.style.display).toBe('');
    expect(mockEl.gitView.classList.contains('active')).toBe(true);
  });
});
