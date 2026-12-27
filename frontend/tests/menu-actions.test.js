import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const mockIsBranchPublished = vi.fn(() => true);
const mockCycleWorkspaceOrGitTab = vi.fn();
const mockHandleCloseTabOrPopup = vi.fn();
const mockHandleSelectAll = vi.fn(() => true);
const mockOpenPrModal = vi.fn();
const mockApplyAppState = vi.fn();
const mockApplyRepoRailCollapsed = vi.fn();
const mockSyncActiveRepoView = vi.fn(async () => {});
const mockToggleRepoRail = vi.fn();
const mockOpenRepoSettingsModal = vi.fn();
const mockToggleSearchableSelect = vi.fn();
const mockGetConfiguredExternalEditor = vi.fn(() => ({ app: 'vscode', label: 'VS Code' }));
const mockLoadSettings = vi.fn(() => ({ promptDiscardChanges: true, promptRemoveRepo: true }));
const mockOpenSettingsModal = vi.fn();
const mockGetActiveRepo = vi.fn();
const mockGitState = { activeTab: 'changes', repoRoot: '/repo', status: null, currentBranch: 'main' };
const mockReopenClosedTab = vi.fn();
const mockResetZoom = vi.fn();
const mockZoomIn = vi.fn();
const mockZoomOut = vi.fn();
const mockOpenUpdaterModal = vi.fn();
const mockInvoke = vi.fn();
const mockOpenUrlInBrowser = vi.fn();
const mockParseRustError = vi.fn((e) => ({ message: e?.message || String(e) }));
const mockShowToast = vi.fn();

vi.mock('../js/branches-commits.js', () => ({
  isBranchPublished: (...args) => mockIsBranchPublished(...args),
}));

vi.mock('../js/events.js', () => ({
  cycleWorkspaceOrGitTab: (...args) => mockCycleWorkspaceOrGitTab(...args),
  handleCloseTabOrPopup: (...args) => mockHandleCloseTabOrPopup(...args),
  handleSelectAll: (...args) => mockHandleSelectAll(...args),
}));

vi.mock('../js/pull-requests.js', () => ({
  openPrModal: (...args) => mockOpenPrModal(...args),
}));

vi.mock('../js/rail.js', () => ({
  applyAppState: (...args) => mockApplyAppState(...args),
  applyRepoRailCollapsed: (...args) => mockApplyRepoRailCollapsed(...args),
  syncActiveRepoView: (...args) => mockSyncActiveRepoView(...args),
  toggleRepoRail: (...args) => mockToggleRepoRail(...args),
}));

vi.mock('../js/repository.js', () => ({
  openRepoSettingsModal: (...args) => mockOpenRepoSettingsModal(...args),
}));

vi.mock('../js/searchable-select.js', () => ({
  toggleSearchableSelect: (...args) => mockToggleSearchableSelect(...args),
}));

vi.mock('../js/settings-modal.js', () => ({
  getConfiguredExternalEditor: (...args) => mockGetConfiguredExternalEditor(...args),
  loadSettings: (...args) => mockLoadSettings(...args),
  openSettingsModal: (...args) => mockOpenSettingsModal(...args),
}));

vi.mock('../js/state.js', () => ({
  getActiveRepo: (...args) => mockGetActiveRepo(...args),
  gitState: mockGitState,
}));

vi.mock('../js/tabs.js', () => ({
  reopenClosedTab: (...args) => mockReopenClosedTab(...args),
}));

vi.mock('../js/theme.js', () => ({
  resetZoom: (...args) => mockResetZoom(...args),
  zoomIn: (...args) => mockZoomIn(...args),
  zoomOut: (...args) => mockZoomOut(...args),
}));

vi.mock('../js/updater.js', () => ({
  openUpdaterModal: (...args) => mockOpenUpdaterModal(...args),
}));

vi.mock('../js/utils.js', () => ({
  confirmDialog: (msg) => Promise.resolve(Boolean(window.confirm(msg))),
  invoke: (...args) => mockInvoke(...args),
  openUrlInBrowser: (...args) => mockOpenUrlInBrowser(...args),
  parseRustError: (...args) => mockParseRustError(...args),
  showToast: (...args) => mockShowToast(...args),
}));

const mockRunMergeAction = vi.fn();
vi.mock('../js/stashes-sync.js', () => ({ runMergeAction: (...a) => mockRunMergeAction(...a) }));

const flush = () => new Promise((r) => setTimeout(r, 0));

describe('menu-actions.js', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    document.body.innerHTML = '';
    mockGitState.activeTab = 'changes';
    mockGitState.repoRoot = '/repo';
    mockGitState.status = null;
    mockGitState.currentBranch = 'main';
    mockGetActiveRepo.mockReturnValue({
      id: 'r1',
      name: 'demo',
      path: '/repo',
      remoteUrl: 'https://github.com/acme/demo.git',
    });
    mockLoadSettings.mockReturnValue({ promptDiscardChanges: true, promptRemoveRepo: true });
    mockInvoke.mockResolvedValue(undefined);
    vi.spyOn(window, 'confirm').mockReturnValue(true);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('opens keyboard shortcuts modal on Mac and non-Mac platforms and closes via button/backdrop', async () => {
    const platSpy = vi.spyOn(navigator, 'platform', 'get').mockReturnValue('MacIntel');
    const mod = await import('../js/menu-actions.js');

    mod.openKeyboardShortcutsModal();
    let modal = document.getElementById('keyboardShortcutsModal');
    expect(modal.classList.contains('open')).toBe(true);
    expect(modal.innerHTML).toContain('⌘W');

    // Second call reuses existing modal
    mod.openKeyboardShortcutsModal();
    expect(document.querySelectorAll('#keyboardShortcutsModal')).toHaveLength(1);

    // Click inside dialog does not close
    modal.querySelector('.modal-dialog').click();
    expect(modal.classList.contains('open')).toBe(true);

    // Click backdrop closes
    modal.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(modal.classList.contains('open')).toBe(false);

    // Reopen and close via button
    mod.openKeyboardShortcutsModal();
    modal.querySelector('#keyboardShortcutsCloseBtn').click();
    expect(modal.classList.contains('open')).toBe(false);

    // Non-Mac platform formatting (and empty platform + userAgent fallback)
    modal.remove();
    platSpy.mockReturnValue('');
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('');
    mod.openKeyboardShortcutsModal();
    modal = document.getElementById('keyboardShortcutsModal');
    expect(modal.innerHTML).toContain('Ctrl+W');
  });

  it('handles simple menu actions, tab switches, zoom, and default fallback', async () => {
    const mod = await import('../js/menu-actions.js');

    // Guard against invalid action
    mod.handleMenuAction(null);
    mod.handleMenuAction(123);
    expect(mockShowToast).not.toHaveBeenCalled();

    // App / settings / view / tabs / zoom
    mod.handleMenuAction('check-for-updates');
    expect(mockOpenUpdaterModal).toHaveBeenCalledWith({ autoCheck: true });

    mod.handleMenuAction('open-settings');
    mod.handleMenuAction('settings');
    mod.handleMenuAction('preferences');
    mod.handleMenuAction('open-settings-accounts');
    mod.handleMenuAction('open-settings-appearance');
    expect(mockOpenSettingsModal).toHaveBeenCalledWith('accounts');
    expect(mockOpenSettingsModal).toHaveBeenCalledWith('appearance');

    mod.handleMenuAction('repository-settings');
    expect(mockOpenRepoSettingsModal).toHaveBeenCalled();

    mod.handleMenuAction('close-tab-or-popup');
    expect(mockHandleCloseTabOrPopup).toHaveBeenCalled();

    mod.handleMenuAction('reopen-closed-tab');
    expect(mockReopenClosedTab).toHaveBeenCalled();

    mod.handleMenuAction('next-tab');
    mod.handleMenuAction('previous-tab');
    expect(mockCycleWorkspaceOrGitTab).toHaveBeenCalledWith(1);
    expect(mockCycleWorkspaceOrGitTab).toHaveBeenCalledWith(-1);

    mod.handleMenuAction('show-repository-list');
    mod.handleMenuAction('toggle-repo-list');
    expect(mockToggleRepoRail).toHaveBeenCalledTimes(2);

    const branchSel = document.createElement('select');
    branchSel.id = 'gitBranchSelect';
    document.body.appendChild(branchSel);
    mod.handleMenuAction('show-branches-list');
    mod.handleMenuAction('toggle-branches-list');
    expect(mockToggleSearchableSelect).toHaveBeenCalledWith(branchSel);

    mod.handleMenuAction('zoom-in');
    mod.handleMenuAction('zoom-out');
    mod.handleMenuAction('reset-zoom');
    mod.handleMenuAction('zoom-reset');
    expect(mockZoomIn).toHaveBeenCalled();
    expect(mockZoomOut).toHaveBeenCalled();
    expect(mockResetZoom).toHaveBeenCalledTimes(2);

    mod.handleMenuAction('preview-pull-request');
    expect(mockOpenPrModal).toHaveBeenCalled();

    mod.handleMenuAction('show-keyboard-shortcuts');
    expect(document.getElementById('keyboardShortcutsModal').classList.contains('open')).toBe(true);

    mod.handleMenuAction('unknown-action-xyz');
    expect(mockShowToast).toHaveBeenCalledWith('Menu action: unknown-action-xyz');
  });

  it('handles clickIfPresent and focusIfPresent actions (present and absent)', async () => {
    const mod = await import('../js/menu-actions.js');

    // When elements are absent
    mod.handleMenuAction('show-changes');
    mod.handleMenuAction('go-to-summary');
    mod.handleMenuAction('hide-changes-filter');
    mod.handleMenuAction('push');

    // Add all target elements
    const selectors = [
      ['button', 'data-git-tab', 'changes'],
      ['button', 'data-git-tab', 'history'],
      ['button', 'data-git-tab', 'stashes'],
      ['button', 'data-git-tab', 'worktrees'],
      ['button', 'data-git-tab', 'search'],
    ];
    const clicks = {};
    selectors.forEach(([tag, attr, val]) => {
      const btn = document.createElement(tag);
      btn.setAttribute(attr, val);
      btn.addEventListener('click', () => { clicks[val] = (clicks[val] || 0) + 1; });
      document.body.appendChild(btn);
    });

    const ids = [
      'gitPushHeaderBtn', 'gitPullBtn', 'gitFetchBtn', 'gitNewBranchBtn',
      'gitRenameBranchBtn', 'gitDeleteBranchBtn', 'gitRebaseOpenBtn',
      'gitChangesStashAllBtn', 'gitOpenTerminalDefaultBtn', 'gitOpenFinderBtn',
      'gitOpenGithubBtn', 'openCreateRepoBtn', 'addLocalRepoBtn',
      'openCloneModalBtn', 'gitToggleSquashBtn',
    ];
    ids.forEach((id) => {
      const btn = document.createElement('button');
      btn.id = id;
      btn.addEventListener('click', () => { clicks[id] = (clicks[id] || 0) + 1; });
      document.body.appendChild(btn);
    });

    const summary = document.createElement('input');
    summary.id = 'gitCommitSummary';
    document.body.appendChild(summary);

    const filterInput = document.createElement('input');
    filterInput.id = 'changesFilterInput';
    document.body.appendChild(filterInput);

    [
      'show-changes', 'tab-changes', 'show-history', 'tab-history',
      'show-stashed-changes', 'show-stashed-changes-tab', 'tab-stashes',
      'show-worktrees-tab', 'show-worktrees-list', 'toggle-worktrees-list',
      'show-search', 'tab-search', 'go-to-summary',
      'push', 'pull', 'fetch', 'new-branch', 'rename-branch', 'delete-branch',
      'rebase-current-branch', 'stash-all-changes', 'open-in-terminal',
      'show-in-finder', 'view-on-github', 'new-repository',
      'add-local-repository', 'clone-repository', 'new-worktree', 'squash-and-merge',
    ].forEach((a) => mod.handleMenuAction(a));

    expect(clicks.changes).toBeGreaterThan(0);
    expect(clicks.gitToggleSquashBtn).toBe(1);
    expect(document.activeElement).toBe(summary);

    // hide-changes-filter focuses when not focused, then blurs when focused
    mod.handleMenuAction('hide-changes-filter');
    expect(document.activeElement).toBe(filterInput);
    mod.handleMenuAction('hide-changes-filter');
    expect(document.activeElement).not.toBe(filterInput);
  });

  it('handles find action priority order', async () => {
    const mod = await import('../js/menu-actions.js');

    // 1. PR modal open
    document.body.innerHTML = '<div id="prModal" class="open"><input id="prFilterInput" /></div>';
    mod.handleMenuAction('find');
    expect(document.activeElement.id).toBe('prFilterInput');

    // 2. Clone modal open
    document.body.innerHTML = '<div id="cloneModal" class="open"><input id="cloneRepoSearch" /></div>';
    mod.handleMenuAction('find');
    expect(document.activeElement.id).toBe('cloneRepoSearch');

    // 3. GH Explore modal open
    document.body.innerHTML = '<div id="ghExploreModal" class="open"><input id="ghExploreQuery" /></div>';
    mod.handleMenuAction('find');
    expect(document.activeElement.id).toBe('ghExploreQuery');

    // 4. Search tab active
    mockGitState.activeTab = 'search';
    document.body.innerHTML = '<input id="repoSearchInput" />';
    mod.handleMenuAction('find');
    expect(document.activeElement.id).toBe('repoSearchInput');

    // 5. Changes tab active with active repo
    mockGitState.activeTab = 'changes';
    document.body.innerHTML = '<input id="changesFilterInput" />';
    mod.handleMenuAction('find');
    expect(document.activeElement.id).toBe('changesFilterInput');

    // 6. Fallback to repoFilterInput and expand collapsed repo rail
    mockGitState.activeTab = 'history';
    document.body.innerHTML = '<div class="app-shell repo-rail-collapsed"><input id="repoFilterInput" /></div>';
    mod.handleMenuAction('find');
    expect(mockApplyRepoRailCollapsed).toHaveBeenCalledWith(false, { persist: true });
    expect(document.activeElement.id).toBe('repoFilterInput');

    // 7. Fallback when repo rail is not collapsed
    document.body.innerHTML = '<div class="app-shell"><input id="repoFilterInput" /></div>';
    mod.handleMenuAction('find');
    expect(document.activeElement.id).toBe('repoFilterInput');
  });

  it('handles discard-all-changes, remove-repository, external open, and GitHub URL actions', async () => {
    const mod = await import('../js/menu-actions.js');

    // discard-all-changes: no repo
    mockGetActiveRepo.mockReturnValueOnce(null);
    mod.handleMenuAction('discard-all-changes');
    expect(mockShowToast).toHaveBeenCalledWith('Select a repository first', true);

    // discard-all-changes: no changes (both null status and empty arrays)
    mockGitState.status = null;
    mod.handleMenuAction('discard-all-changes');
    mockGitState.status = { staged: [], unstaged: [] };
    mod.handleMenuAction('discard-all-changes');
    expect(mockShowToast).toHaveBeenCalledWith('No local changes to discard');

    // discard-all-changes: user cancels confirm
    mockGitState.status = {
      staged: [{ path: 'a.js', untracked: false }],
      unstaged: [{ path: 'a.js', untracked: false }, { path: 'b.js', untracked: true }],
    };
    window.confirm.mockReturnValueOnce(false);
    mod.handleMenuAction('discard-all-changes');
    expect(mockInvoke).not.toHaveBeenCalled();

    // discard-all-changes: succeeds
    const refreshBtn = document.createElement('button');
    refreshBtn.id = 'gitRefreshBtn';
    const refreshClick = vi.fn();
    refreshBtn.addEventListener('click', refreshClick);
    document.body.appendChild(refreshBtn);

    mockInvoke.mockResolvedValue(undefined);
    mod.handleMenuAction('discard-all-changes');
    await flush();
    expect(mockInvoke).toHaveBeenCalledWith('git_discard', { repoPath: '/repo', filePath: 'a.js', untracked: false });
    expect(mockInvoke).toHaveBeenCalledWith('git_discard', { repoPath: '/repo', filePath: 'b.js', untracked: true });
    expect(refreshClick).toHaveBeenCalled();
    expect(mockShowToast).toHaveBeenCalledWith('Discarded changes in 2 file(s)');

    // discard-all-changes: rejects
    mockLoadSettings.mockReturnValueOnce({ promptDiscardChanges: false });
    mockInvoke.mockRejectedValueOnce(new Error('discard boom'));
    mod.handleMenuAction('discard-all-changes');
    await flush();
    expect(mockShowToast).toHaveBeenCalledWith('Discard failed: discard boom');

    // remove-repository: no repo
    mockGetActiveRepo.mockReturnValueOnce(null);
    mod.handleMenuAction('remove-repository');
    expect(mockShowToast).toHaveBeenCalledWith('Select a repository first', true);

    // remove-repository: user cancels
    window.confirm.mockReturnValueOnce(false);
    mod.handleMenuAction('remove-repository');

    // remove-repository: succeeds
    mockInvoke.mockResolvedValueOnce({ repos: [] });
    mod.handleMenuAction('remove-repository');
    await flush();
    expect(mockApplyAppState).toHaveBeenCalledWith({ repos: [] });
    expect(mockSyncActiveRepoView).toHaveBeenCalled();
    expect(mockShowToast).toHaveBeenCalledWith('Removed demo from list');

    // remove-repository: rejects
    mockLoadSettings.mockReturnValueOnce({ promptRemoveRepo: false });
    mockInvoke.mockRejectedValueOnce(new Error('remove boom'));
    mod.handleMenuAction('remove-repository');
    await flush();
    expect(mockShowToast).toHaveBeenCalledWith('Remove repo failed: remove boom');

    // open-in-external-editor & open-with & show-logs-in-finder
    mockInvoke.mockRejectedValueOnce(new Error('ed err'));
    mod.handleMenuAction('open-in-external-editor');
    await flush();
    expect(mockShowToast).toHaveBeenCalledWith('ed err');

    mockGetActiveRepo.mockReturnValueOnce(null);
    mod.handleMenuAction('open-in-external-editor');

    mockInvoke.mockRejectedValueOnce(new Error('ow err'));
    mod.handleMenuAction('open-with');
    await flush();
    expect(mockShowToast).toHaveBeenCalledWith('ow err');

    mockGetActiveRepo.mockReturnValueOnce(null);
    mod.handleMenuAction('open-with');

    mockInvoke.mockRejectedValueOnce(new Error('logs err'));
    mod.handleMenuAction('show-logs-in-finder');
    await flush();
    expect(mockShowToast).toHaveBeenCalledWith('logs err');

    // GitHub URL actions with branch
    mod.handleMenuAction('create-pull-request');
    expect(mockOpenUrlInBrowser).toHaveBeenCalledWith('https://github.com/acme/demo/compare/main?expand=1');
    mod.handleMenuAction('create-issue-on-github');
    expect(mockOpenUrlInBrowser).toHaveBeenCalledWith('https://github.com/acme/demo/issues/new');
    mod.handleMenuAction('compare-on-github');
    expect(mockOpenUrlInBrowser).toHaveBeenCalledWith('https://github.com/acme/demo/compare/main');
    mod.handleMenuAction('view-branch-on-github');
    expect(mockOpenUrlInBrowser).toHaveBeenCalledWith('https://github.com/acme/demo/tree/main');

    // Unpublished branch does not open GitHub URL
    mockIsBranchPublished.mockReturnValueOnce(false);
    mockOpenUrlInBrowser.mockClear();
    mod.handleMenuAction('view-branch-on-github');
    expect(mockOpenUrlInBrowser).not.toHaveBeenCalled();
    expect(mockShowToast).toHaveBeenCalledWith('Branch has not been published yet', true);

    // Without currentBranch
    mockGitState.currentBranch = '';
    mod.handleMenuAction('create-pull-request');
    expect(mockOpenUrlInBrowser).toHaveBeenCalledWith('https://github.com/acme/demo/compare');
    mod.handleMenuAction('compare-on-github');
    expect(mockOpenUrlInBrowser).toHaveBeenCalledWith('https://github.com/acme/demo/compare');
    mod.handleMenuAction('view-branch-on-github');
    expect(mockOpenUrlInBrowser).toHaveBeenCalledWith('https://github.com/acme/demo');

    // Without GitHub remote (non-github URL and missing remoteUrl)
    mockGetActiveRepo.mockReturnValue({ remoteUrl: 'https://gitlab.com/acme/demo.git' });
    ['create-pull-request', 'create-issue-on-github', 'compare-on-github', 'view-branch-on-github'].forEach((a) =>
      mod.handleMenuAction(a)
    );
    mockGetActiveRepo.mockReturnValue({ remoteUrl: '' });
    mod.handleMenuAction('create-issue-on-github');
  });

  it('registers Tauri menu-action listener, handles payloads, beforeunload, and errors', async () => {
    // 1. No tauriListen
    window.__TAURI__ = {};
    await import('../js/menu-actions.js');
    await flush();

    // 2. tauriListen returns unlisten function that throws on beforeunload
    vi.resetModules();
    let capturedCb;
    const unlisten = vi.fn(() => { throw new Error('unlisten fail'); });
    window.__TAURI__ = {
      event: {
        listen: vi.fn(async (_ev, cb) => {
          capturedCb = cb;
          return unlisten;
        }),
      },
    };
    await import('../js/menu-actions.js');
    await flush();
    capturedCb({ payload: 'zoom-in' });
    capturedCb({ payload: { action: 'zoom-out' } });
    expect(mockZoomIn).toHaveBeenCalled();
    expect(mockZoomOut).toHaveBeenCalled();
    window.dispatchEvent(new Event('beforeunload'));
    expect(unlisten).toHaveBeenCalledTimes(1);

    // 3. tauriListen returns non-function
    vi.resetModules();
    window.__TAURI__ = {
      event: { listen: vi.fn(async () => 'not-a-fn') },
    };
    await import('../js/menu-actions.js');
    await flush();
    window.dispatchEvent(new Event('beforeunload'));

    // 4. tauriListen rejects
    vi.resetModules();
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    window.__TAURI__ = {
      event: { listen: vi.fn(async () => { throw new Error('listen err'); }) },
    };
    await import('../js/menu-actions.js');
    await flush();
    expect(warnSpy).toHaveBeenCalled();
  });

  it('handles merge, update-from-main, compare, help links and devtools actions', async () => {
    const mod = await import('../js/menu-actions.js');
    document.body.innerHTML = '<div id="gitBranchPanel" class="visible"></div><div id="gitRebasePanel" class="visible"></div><div id="gitMergePanel"></div>';

    mockGitState.repoRoot = '';
    mod.handleMenuAction('merge-into-current-branch');
    mod.handleMenuAction('update-from-main');
    expect(mockShowToast).toHaveBeenCalledTimes(2);
    mockGitState.repoRoot = '/repo';

    mod.handleMenuAction('merge-into-current-branch');
    expect(document.getElementById('gitMergePanel').classList.contains('visible')).toBe(true);
    expect(document.getElementById('gitBranchPanel').classList.contains('visible')).toBe(false);

    // no branches
    mockGitState.branches = undefined;
    mod.handleMenuAction('update-from-main');
    expect(mockShowToast).toHaveBeenLastCalledWith('No main or master branch found', true);
    mockGitState.branches = { remote: [], local: [] };
    mod.handleMenuAction('update-from-main');
    expect(mockShowToast).toHaveBeenLastCalledWith('No main or master branch found', true);

    // found sources (runMergeAction invoke is mocked via utils)
    mockGitState.branches = { remote: [{ name: 'origin/main' }], local: [] };
    mod.handleMenuAction('update-from-main');
    mockGitState.branches = { remote: [], local: [{ name: 'master' }] };
    mod.handleMenuAction('update-from-main');
    await flush();
    expect(mockRunMergeAction).toHaveBeenCalledWith('start', 'origin/main');
    expect(mockRunMergeAction).toHaveBeenCalledWith('start', 'master');
    delete mockGitState.branches;

    // compare
    mod.handleMenuAction('compare-to-branch');
    expect(mockOpenUrlInBrowser).toHaveBeenLastCalledWith('https://github.com/acme/demo/compare/main');
    mockGitState.currentBranch = '';
    mod.handleMenuAction('compare-to-branch');
    expect(mockOpenUrlInBrowser).toHaveBeenLastCalledWith('https://github.com/acme/demo/compare');
    mockGetActiveRepo.mockReturnValue({ id: 'r1', path: '/repo' });
    mod.handleMenuAction('compare-to-branch');
    expect(mockShowToast).toHaveBeenLastCalledWith('No GitHub remote configured for this repository', true);

    ['show-user-guides', 'report-issue', 'contact-github-support', 'toggle-devtools', 'show-keyboard-shortcuts']
      .forEach((a) => mod.handleMenuAction(a));
    expect(mockOpenUrlInBrowser).toHaveBeenCalledTimes(5);

    mockHandleSelectAll.mockClear().mockReturnValueOnce(true);
    mod.handleMenuAction('select-all');
    expect(mockHandleSelectAll).toHaveBeenCalledTimes(1);
  });
});
