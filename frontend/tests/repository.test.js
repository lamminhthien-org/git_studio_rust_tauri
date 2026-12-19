import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const mockInvoke = vi.fn();
const mockOpenFolderDialog = vi.fn();
const mockParseRustError = vi.fn((err) => ({ message: err?.message || String(err) }));
const mockShowToast = vi.fn();
const mockApplyAppState = vi.fn();
const mockSyncActiveRepoView = vi.fn();
const mockOpenAccountsModal = vi.fn();

const mockAppState = {
  repositories: [],
  accounts: [],
  activeRepoId: null,
  defaultAccountId: null,
};

const mockGitState = {
  credentials: null,
};

const mockEl = {};

vi.mock('../js/utils.js', () => ({
  escapeHtml: (s) => String(s ?? ''),
  invoke: (...args) => mockInvoke(...args),
  openFolderDialog: (...args) => mockOpenFolderDialog(...args),
  parseRustError: (...args) => mockParseRustError(...args),
  showToast: (...args) => mockShowToast(...args),
}));
vi.mock('../js/state.js', () => ({
  appState: mockAppState,
  gitState: mockGitState,
  getActiveRepo: () => mockAppState.repositories.find((r) => r.id === mockAppState.activeRepoId) || null,
}));
vi.mock('../js/dom.js', () => ({ el: mockEl }));
vi.mock('../js/rail.js', () => ({
  applyAppState: (...args) => mockApplyAppState(...args),
  syncActiveRepoView: (...args) => mockSyncActiveRepoView(...args),
}));
vi.mock('../js/accounts.js', () => ({
  openAccountsModal: (...args) => mockOpenAccountsModal(...args),
}));

function setupDom() {
  document.body.innerHTML = `
    <div id="repositoryModal">
      <div id="repositoryModalTitle"></div>
      <select id="repositoryAccount"></select>
      <input id="repositoryName" />
      <div id="repositoryParentRow">
        <input id="repositoryParent" />
        <button id="repositoryBrowseBtn"></button>
      </div>
      <div id="repositoryPublishRow">
        <input type="checkbox" id="repositoryPublish" />
      </div>
      <div id="repositoryRemoteFields">
        <input id="repositoryDescription" />
        <input type="checkbox" id="repositoryPrivate" />
      </div>
      <div id="repositoryHelp"></div>
      <div id="repositoryStatus"></div>
      <button id="repositoryConfirmBtn"></button>
      <button id="repositoryCloseBtn"></button>
      <button id="repositoryCancelBtn"></button>
      <button id="repositoryAccountsBtn"></button>
    </div>
    <div id="repoSettingsModal">
      <button class="repo-settings-tab" data-tab="remote"></button>
      <button class="repo-settings-tab" data-tab="ignore"></button>
      <div class="repo-settings-panel" data-tab-panel="remote"></div>
      <div class="repo-settings-panel" data-tab-panel="ignore"></div>
      <select id="repoSettingsAccount"></select>
      <input id="repoSettingsRemoteUrl" />
      <textarea id="repoSettingsGitignore"></textarea>
      <input id="repoSettingsGitUserName" />
      <input id="repoSettingsGitUserEmail" />
      <button id="repoSettingsSaveBtn"></button>
    </div>
  `;
  [
    'repoSettingsModal', 'repoSettingsAccount', 'repoSettingsRemoteUrl',
    'repoSettingsGitignore', 'repoSettingsGitUserName', 'repoSettingsGitUserEmail',
    'repoSettingsSaveBtn',
  ].forEach((id) => { mockEl[id] = document.getElementById(id); });
}

describe('repository.js', () => {
  beforeEach(() => {
    vi.resetModules();
    setupDom();
    Object.assign(mockAppState, {
      repositories: [{ id: 'r1', name: 'Alpha', path: '/alpha', accountId: 'a1' }],
      accounts: [{ id: 'a1', login: 'alice', host: 'github.com' }],
      activeRepoId: 'r1',
      defaultAccountId: 'a1',
    });
    mockGitState.credentials = { remotes: [] };
    mockInvoke.mockReset();
    mockOpenFolderDialog.mockReset();
    mockShowToast.mockReset();
    mockApplyAppState.mockReset();
    mockSyncActiveRepoView.mockReset().mockResolvedValue(undefined);
    mockOpenAccountsModal.mockReset();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('withLoading handles single/array buttons, missing setAttribute, and re-click guard', async () => {
    const { withLoading } = await import('../js/repository.js');
    const btn = document.createElement('button');
    let resolveFn;
    const p1 = withLoading([btn, null], () => new Promise((r) => { resolveFn = r; }));
    expect(btn.classList.contains('is-loading')).toBe(true);
    expect(btn.getAttribute('aria-busy')).toBe('true');

    // Re-click ignored
    const fn2 = vi.fn();
    await withLoading(btn, fn2);
    expect(fn2).not.toHaveBeenCalled();

    resolveFn('done');
    expect(await p1).toBe('done');
    expect(btn.classList.contains('is-loading')).toBe(false);
    expect(btn.hasAttribute('aria-busy')).toBe(false);

    // Button without setAttribute/removeAttribute
    const plainBtn = { classList: { contains: () => false, add: vi.fn(), remove: vi.fn() } };
    await withLoading(plainBtn, async () => 'ok');
    expect(plainBtn.classList.add).toHaveBeenCalledWith('is-loading');
    expect(plainBtn.classList.remove).toHaveBeenCalledWith('is-loading');
  });

  it('openRepositoryModal, closeRepositoryModal, hasOrigin, browse, and accounts button', async () => {
    const { openRepositoryModal, closeRepositoryModal, hasOrigin, repositoryUI } = await import('../js/repository.js');

    expect(hasOrigin()).toBe(false);
    mockGitState.credentials = { remotes: [{ name: 'origin' }] };
    expect(hasOrigin()).toBe(true);

    // publish mode blocked when origin exists
    await openRepositoryModal('publish');
    expect(repositoryUI.Modal.classList.contains('open')).toBe(false);

    // publish mode blocked when no active repo
    mockGitState.credentials = { remotes: [] };
    mockAppState.activeRepoId = null;
    await openRepositoryModal('publish');
    expect(repositoryUI.Modal.classList.contains('open')).toBe(false);

    // create mode with defaultAccountId null -> falls back to appState.accounts[0].id
    mockAppState.defaultAccountId = null;
    mockInvoke.mockRejectedValueOnce(new Error('no dir'));
    await openRepositoryModal('create');
    expect(repositoryUI.Modal.classList.contains('open')).toBe(true);
    expect(repositoryUI.ModalTitle.textContent).toBe('Create New Repository');
    expect(repositoryUI.Account.value).toBe('a1');

    // create mode with defaultAccountId set -> uses defaultAccountId
    mockAppState.defaultAccountId = 'a1';
    await openRepositoryModal('create');
    expect(repositoryUI.Account.value).toBe('a1');

    // create mode with no defaultAccountId and empty accounts -> hits '' fallback
    mockAppState.defaultAccountId = null;
    mockAppState.accounts = [];
    await openRepositoryModal('create');
    expect(repositoryUI.Account.value).toBe('');
    mockAppState.accounts = [{ id: 'a1', login: 'alice', host: 'github.com' }];
    mockAppState.defaultAccountId = 'a1';

    // Toggle publish checkbox updates form
    repositoryUI.Publish.checked = false;
    repositoryUI.Publish.onchange();
    expect(repositoryUI.ConfirmBtn.textContent).toBe('Create Repository');

    // Browse button
    mockOpenFolderDialog.mockResolvedValueOnce(null);
    await repositoryUI.BrowseBtn.onclick();
    mockOpenFolderDialog.mockResolvedValueOnce('/tmp/parent');
    await repositoryUI.BrowseBtn.onclick();
    expect(repositoryUI.Parent.value).toBe('/tmp/parent');

    // Backdrop click on child does not close; click on modal closes
    repositoryUI.Modal.onclick({ target: repositoryUI.Name });
    expect(repositoryUI.Modal.classList.contains('open')).toBe(true);
    repositoryUI.Modal.onclick({ target: repositoryUI.Modal });
    expect(repositoryUI.Modal.classList.contains('open')).toBe(false);

    // Accounts button closes modal and opens accounts modal
    await openRepositoryModal('create');
    repositoryUI.AccountsBtn.onclick();
    expect(repositoryUI.Modal.classList.contains('open')).toBe(false);
    expect(mockOpenAccountsModal).toHaveBeenCalled();

    // Account fallback when selected account not in list
    mockAppState.activeRepoId = 'r1';
    mockAppState.repositories[0].accountId = 'missing';
    await openRepositoryModal('publish');
    expect(repositoryUI.Account.value).toBe('a1');
    closeRepositoryModal();
  });

  it('confirm button validates input and handles create/publish success and failure flows', async () => {
    const { openRepositoryModal, closeRepositoryModal, repositoryUI } = await import('../js/repository.js');

    mockInvoke.mockResolvedValueOnce('/default/dir');
    await openRepositoryModal('create');
    expect(repositoryUI.Parent.value).toBe('/default/dir');

    // Invalid name
    repositoryUI.Name.value = '..';
    await repositoryUI.ConfirmBtn.onclick();
    expect(repositoryUI.Status.textContent).toContain('1-100 letters');

    // Missing parent dir in create mode
    repositoryUI.Name.value = 'my-repo';
    repositoryUI.Parent.value = '';
    await repositoryUI.ConfirmBtn.onclick();
    expect(repositoryUI.Status.textContent).toContain('parent folder');

    // Create + publish success
    repositoryUI.Parent.value = '/default/dir';
    repositoryUI.Publish.checked = true;
    mockInvoke
      .mockResolvedValueOnce({ id: 'r2', path: '/default/dir/my-repo' }) // create_repository
      .mockResolvedValueOnce('Published!') // publish_repository
      .mockResolvedValueOnce({ repositories: [], accounts: [] }); // get_app_state
    await repositoryUI.ConfirmBtn.onclick();
    expect(mockShowToast).toHaveBeenCalledWith('Published!');
    expect(repositoryUI.Modal.classList.contains('open')).toBe(false);

    // Create local only (publish = false) + refresh failure
    await openRepositoryModal('create');
    repositoryUI.Name.value = 'local-only';
    repositoryUI.Parent.value = '/default/dir';
    repositoryUI.Publish.checked = false;
    mockInvoke
      .mockResolvedValueOnce({ id: 'r3', path: '/default/dir/local-only' }) // create_repository
      .mockRejectedValueOnce(new Error('refresh boom')); // get_app_state
    await repositoryUI.ConfirmBtn.onclick();
    expect(repositoryUI.Status.textContent).toContain('Refresh failed: refresh boom');

    // Publish failure where origin was already created -> disables confirm button
    // Also exercise repositoryBusy guards on openRepositoryModal, closeRepositoryModal, and ConfirmBtn
    mockAppState.activeRepoId = 'r1';
    mockGitState.credentials = { remotes: [] };
    await openRepositoryModal('publish');
    repositoryUI.Name.value = 'Alpha';
    let rejectPublish;
    mockInvoke.mockReturnValueOnce(new Promise((_, rej) => { rejectPublish = rej; }));
    const publishPromise = repositoryUI.ConfirmBtn.onclick();
    await openRepositoryModal('create'); // guarded by repositoryBusy
    closeRepositoryModal(); // guarded by repositoryBusy
    repositoryUI.ConfirmBtn.classList.remove('is-loading');
    await repositoryUI.ConfirmBtn.onclick(); // hits inner if (repositoryBusy) return
    mockGitState.credentials = { remotes: [{ name: 'origin' }] };
    rejectPublish(new Error('push failed'));
    await publishPromise;
    expect(repositoryUI.Status.textContent).toBe('push failed');
    expect(repositoryUI.ConfirmBtn.disabled).toBe(true);

    // Publish mode with missing accountId -> hits !accountId with creating=false
    mockGitState.credentials = { remotes: [] };
    mockAppState.accounts = [];
    await openRepositoryModal('publish');
    repositoryUI.Name.value = 'Alpha';
    repositoryUI.Account.value = '';
    await repositoryUI.ConfirmBtn.onclick();
    expect(repositoryUI.Status.textContent).toBe('Select an account.');
  });

  it('switchRepoSettingsTab, openRepoSettingsModal, closeRepoSettingsModal, and saveRepoSettings', async () => {
    const { switchRepoSettingsTab, openRepoSettingsModal, closeRepoSettingsModal, saveRepoSettings } = await import('../js/repository.js');

    // No active repo
    mockAppState.activeRepoId = null;
    await openRepoSettingsModal();
    expect(mockShowToast).toHaveBeenCalledWith('Select a repository first', true);
    await saveRepoSettings(); // early return

    // Active repo: load settings success with empty fields, no repoSettingsAccount, null accounts, null accountId
    mockAppState.activeRepoId = 'r1';
    mockAppState.repositories[0].accountId = null;
    const savedAcctEl = mockEl.repoSettingsAccount;
    mockEl.repoSettingsAccount = null;
    mockInvoke.mockResolvedValueOnce({});
    await openRepoSettingsModal();
    expect(mockEl.repoSettingsRemoteUrl.value).toBe('');
    mockEl.repoSettingsAccount = savedAcctEl;
    mockAppState.accounts = null;
    mockInvoke.mockResolvedValueOnce({});
    await openRepoSettingsModal();
    mockAppState.accounts = [{ id: 'a1', login: 'alice', host: 'github.com' }];
    mockAppState.repositories[0].accountId = 'a1';

    // Active repo: load settings success with populated fields
    mockInvoke.mockResolvedValueOnce({
      remoteUrl: 'https://github.com/a/b.git',
      gitignore: 'node_modules/',
      gitUserName: 'Alice',
      gitUserEmail: 'alice@example.com',
    });
    await openRepoSettingsModal();
    expect(mockEl.repoSettingsRemoteUrl.value).toBe('https://github.com/a/b.git');
    expect(mockEl.repoSettingsGitignore.value).toBe('node_modules/');

    // Switch tab
    switchRepoSettingsTab('ignore');
    expect(mockEl.repoSettingsModal.querySelector('[data-tab="ignore"]').classList.contains('active')).toBe(true);

    // Stale open cancelled by closeRepoSettingsModal
    let resolveStale;
    mockInvoke.mockReturnValueOnce(new Promise((r) => { resolveStale = r; }));
    const pStale = openRepoSettingsModal();
    closeRepoSettingsModal();
    resolveStale({ remoteUrl: 'stale' });
    await pStale;
    expect(mockEl.repoSettingsRemoteUrl.value).toBe('');

    // Error while loading settings (open vs closed)
    mockInvoke.mockRejectedValueOnce(new Error('load fail'));
    await openRepoSettingsModal();
    expect(mockShowToast).toHaveBeenCalledWith('Failed to load repository settings: load fail', true);

    let rejectStale;
    mockInvoke.mockReturnValueOnce(new Promise((_, rej) => { rejectStale = rej; }));
    const pErrStale = openRepoSettingsModal();
    closeRepoSettingsModal();
    rejectStale(new Error('ignored'));
    await pErrStale;

    // saveRepoSettings: account changed -> bind_repo_account
    mockEl.repoSettingsAccount.value = '';
    mockInvoke
      .mockResolvedValueOnce(undefined) // git_save_repo_settings
      .mockResolvedValueOnce({ repositories: [], accounts: [] }); // bind_repo_account
    await saveRepoSettings();
    expect(mockInvoke).toHaveBeenCalledWith('bind_repo_account', { repoId: 'r1', accountId: null });
    expect(mockShowToast).toHaveBeenCalledWith('Repository settings saved');

    // saveRepoSettings: account unchanged -> get_app_state
    mockEl.repoSettingsAccount.value = 'a1';
    mockInvoke
      .mockResolvedValueOnce(undefined) // git_save_repo_settings
      .mockResolvedValueOnce({ repositories: [], accounts: [] }); // get_app_state
    await saveRepoSettings();
    expect(mockInvoke).toHaveBeenCalledWith('get_app_state');

    // saveRepoSettings when repoSettingsAccount is null and repo.accountId is null
    mockEl.repoSettingsAccount = null;
    mockAppState.repositories[0].accountId = null;
    mockInvoke
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce({ repositories: [], accounts: [] });
    await saveRepoSettings();

    // Missing repoSettingsModal
    mockEl.repoSettingsModal = null;
    switchRepoSettingsTab('remote');
    closeRepoSettingsModal();
  });
});
