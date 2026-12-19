import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const mockInvoke = vi.fn();
const mockParseRustError = vi.fn((err) => ({ message: err?.message || String(err) }));
const mockShowToast = vi.fn();
const mockApplyTheme = vi.fn();
const mockApplyAppState = vi.fn();
const mockApplyRepoRailCollapsed = vi.fn();
const mockRenderRail = vi.fn();
const mockSyncActiveRepoView = vi.fn();
const mockOpenPrInTab = vi.fn();
const mockOpenPrStandalone = vi.fn();
const mockIsFeatureEnabled = vi.fn(() => false);
const mockGetActiveTab = vi.fn(() => null);
const mockInitTabs = vi.fn();
const mockOpenRepoTab = vi.fn();
const mockInitSearchHandlers = vi.fn();
const mockOpenExploreStandalone = vi.fn();
const mockInitAutoUpdater = vi.fn();

const mockAppState = {
  theme: 'dark',
  repositories: [],
  activeRepoId: null,
};
const mockGitState = { repoRoot: '' };
const mockTabsState = { tabs: [] };

vi.mock('../js/utils.js', () => ({
  invoke: (...args) => mockInvoke(...args),
  parseRustError: (...args) => mockParseRustError(...args),
  showToast: (...args) => mockShowToast(...args),
}));
vi.mock('../js/state.js', () => ({
  appState: mockAppState,
  gitState: mockGitState,
}));
vi.mock('../js/theme.js', () => ({
  applyTheme: (...args) => mockApplyTheme(...args),
}));
vi.mock('../js/rail.js', () => ({
  applyAppState: (...args) => mockApplyAppState(...args),
  applyRepoRailCollapsed: (...args) => mockApplyRepoRailCollapsed(...args),
  renderRail: (...args) => mockRenderRail(...args),
  syncActiveRepoView: (...args) => mockSyncActiveRepoView(...args),
}));
vi.mock('../js/pull-requests.js', () => ({
  openPrInTab: (...args) => mockOpenPrInTab(...args),
  openPrStandalone: (...args) => mockOpenPrStandalone(...args),
}));
vi.mock('../js/feature-flags.js', () => ({
  isFeatureEnabled: (...args) => mockIsFeatureEnabled(...args),
}));
vi.mock('../js/tabs.js', () => ({
  getActiveTab: (...args) => mockGetActiveTab(...args),
  initTabs: (...args) => mockInitTabs(...args),
  openRepoTab: (...args) => mockOpenRepoTab(...args),
  tabsState: mockTabsState,
}));
vi.mock('../js/dom.js', () => ({}));
vi.mock('../js/repository.js', () => ({}));
vi.mock('../js/accounts.js', () => ({}));
vi.mock('../js/clone.js', () => ({}));
vi.mock('../js/diff.js', () => ({}));
vi.mock('../js/changes.js', () => ({}));
vi.mock('../js/branches-commits.js', () => ({}));
vi.mock('../js/history-actions.js', () => ({}));
vi.mock('../js/cherry-pick.js', () => ({}));
vi.mock('../js/conflicts.js', () => ({}));
vi.mock('../js/stashes-sync.js', () => ({}));
vi.mock('../js/searchable-select.js', () => ({}));
vi.mock('../js/events.js', () => ({}));
vi.mock('../js/ci.js', () => ({}));
vi.mock('../js/search.js', () => ({
  initSearchHandlers: (...args) => mockInitSearchHandlers(...args),
}));
vi.mock('../js/gh-explore.js', () => ({
  openExploreStandalone: (...args) => mockOpenExploreStandalone(...args),
}));
vi.mock('../js/updater.js', () => ({
  initAutoUpdater: (...args) => mockInitAutoUpdater(...args),
}));

async function bootWithSearch(search) {
  window.history.replaceState({}, '', search || '/');
  await import('../js/main.js');
  await vi.waitFor(() => expect(mockInvoke).toHaveBeenCalledWith('get_app_state'));
  await new Promise((r) => setTimeout(r, 0));
}

describe('main.js', () => {
  beforeEach(() => {
    vi.resetModules();
    document.body.className = '';
    document.body.innerHTML = `
      <div id="welcomeView"></div>
      <div id="gitStudioView"></div>
      <div id="prTabView"></div>
    `;
    mockAppState.theme = 'dark';
    mockAppState.repositories = [
      { id: 'r1', name: 'Alpha', path: '/alpha' },
      { id: 'r2', name: 'Beta', path: '/beta' },
    ];
    mockAppState.activeRepoId = 'r1';
    mockGitState.repoRoot = '';
    mockTabsState.tabs = [];

    mockInvoke.mockReset().mockResolvedValue({ repositories: mockAppState.repositories, activeRepoId: 'r1' });
    mockShowToast.mockReset();
    mockApplyTheme.mockReset();
    mockApplyAppState.mockReset();
    mockApplyRepoRailCollapsed.mockReset();
    mockRenderRail.mockReset();
    mockSyncActiveRepoView.mockReset().mockResolvedValue(undefined);
    mockOpenPrInTab.mockReset().mockResolvedValue(undefined);
    mockOpenPrStandalone.mockReset();
    mockIsFeatureEnabled.mockReset().mockReturnValue(false);
    mockGetActiveTab.mockReset().mockReturnValue(null);
    mockInitTabs.mockReset();
    mockOpenRepoTab.mockReset().mockResolvedValue(undefined);
    mockInitSearchHandlers.mockReset();
    mockOpenExploreStandalone.mockReset();
    mockInitAutoUpdater.mockReset();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('boots standalone PR window with valid and invalid prNumber', async () => {
    await bootWithSearch('?window=pr&repoPath=/alpha&prNumber=42');
    expect(document.body.classList.contains('pr-standalone-window')).toBe(true);
    expect(mockGitState.repoRoot).toBe('/alpha');
    expect(mockOpenPrStandalone).toHaveBeenCalledWith(42);
    expect(mockInitAutoUpdater).not.toHaveBeenCalled();

    vi.resetModules();
    mockInvoke.mockClear();
    mockOpenPrStandalone.mockClear();
    await bootWithSearch('?window=pr');
    expect(mockOpenPrStandalone).toHaveBeenCalledWith(null);
  });

  it('boots standalone explore window', async () => {
    await bootWithSearch('?window=explore');
    expect(document.body.classList.contains('explore-standalone-window')).toBe(true);
    expect(mockOpenExploreStandalone).toHaveBeenCalled();
  });

  it('boots standalone repo window and normal window without tabs', async () => {
    await bootWithSearch('?window=repo&repoId=r2');
    expect(mockApplyRepoRailCollapsed).toHaveBeenCalledWith(true);
    expect(mockAppState.activeRepoId).toBe('r2');
    expect(mockRenderRail).toHaveBeenCalled();
    expect(mockSyncActiveRepoView).toHaveBeenCalled();
    expect(mockInitAutoUpdater).toHaveBeenCalled();

    // Standalone repo window with unknown repoId
    vi.resetModules();
    mockInvoke.mockClear();
    mockRenderRail.mockClear();
    await bootWithSearch('?window=repo&repoId=missing');
    expect(mockRenderRail).not.toHaveBeenCalled();
  });

  it('boots with tabs enabled: active PR tab, empty repo tabs, and all initTabs callbacks', async () => {
    mockIsFeatureEnabled.mockReturnValue(true);
    mockGetActiveTab.mockReturnValue({ id: 'pr:r2:9', type: 'pr', repoId: 'r2', prNumber: 9 });

    await bootWithSearch('/');
    expect(mockInvoke).toHaveBeenCalledWith('set_active_repository', { repoId: 'r2' });
    expect(mockOpenPrInTab).toHaveBeenCalledWith(9);
    expect(document.getElementById('prTabView').style.display).toBe('flex');

    // Exercise all initTabs callbacks
    const callbacks = mockInitTabs.mock.calls[0][0];

    // onActivateRepo (switching repo and same repo)
    await callbacks.onActivateRepo('r2');
    expect(mockInvoke).toHaveBeenCalledWith('set_active_repository', { repoId: 'r2' });
    mockAppState.activeRepoId = 'r2';
    await callbacks.onActivateRepo('r2');
    expect(mockSyncActiveRepoView).toHaveBeenCalled();

    // onActivatePr (switching repo and same repo)
    await callbacks.onActivatePr('r1', 12);
    expect(mockInvoke).toHaveBeenCalledWith('set_active_repository', { repoId: 'r1' });
    mockAppState.activeRepoId = 'r1';
    await callbacks.onActivatePr('r1', 12);
    expect(mockOpenPrInTab).toHaveBeenCalledWith(12);

    // onPopoutRepo (found and missing)
    await callbacks.onPopoutRepo('missing');
    await callbacks.onPopoutRepo('r1');
    expect(mockInvoke).toHaveBeenCalledWith('open_repo_window', { repoId: 'r1', repoName: 'Alpha' });

    // onPopoutPr (found and missing)
    await callbacks.onPopoutPr('missing', 5);
    await callbacks.onPopoutPr('r1', 5);
    expect(mockInvoke).toHaveBeenCalledWith('open_pr_window', { repoPath: '/alpha', repoName: 'Alpha', prNumber: 5 });

    // onAllClosed
    await callbacks.onAllClosed();
    expect(document.getElementById('prTabView').style.display).toBe('none');

    // Callbacks when DOM views are missing
    document.body.innerHTML = '';
    await callbacks.onActivateRepo('r1');
    await callbacks.onActivatePr('r1', 12);
    await callbacks.onAllClosed();

    // Active PR tab when DOM views are missing and activeRepoId already matches
    vi.resetModules();
    mockInvoke.mockClear();
    mockGetActiveTab.mockReturnValue({ id: 'pr:r1:9', type: 'pr', repoId: 'r1', prNumber: 9 });
    mockAppState.activeRepoId = 'r1';
    await bootWithSearch('/');
    expect(mockOpenPrInTab).toHaveBeenCalledWith(9);

    // Boot with tabs enabled and no active PR tab -> opens active repo tab when tabs empty
    vi.resetModules();
    mockInvoke.mockClear();
    mockGetActiveTab.mockReturnValue(null);
    mockTabsState.tabs = [];
    mockAppState.activeRepoId = 'r1';
    await bootWithSearch('/');
    expect(mockOpenRepoTab).toHaveBeenCalledWith(mockAppState.repositories[0]);

    // Boot with tabs enabled and tabs already non-empty -> does not call openRepoTab
    vi.resetModules();
    mockInvoke.mockClear();
    mockOpenRepoTab.mockClear();
    mockGetActiveTab.mockReturnValue(null);
    mockTabsState.tabs = [{ id: 'repo:r1', type: 'repo', repoId: 'r1' }];
    await bootWithSearch('/');
    expect(mockOpenRepoTab).not.toHaveBeenCalled();
  });

  it('shows toast on init error', async () => {
    mockInvoke.mockRejectedValueOnce(new Error('boot boom'));
    await bootWithSearch('/');
    expect(mockShowToast).toHaveBeenCalledWith('Init error: boot boom');
  });

  it('syncs repositories when repositories-changed event fires from another window', async () => {
    let handler = null;
    window.__TAURI__ = {
      event: {
        listen: vi.fn((eventName, cb) => {
          if (eventName === 'repositories-changed') handler = cb;
          return Promise.resolve(() => {});
        }),
      },
    };
    try {
      await bootWithSearch('/');
      expect(typeof handler).toBe('function');

      mockApplyAppState.mockClear();
      mockSyncActiveRepoView.mockClear();
      const clonedRepo = { id: 'r3', name: 'Gamma', path: '/gamma' };
      mockInvoke.mockResolvedValueOnce({
        repositories: [clonedRepo, ...mockAppState.repositories],
        activeRepoId: 'r3',
      });

      await handler({ payload: clonedRepo });
      expect(mockApplyAppState).toHaveBeenCalledWith(
        expect.objectContaining({ activeRepoId: 'r3' })
      );
      expect(mockSyncActiveRepoView).toHaveBeenCalled();
    } finally {
      delete window.__TAURI__;
    }
  });
});
