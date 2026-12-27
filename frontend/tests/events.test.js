import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const mockInvoke = vi.fn();
const mockOpenFolderDialog = vi.fn();
const mockOpenUrlInBrowser = vi.fn();
const mockParseRustError = vi.fn((e) => ({ message: e?.message || String(e) }));
const mockShowToast = vi.fn();

const mockAppState = { repoFilter: '' };
const mockGetActiveRepo = vi.fn();
const mockGitState = {};

const mockCloseThemeModal = vi.fn();
const mockOpenThemeModal = vi.fn();
const mockResetZoom = vi.fn();
const mockZoomIn = vi.fn();
const mockZoomOut = vi.fn();

const mockApplyAppState = vi.fn();
const mockApplyRepoRailCollapsed = vi.fn();
const mockHandleAddLocalRepo = vi.fn();
const mockRenderRail = vi.fn();
const mockSyncActiveRepoView = vi.fn(async () => {});
const mockToggleRepoRail = vi.fn();

const mockCloseRepoSettingsModal = vi.fn();
const mockCloseRepositoryModal = vi.fn();
const mockOpenRepoSettingsModal = vi.fn();
const mockOpenRepositoryModal = vi.fn();
const mockRepositoryUI = { Modal: null };
const mockSaveRepoSettings = vi.fn(async () => {});
const mockSwitchRepoSettingsTab = vi.fn();
const mockWithLoading = vi.fn((_btn, fn) => fn());

const mockCloseAccountsModal = vi.fn();
const mockOpenAccountsModal = vi.fn();
const mockRenderAccountsList = vi.fn();

const mockCloseCloneModal = vi.fn();
const mockLoadCloneGithubRepos = vi.fn(async () => {});
const mockOpenCloneModal = vi.fn();
const mockRenderCloneGithubRepoList = vi.fn();
const mockSetCloneMode = vi.fn();

const mockBuildGitHubBranchUrl = vi.fn();
const mockIsBranchPublished = vi.fn(() => true);
const mockCloseCommitContextMenu = vi.fn();
const mockCopyWithToast = vi.fn();
const mockGetSelectedCommitsChronological = vi.fn(() => []);
const mockOpenFilePathContextMenu = vi.fn();
const mockOpenSimpleContextMenu = vi.fn();
const mockRefreshGitBranches = vi.fn(async () => {});
const mockRenderCommitRows = vi.fn();

const mockCloseHistoryActionModal = vi.fn();
const mockRefreshGitCommits = vi.fn(async () => {});
const mockRunRevertAction = vi.fn(async () => {});

const mockCloseCherryPickModal = vi.fn();
const mockConfirmCherryPickModal = vi.fn(async () => {});
const mockOpenCherryPickModal = vi.fn();
const mockRenderCherryPickBranchList = vi.fn();

const mockGetIncludedFiles = vi.fn(() => []);
const mockGetUnifiedChangedFiles = vi.fn(() => []);
const mockRenderChangesList = vi.fn();
const mockSelectAllChangedFiles = vi.fn(() => true);

const mockCloseConflictModal = vi.fn();
const mockCountConflictMarkerLines = vi.fn(() => 0);
const mockRefreshConflictModal = vi.fn(async () => {});
const mockRenderConflictFilesList = vi.fn();
const mockRenderConflictHunks = vi.fn();
const mockResolveConflictStrategy = vi.fn(async () => {});

const mockCloseCreateStashModal = vi.fn();
const mockCloseRenameStashModal = vi.fn();
const mockGetRenameStashTarget = vi.fn(() => 'stash@{0}');
const mockOpenCreateStashModal = vi.fn();
const mockRefreshAllGit = vi.fn(async () => {});
const mockRefreshGitStatus = vi.fn(async () => {});
const mockRunCherryPickAction = vi.fn(async () => {});
const mockRunRebaseAction = vi.fn(async () => {});
const mockRunStashAction = vi.fn(async () => {});
const mockSelectStash = vi.fn();
const mockSwitchGitTab = vi.fn();

const mockRefreshGitWorktrees = vi.fn();
const mockClosePrFindBar = vi.fn(() => false);
const mockClosePrModal = vi.fn();
const mockPrUI = { modal: null };

const mockCloseSettingsModal = vi.fn();
const mockLoadSettings = vi.fn(() => ({ externalEditor: 'Visual Studio Code', shell: 'Ghostty' }));
const mockSaveSettings = vi.fn();

const mockCloseGhExploreModal = vi.fn();
const mockCloseSearchableSelectPopup = vi.fn(() => false);

const mockActivateRelativeTab = vi.fn(async () => false);
const mockCloseActiveTab = vi.fn(async () => false);
const mockIsPrTabActive = vi.fn(() => false);
const mockReopenClosedTab = vi.fn();

const mockEl = {};

vi.mock('../js/utils.js', () => ({
  confirmDialog: (msg) => Promise.resolve(Boolean(window.confirm(msg))),
  debounce: (fn) => fn,
  escapeHtml: (s) => String(s),
  invoke: (...args) => mockInvoke(...args),
  openFolderDialog: (...args) => mockOpenFolderDialog(...args),
  openUrlInBrowser: (...args) => mockOpenUrlInBrowser(...args),
  parseRustError: (...args) => mockParseRustError(...args),
  showToast: (...args) => mockShowToast(...args),
}));

vi.mock('../js/state.js', () => ({
  appState: mockAppState,
  getActiveRepo: (...args) => mockGetActiveRepo(...args),
  gitState: mockGitState,
}));

vi.mock('../js/dom.js', () => ({ el: mockEl }));

vi.mock('../js/theme.js', () => ({
  closeThemeModal: (...args) => mockCloseThemeModal(...args),
  openThemeModal: (...args) => mockOpenThemeModal(...args),
  resetZoom: (...args) => mockResetZoom(...args),
  zoomIn: (...args) => mockZoomIn(...args),
  zoomOut: (...args) => mockZoomOut(...args),
}));

vi.mock('../js/rail.js', () => ({
  applyAppState: (...args) => mockApplyAppState(...args),
  applyRepoRailCollapsed: (...args) => mockApplyRepoRailCollapsed(...args),
  handleAddLocalRepo: (...args) => mockHandleAddLocalRepo(...args),
  renderRail: (...args) => mockRenderRail(...args),
  REPO_RAIL_COLLAPSED_KEY: 'repo-rail-collapsed',
  syncActiveRepoView: (...args) => mockSyncActiveRepoView(...args),
  toggleRepoRail: (...args) => mockToggleRepoRail(...args),
}));

vi.mock('../js/repository.js', () => ({
  closeRepoSettingsModal: (...args) => mockCloseRepoSettingsModal(...args),
  closeRepositoryModal: (...args) => mockCloseRepositoryModal(...args),
  openRepoSettingsModal: (...args) => mockOpenRepoSettingsModal(...args),
  openRepositoryModal: (...args) => mockOpenRepositoryModal(...args),
  repositoryUI: mockRepositoryUI,
  saveRepoSettings: (...args) => mockSaveRepoSettings(...args),
  switchRepoSettingsTab: (...args) => mockSwitchRepoSettingsTab(...args),
  withLoading: (...args) => mockWithLoading(...args),
}));

vi.mock('../js/accounts.js', () => ({
  closeAccountsModal: (...args) => mockCloseAccountsModal(...args),
  openAccountsModal: (...args) => mockOpenAccountsModal(...args),
  renderAccountsList: (...args) => mockRenderAccountsList(...args),
}));

vi.mock('../js/clone.js', () => ({
  closeCloneModal: (...args) => mockCloseCloneModal(...args),
  loadCloneGithubRepos: (...args) => mockLoadCloneGithubRepos(...args),
  openCloneModal: (...args) => mockOpenCloneModal(...args),
  renderCloneGithubRepoList: (...args) => mockRenderCloneGithubRepoList(...args),
  setCloneMode: (...args) => mockSetCloneMode(...args),
}));

vi.mock('../js/branches-commits.js', () => ({
  buildGitHubBranchUrl: (...args) => mockBuildGitHubBranchUrl(...args),
  closeCommitContextMenu: (...args) => mockCloseCommitContextMenu(...args),
  copyWithToast: (...args) => mockCopyWithToast(...args),
  getSelectedCommitsChronological: (...args) => mockGetSelectedCommitsChronological(...args),
  isBranchPublished: (...args) => mockIsBranchPublished(...args),
  openFilePathContextMenu: (...args) => mockOpenFilePathContextMenu(...args),
  openSimpleContextMenu: (...args) => mockOpenSimpleContextMenu(...args),
  refreshGitBranches: (...args) => mockRefreshGitBranches(...args),
  renderCommitRows: (...args) => mockRenderCommitRows(...args),
}));

vi.mock('../js/history-actions.js', () => ({
  closeHistoryActionModal: (...args) => mockCloseHistoryActionModal(...args),
  refreshGitCommits: (...args) => mockRefreshGitCommits(...args),
  runRevertAction: (...args) => mockRunRevertAction(...args),
}));

vi.mock('../js/cherry-pick.js', () => ({
  closeCherryPickModal: (...args) => mockCloseCherryPickModal(...args),
  confirmCherryPickModal: (...args) => mockConfirmCherryPickModal(...args),
  openCherryPickModal: (...args) => mockOpenCherryPickModal(...args),
  renderCherryPickBranchList: (...args) => mockRenderCherryPickBranchList(...args),
}));

vi.mock('../js/changes.js', () => ({
  getIncludedFiles: (...args) => mockGetIncludedFiles(...args),
  getUnifiedChangedFiles: (...args) => mockGetUnifiedChangedFiles(...args),
  renderChangesList: (...args) => mockRenderChangesList(...args),
  selectAllChangedFiles: (...args) => mockSelectAllChangedFiles(...args),
}));

vi.mock('../js/conflicts.js', () => ({
  closeConflictModal: (...args) => mockCloseConflictModal(...args),
  countConflictMarkerLines: (...args) => mockCountConflictMarkerLines(...args),
  refreshConflictModal: (...args) => mockRefreshConflictModal(...args),
  renderConflictFilesList: (...args) => mockRenderConflictFilesList(...args),
  renderConflictHunks: (...args) => mockRenderConflictHunks(...args),
  resolveConflictStrategy: (...args) => mockResolveConflictStrategy(...args),
}));

vi.mock('../js/stashes-sync.js', () => ({
  closeCreateStashModal: (...args) => mockCloseCreateStashModal(...args),
  closeRenameStashModal: (...args) => mockCloseRenameStashModal(...args),
  getRenameStashTarget: (...args) => mockGetRenameStashTarget(...args),
  openCreateStashModal: (...args) => mockOpenCreateStashModal(...args),
  refreshAllGit: (...args) => mockRefreshAllGit(...args),
  refreshGitStatus: (...args) => mockRefreshGitStatus(...args),
  runCherryPickAction: (...args) => mockRunCherryPickAction(...args),
  runRebaseAction: (...args) => mockRunRebaseAction(...args),
  runMergeAction: vi.fn(),
  runStashAction: (...args) => mockRunStashAction(...args),
  selectStash: (...args) => mockSelectStash(...args),
  switchGitTab: (...args) => mockSwitchGitTab(...args),
}));

vi.mock('../js/worktrees.js', () => ({
  refreshGitWorktrees: (...args) => mockRefreshGitWorktrees(...args),
}));

vi.mock('../js/pull-requests.js', () => ({
  closePrFindBar: (...args) => mockClosePrFindBar(...args),
  closePrModal: (...args) => mockClosePrModal(...args),
  prUI: mockPrUI,
}));

vi.mock('../js/settings-modal.js', () => ({
  closeSettingsModal: (...args) => mockCloseSettingsModal(...args),
  EDITOR_APP_MAP: {
    'Visual Studio Code': { app: 'vscode', label: 'VS Code' },
    Cursor: { app: 'cursor', label: 'Cursor' },
  },
  loadSettings: (...args) => mockLoadSettings(...args),
  saveSettings: (...args) => mockSaveSettings(...args),
}));

vi.mock('../js/gh-explore.js', () => ({
  closeGhExploreModal: (...args) => mockCloseGhExploreModal(...args),
}));

vi.mock('../js/searchable-select.js', () => ({
  closeSearchableSelectPopup: (...args) => mockCloseSearchableSelectPopup(...args),
}));

vi.mock('../js/tabs.js', () => ({
  activateRelativeTab: (...args) => mockActivateRelativeTab(...args),
  closeActiveTab: (...args) => mockCloseActiveTab(...args),
  isPrTabActive: (...args) => mockIsPrTabActive(...args),
  reopenClosedTab: (...args) => mockReopenClosedTab(...args),
}));

function mk(tag = 'div', id = '') {
  const node = document.createElement(tag);
  if (id) node.id = id;
  document.body.appendChild(node);
  return node;
}

function setupDomAndState() {
  document.body.innerHTML = '';
  document.body.className = '';
  Object.keys(mockEl).forEach((k) => delete mockEl[k]);

  Object.assign(mockGitState, {
    repoRoot: '/repo',
    activeTab: 'changes',
    branches: { current: 'main', defaultBranch: 'main', local: [{ name: 'main' }, { name: 'dev' }] },
    commits: [
      { author: 'Alice', authorEmail: 'alice@example.com' },
      { authorName: '', email: 'bob@example.com' },
      { author: 'Alice Dup', authorEmail: 'ALICE@example.com' },
    ],
    status: { branch: 'main', upstream: 'origin/main', staged: [], unstaged: [] },
    excludedPaths: new Set(),
    changesFilter: { text: '', modified: false },
    selectedFile: null,
    selectedStashRef: null,
    selectedCommitShas: [],
    commitSelectionAnchor: -1,
    cloneModal: { open: false, mode: 'github' },
    cpModal: { open: false, filter: '', targetBranch: '' },
    conflictModal: { open: false, editingFile: null, editingContent: '', operation: 'rebase' },
    historyActionModal: { open: false, onConfirm: null },
  });

  // Buttons & inputs in el
  const btnKeys = [
    'addLocalRepoBtn', 'welcomeAddRepoBtn', 'openCloneModalBtn', 'welcomeCloneBtn',
    'openAccountsBtn', 'toggleRepoRailBtn', 'welcomeAccountsBtn',
    'accountsModalCloseBtn', 'accountsDoneBtn', 'importGhCliBtn', 'patLoginBtn',
    'cloneModalCloseBtn', 'cloneCancelBtn', 'cloneManageAccountsBtn', 'cloneRefreshReposBtn',
    'cloneBrowseDirBtn', 'cloneConfirmBtn', 'refreshBtn',
    'openEditorBtn', 'openTerminalDefaultBtn', 'openFinderBtn', 'openGithubBtn',
    'openGithubActionsBtn', 'openGithubDeploymentsBtn', 'openGithubIssuesBtn',
    'openGithubPullsBtn', 'openGithubReleasesBtn', 'openGithubPackagesBtn',
    'repoSettingsBtn', 'repoSettingsCloseBtn', 'repoSettingsCancelBtn', 'repoSettingsSaveBtn',
    'worktreesRefreshBtn', 'newBranchBtn', 'branchPanelCancelBtn',
    'renameBranchBtn', 'renameBranchCloseBtn', 'renameBranchCancelBtn', 'renameBranchConfirmBtn',
    'deleteBranchBtn', 'deleteBranchCloseBtn', 'deleteBranchCancelBtn', 'deleteBranchConfirmBtn',
    'createBranchConfirmBtn', 'rebaseOpenBtn', 'rebaseCancelBtn', 'rebaseConfirmBtn', 'mergeCancelBtn', 'mergeConfirmBtn',
    'commitBtn', 'changesFilterBtn', 'changesFilterCloseBtn',
    'pushHeaderBtn', 'publishBtn', 'forcePushHeaderBtn', 'forcePushBtn',
    'fetchBtn', 'pullBtn', 'toggleSquashBtn', 'squashConfirmBtn',
    'stashPushBtn', 'changesStashAllBtn',
    'createStashCloseBtn', 'createStashCancelBtn', 'createStashConfirmBtn',
    'renameStashCloseBtn', 'renameStashCancelBtn', 'renameStashConfirmBtn',
    'selectionCherryPickBtn', 'selectionClearBtn',
    'cpModalCloseBtn', 'cpCancelBtn', 'cpConfirmBtn',
    'conflictModalCloseBtn', 'conflictCloseFooterBtn', 'conflictRecheckBtn',
    'resolverCloseBtn', 'resolverUseOursBtn', 'resolverUseTheirsBtn', 'resolverSaveBtn',
    'conflictAbortBtn', 'conflictContinueBtn',
    'histActionCloseBtn', 'histActionCancelBtn', 'histActionConfirmBtn',
    'openThemeModalBtn', 'themeModalCloseBtn', 'themeDoneBtn',
  ];
  btnKeys.forEach((k) => { mockEl[k] = mk('button'); });

  const inputKeys = [
    'repoFilterInput', 'patHostInput', 'patTokenInput', 'cloneRepoSearch',
    'cloneUrlInput', 'cloneParentDirInput', 'cloneFolderNameInput',
    'newBranchInput', 'renameBranchInput', 'commitSummary', 'commitDesc',
    'changesFilterInput', 'squashCount', 'squashMessage', 'stashMessage',
    'createStashMessage', 'renameStashInput', 'cpBranchFilter',
  ];
  inputKeys.forEach((k) => { mockEl[k] = mk('input'); });

  const checkKeys = [
    'cloneConfigureIdentity', 'deleteBranchForceCheck', 'skipHuskyCheck',
    'changesSelectAllCheckbox', 'stashAll', 'stashUntracked',
    'createStashAll', 'createStashUntracked',
  ];
  checkKeys.forEach((k) => {
    const cb = mk('input');
    cb.type = 'checkbox';
    mockEl[k] = cb;
  });

  const selectKeys = [
    'cloneAccountSelect', 'branchSelect', 'newBranchBase', 'rebaseTargetSelect', 'historyBranchSelect',
  ];
  selectKeys.forEach((k) => {
    const sel = mk('select');
    ['main', 'dev', 'origin/feat'].forEach((v) => {
      const o = document.createElement('option');
      o.value = v;
      o.textContent = v;
      sel.appendChild(o);
    });
    sel.value = 'main';
    mockEl[k] = sel;
  });

  const divKeys = [
    'appShell', 'accountsModal', 'cloneModal', 'cloneStatusText',
    'openEditorLabel', 'openTerminalLabel', 'repoSettingsModal', 'gitView',
    'changesDiffHead', 'repoPath', 'repoName', 'branchPanel', 'rebasePanel',
    'renameBranchModal', 'renameBranchMessage', 'renameBranchError',
    'deleteBranchModal', 'deleteBranchMessage', 'deleteBranchTargetNote', 'deleteBranchError',
    'changesFilterPopover', 'squashBox', 'createStashModal', 'createStashError',
    'renameStashModal', 'renameStashError', 'cpModal', 'conflictModal',
    'inlineResolver', 'resolverHunks', 'histActionModal', 'histActionFields',
    'commitContextMenu', 'commitsList', 'changesList', 'stashesList', 'themeModal',
  ];
  divKeys.forEach((k) => { mockEl[k] = mk('div'); });
  mockEl.resolverTextarea = mk('textarea');
  mockEl.changesFilterPopover.hidden = true;
  mockEl.changesFilterPopover.innerHTML = '<input type="checkbox" data-filter-key="modified" />';
  mockEl.repoSettingsModal.innerHTML = '<button class="repo-settings-tab" data-tab="general">General</button>';
  mockEl.gitView.innerHTML = '<button data-git-tab="changes" class="active">Changes</button><button data-git-tab="history">History</button>';

  // Direct getElementById elements
  mk('button', 'openCreateRepoBtn');
  mk('button', 'welcomeCreateRepoBtn');
  mk('button', 'publishRepositoryBtn');
  mk('button', 'openShortcutsHelpBtn');

  const repoAddBtn = mk('button', 'repoAddDropdownBtn');
  const repoAddMenu = mk('div', 'repoAddMenu');
  repoAddMenu.style.display = 'none';

  [
    ['gitBranchMenuBtn', 'gitBranchMenu'],
    ['gitPushMenuBtn', 'gitPushMenu'],
    ['gitOpenInMenuBtn', 'gitOpenInMenu'],
    ['gitOpenTerminalMenuBtn', 'gitOpenTerminalMenu'],
    ['gitGithubMenuBtn', 'gitGithubMenu'],
  ].forEach(([bId, mId]) => {
    mk('button', bId);
    const m = mk('div', mId);
    m.style.display = 'none';
  });

  document.getElementById('gitOpenInMenu').innerHTML =
    '<button data-open-editor="cursor" data-editor-name="Cursor">Cursor</button><span class="non-btn">x</span>';
  document.getElementById('gitOpenTerminalMenu').innerHTML =
    '<button data-open-terminal="iterm2" data-terminal-name="iTerm2">iTerm2</button><span class="non-btn">x</span>';

  const cloneTab = mk('button');
  cloneTab.setAttribute('data-clone-tab', 'url');

  mk('button', 'gitCommitGearBtn');
  const gearMenu = mk('div', 'gitCommitGearMenu');
  gearMenu.style.display = 'none';
  mk('button', 'gitCoAuthorsToggleBtn');
  const coRow = mk('div', 'gitCoAuthorsRow');
  coRow.style.display = 'none';
  const coInput = document.createElement('input');
  coInput.id = 'gitCoAuthorsInput';
  const coPop = document.createElement('div');
  coPop.id = 'gitCoAuthorsPopover';
  coPop.style.display = 'none';
  coRow.appendChild(coInput);
  coRow.appendChild(coPop);

  ['gitOptPushAfter', 'gitOptSignoff', 'gitOptAllowEmpty'].forEach((id) => {
    const cb = mk('input', id);
    cb.type = 'checkbox';
  });

  mockRepositoryUI.Modal = mk('div');
  mockPrUI.modal = mk('div');

  return { repoAddBtn, repoAddMenu };
}

const flush = () => new Promise((r) => setTimeout(r, 0));

describe('events.js', () => {
  let addedDocListeners = [];
  let addedWinListeners = [];
  const origDocAdd = document.addEventListener.bind(document);
  const origWinAdd = window.addEventListener.bind(window);

  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    addedDocListeners = [];
    addedWinListeners = [];
    vi.spyOn(document, 'addEventListener').mockImplementation((type, fn, opts) => {
      addedDocListeners.push([type, fn, opts]);
      return origDocAdd(type, fn, opts);
    });
    vi.spyOn(window, 'addEventListener').mockImplementation((type, fn, opts) => {
      addedWinListeners.push([type, fn, opts]);
      return origWinAdd(type, fn, opts);
    });
    localStorage.clear();
    mockRefreshGitStatus.mockReset();
    mockRefreshGitStatus.mockResolvedValue(undefined);
    mockRefreshAllGit.mockReset();
    mockRefreshAllGit.mockResolvedValue(undefined);
    mockGetActiveRepo.mockReset();
    mockGetActiveRepo.mockReturnValue({ id: 'r1', accountId: 'acc1', path: '/repo' });
    mockInvoke.mockReset();
    mockInvoke.mockResolvedValue({});
    mockLoadSettings.mockReturnValue({ externalEditor: 'Visual Studio Code', shell: 'Ghostty' });
    mockCloseSearchableSelectPopup.mockReturnValue(false);
    mockClosePrFindBar.mockReturnValue(false);
    mockActivateRelativeTab.mockResolvedValue(false);
    mockCloseActiveTab.mockResolvedValue(false);
    mockIsPrTabActive.mockReturnValue(false);
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    setupDomAndState();
  });

  afterEach(() => {
    addedDocListeners.forEach(([type, fn, opts]) => document.removeEventListener(type, fn, opts));
    addedWinListeners.forEach(([type, fn, opts]) => window.removeEventListener(type, fn, opts));
    vi.restoreAllMocks();
    window.history.replaceState({}, '', '/');
  });

  it('wires rail, create/publish, filter, repoAddMenu, and header dropdowns', async () => {
    await import('../js/events.js');

    document.getElementById('openCreateRepoBtn').click();
    document.getElementById('welcomeCreateRepoBtn').click();
    document.getElementById('publishRepositoryBtn').click();
    expect(mockOpenRepositoryModal).toHaveBeenCalledWith('create');
    expect(mockOpenRepositoryModal).toHaveBeenCalledWith('publish');

    mockEl.repoFilterInput.value = 'abc';
    mockEl.repoFilterInput.oninput();
    expect(mockAppState.repoFilter).toBe('abc');
    expect(mockRenderRail).toHaveBeenCalled();

    // repoAddDropdownBtn toggle open/close + menu click + outside click
    const addBtn = document.getElementById('repoAddDropdownBtn');
    const addMenu = document.getElementById('repoAddMenu');
    addBtn.click();
    expect(addMenu.style.display).toBe('block');
    addBtn.click();
    expect(addMenu.style.display).toBe('none');
    addBtn.click();
    addMenu.click();
    expect(addMenu.style.display).toBe('none');
    addBtn.click();
    document.body.click();
    expect(addMenu.style.display).toBe('none');

    // Header dropdowns: open one, open another closes first, toggle same closes, menu click & outside click
    const bBtn = document.getElementById('gitBranchMenuBtn');
    const bMenu = document.getElementById('gitBranchMenu');
    const pBtn = document.getElementById('gitPushMenuBtn');
    const pMenu = document.getElementById('gitPushMenu');
    bBtn.click();
    expect(bMenu.style.display).toBe('block');
    pBtn.click();
    expect(bMenu.style.display).toBe('none');
    expect(pMenu.style.display).toBe('block');
    pBtn.click();
    expect(pMenu.style.display).toBe('none');
    bBtn.click();
    bMenu.click();
    expect(bMenu.style.display).toBe('none');
    bBtn.click();
    document.body.click();
    expect(bMenu.style.display).toBe('none');
  });

  it('wires accounts and clone modal events', async () => {
    await import('../js/events.js');

    // Accounts backdrop
    mockEl.accountsModal.onclick({ target: mockEl.accountsModal });
    expect(mockCloseAccountsModal).toHaveBeenCalledTimes(1);
    mockEl.accountsModal.onclick({ target: document.body });
    expect(mockCloseAccountsModal).toHaveBeenCalledTimes(1);

    // importGhCliBtn success (with and without active repo) & error
    mockInvoke.mockResolvedValueOnce([{ id: '1' }]).mockResolvedValueOnce({ accounts: [] });
    mockRefreshGitStatus.mockRejectedValueOnce(new Error('ignore'));
    await mockEl.importGhCliBtn.onclick();
    expect(mockShowToast).toHaveBeenCalledWith('Imported 1 account(s) from gh CLI');

    mockInvoke.mockRejectedValueOnce(new Error('gh fail'));
    await mockEl.importGhCliBtn.onclick();
    expect(mockShowToast).toHaveBeenCalledWith('gh fail');

    // patLoginBtn empty token, success, error
    mockEl.patTokenInput.value = '  ';
    await mockEl.patLoginBtn.onclick();
    expect(mockShowToast).toHaveBeenCalledWith('Please enter a Personal Access Token');

    mockEl.patHostInput.value = '';
    mockEl.patTokenInput.value = 'ghp_123';
    mockInvoke.mockResolvedValueOnce({ login: 'octocat' }).mockResolvedValueOnce({ accounts: [] });
    mockRefreshGitStatus.mockRejectedValueOnce(new Error('ignore'));
    await mockEl.patLoginBtn.onclick();
    expect(mockShowToast).toHaveBeenCalledWith('Signed in as @octocat');

    mockEl.patTokenInput.value = 'ghp_bad';
    mockInvoke.mockRejectedValueOnce(new Error('bad pat'));
    await mockEl.patLoginBtn.onclick();
    expect(mockShowToast).toHaveBeenCalledWith('bad pat');

    // Clone modal
    mockEl.cloneModal.onclick({ target: mockEl.cloneModal });
    expect(mockCloseCloneModal).toHaveBeenCalledTimes(1);
    mockEl.cloneManageAccountsBtn.onclick();
    expect(mockOpenAccountsModal).toHaveBeenCalled();

    document.querySelector('[data-clone-tab]').onclick();
    expect(mockSetCloneMode).toHaveBeenCalledWith('url');

    mockGitState.cloneModal.mode = 'github';
    mockEl.cloneAccountSelect.onchange();
    expect(mockLoadCloneGithubRepos).toHaveBeenCalledTimes(1);
    mockGitState.cloneModal.mode = 'url';
    mockEl.cloneAccountSelect.onchange();
    expect(mockLoadCloneGithubRepos).toHaveBeenCalledTimes(1);

    mockEl.cloneRefreshReposBtn.onclick();
    expect(mockLoadCloneGithubRepos).toHaveBeenCalledTimes(2);

    mockEl.cloneUrlInput.value = 'https://github.com/acme/my-repo.git/';
    mockEl.cloneUrlInput.oninput();
    expect(mockEl.cloneFolderNameInput.value).toBe('my-repo');
    mockEl.cloneUrlInput.value = '   ';
    mockEl.cloneUrlInput.oninput();

    mockOpenFolderDialog.mockResolvedValueOnce('/dest');
    await mockEl.cloneBrowseDirBtn.onclick();
    expect(mockEl.cloneParentDirInput.value).toBe('/dest');
    mockOpenFolderDialog.mockResolvedValueOnce(null);
    await mockEl.cloneBrowseDirBtn.onclick();

    // cloneConfirmBtn: missing url, missing parentDir, success, error
    mockEl.cloneUrlInput.value = '';
    await mockEl.cloneConfirmBtn.onclick();
    expect(mockShowToast).toHaveBeenCalledWith('Please select a repository or enter a Git URL');

    mockEl.cloneUrlInput.value = 'https://github.com/acme/r.git';
    mockEl.cloneParentDirInput.value = '';
    await mockEl.cloneConfirmBtn.onclick();
    expect(mockShowToast).toHaveBeenCalledWith('Please choose a destination folder');

    mockEl.cloneParentDirInput.value = '/dest';
    mockInvoke.mockResolvedValueOnce({ name: 'r' }).mockResolvedValueOnce({});
    await mockEl.cloneConfirmBtn.onclick();
    expect(mockShowToast).toHaveBeenCalledWith('Cloned r');

    mockInvoke.mockRejectedValueOnce(new Error('clone boom'));
    await mockEl.cloneConfirmBtn.onclick();
    expect(mockShowToast).toHaveBeenCalledWith('Clone failed: clone boom');
  });

  it('wires external open buttons, repo settings, tabs, worktrees, and context menus', async () => {
    mockLoadSettings.mockReturnValue({ externalEditor: 'Unknown', shell: 'Unknown' });
    await import('../js/events.js');

    // refreshBtn error
    mockRefreshAllGit.mockRejectedValueOnce(new Error('ref err'));
    mockEl.refreshBtn.onclick();
    await flush();
    expect(mockShowToast).toHaveBeenCalledWith('ref err');

    // settings-changed event
    window.dispatchEvent(new Event('git-studio-settings-changed'));

    // openEditorBtn & gitOpenInMenu
    mockInvoke.mockRejectedValue(new Error('open err'));
    mockEl.openEditorBtn.onclick();
    document.querySelector('#gitOpenInMenu [data-open-editor]').click();
    document.querySelector('#gitOpenInMenu .non-btn').click();
    mockEl.openTerminalDefaultBtn.onclick();
    document.querySelector('#gitOpenTerminalMenu [data-open-terminal]').click();
    document.querySelector('#gitOpenTerminalMenu .non-btn').click();
    mockEl.openFinderBtn.onclick();
    mockEl.openGithubBtn.onclick();
    mockEl.openGithubActionsBtn.onclick();
    mockEl.openGithubDeploymentsBtn.onclick();
    mockEl.openGithubIssuesBtn.onclick();
    mockEl.openGithubPullsBtn.onclick();
    mockEl.openGithubReleasesBtn.onclick();
    mockEl.openGithubPackagesBtn.onclick();
    await flush();
    expect(mockSaveSettings).toHaveBeenCalled();

    // repo settings
    mockEl.repoSettingsBtn.onclick();
    mockEl.repoSettingsCloseBtn.onclick();
    mockEl.repoSettingsCancelBtn.onclick();
    mockSaveRepoSettings.mockRejectedValueOnce(new Error('rs err'));
    mockEl.repoSettingsSaveBtn.onclick();
    await flush();
    mockEl.repoSettingsModal.querySelector('.repo-settings-tab').onclick();
    mockEl.repoSettingsModal.onclick({ target: mockEl.repoSettingsModal });
    mockEl.repoSettingsModal.onclick({ target: document.body });
    expect(mockOpenRepoSettingsModal).toHaveBeenCalled();
    expect(mockSwitchRepoSettingsTab).toHaveBeenCalledWith('general');

    // git tabs & worktrees
    mockEl.gitView.querySelector('[data-git-tab="history"]').onclick();
    expect(mockSwitchGitTab).toHaveBeenCalledWith('history');
    mockEl.worktreesRefreshBtn.onclick();
    expect(mockRefreshGitWorktrees).toHaveBeenCalled();

    // changesDiffHead contextmenu
    mockEl.changesDiffHead.oncontextmenu({ preventDefault: vi.fn(), stopPropagation: vi.fn(), clientX: 1, clientY: 2 });
    expect(mockOpenFilePathContextMenu).not.toHaveBeenCalled();
    mockGitState.selectedFile = { path: 'a.js' };
    mockEl.changesDiffHead.oncontextmenu({ preventDefault: vi.fn(), stopPropagation: vi.fn(), clientX: 1, clientY: 2 });
    expect(mockOpenFilePathContextMenu).toHaveBeenCalledWith(1, 2, 'a.js');

    // branchSelect contextmenu (local + published + githubUrl)
    mockIsBranchPublished.mockReturnValueOnce(true);
    mockBuildGitHubBranchUrl.mockReturnValueOnce('https://github.com/a/b/tree/main');
    mockEl.branchSelect.oncontextmenu({ preventDefault: vi.fn(), stopPropagation: vi.fn(), clientX: 5, clientY: 6 });
    const items = mockOpenSimpleContextMenu.mock.calls[0][3];
    items[0].onClick(); // Rename
    items[1].onClick(); // Copy
    items[2].onClick(); // View on GitHub
    items[4].onClick(); // Delete
    expect(mockCopyWithToast).toHaveBeenCalledWith('main', 'Copied branch name');
    expect(mockOpenUrlInBrowser).toHaveBeenCalledWith('https://github.com/a/b/tree/main');

    // branchSelect contextmenu (unpublished local branch hides View Branch on GitHub)
    mockIsBranchPublished.mockReturnValueOnce(false);
    mockEl.branchSelect.oncontextmenu({ preventDefault: vi.fn(), stopPropagation: vi.fn(), clientX: 5, clientY: 6 });
    const unpublishedItems = mockOpenSimpleContextMenu.mock.calls[1][3];
    expect(unpublishedItems.some((item) => item.label === 'View Branch on GitHub')).toBe(false);

    // branchSelect contextmenu (remote + no githubUrl)
    mockEl.branchSelect.value = 'origin/feat';
    mockIsBranchPublished.mockReturnValueOnce(true);
    mockBuildGitHubBranchUrl.mockReturnValueOnce(null);
    mockEl.branchSelect.oncontextmenu({ preventDefault: vi.fn(), stopPropagation: vi.fn(), clientX: 5, clientY: 6 });
    const items2 = mockOpenSimpleContextMenu.mock.calls[2][3];
    items2[2].onClick();

    // repoPath / repoName contextmenu & click
    mockEl.repoPath.oncontextmenu({ preventDefault: vi.fn(), stopPropagation: vi.fn(), clientX: 1, clientY: 2 });
    mockOpenSimpleContextMenu.mock.calls[3][3][0].onClick();
    mockEl.repoPath.onclick();
    expect(mockCopyWithToast).toHaveBeenCalledWith('/repo', 'Copied repository path');
  });

  it('wires branch switch, create, rebase, rename, and delete modals', async () => {
    await import('../js/events.js');

    // branchSelect onchange: in-flight guard + success + error
    let resolveSwitch;
    mockInvoke.mockReturnValueOnce(new Promise((r) => { resolveSwitch = r; }));
    const p = mockEl.branchSelect.onchange();
    await mockEl.branchSelect.onchange(); // ignored while in-flight
    resolveSwitch();
    await p;
    expect(mockShowToast).toHaveBeenCalledWith('Switched to main');

    mockInvoke.mockRejectedValueOnce(new Error('sw err'));
    await mockEl.branchSelect.onchange();
    expect(mockRefreshGitBranches).toHaveBeenCalled();

    // newBranchBtn, cancel, createBranchConfirmBtn
    mockEl.newBranchBtn.onclick();
    mockEl.branchPanelCancelBtn.onclick();
    mockEl.newBranchInput.value = 'feat';
    mockInvoke.mockResolvedValueOnce(undefined);
    await mockEl.createBranchConfirmBtn.onclick();
    expect(mockShowToast).toHaveBeenCalledWith('Created & checked out feat');

    mockInvoke.mockRejectedValueOnce(new Error('br err'));
    await mockEl.createBranchConfirmBtn.onclick();
    expect(mockShowToast).toHaveBeenCalledWith('Branch error: br err');

    // rebase panel
    mockEl.rebaseOpenBtn.onclick();
    mockEl.rebaseCancelBtn.onclick();
    await mockEl.rebaseConfirmBtn.onclick();
    expect(mockRunRebaseAction).toHaveBeenCalledWith('start', 'main');

    // renameBranchModal: no active branch, open, keydown, confirm empty/same/success/error
    mockGitState.branches = null;
    mockEl.renameBranchBtn.onclick();
    expect(mockShowToast).toHaveBeenCalledWith('No active branch selected to rename');

    // confirm with empty renameBranchTarget
    await mockEl.renameBranchConfirmBtn.onclick();

    mockGitState.branches = { current: 'main', defaultBranch: 'main', local: [{ name: 'main' }, { name: 'dev' }] };
    mockEl.renameBranchBtn.onclick();
    await flush();
    mockEl.renameBranchModal.onclick({ target: mockEl.renameBranchModal });
    mockEl.renameBranchBtn.onclick();
    mockEl.renameBranchInput.onkeydown({ key: 'Enter', preventDefault: vi.fn() });
    mockEl.renameBranchInput.onkeydown({ key: 'a', preventDefault: vi.fn() });

    mockEl.renameBranchBtn.onclick();
    mockEl.renameBranchInput.value = '   ';
    await mockEl.renameBranchConfirmBtn.onclick();
    expect(mockEl.renameBranchError.style.display).toBe('block');

    mockEl.renameBranchInput.value = 'main';
    await mockEl.renameBranchConfirmBtn.onclick();
    expect(mockEl.renameBranchModal.classList.contains('open')).toBe(false);

    mockEl.renameBranchBtn.onclick();
    mockEl.renameBranchInput.value = 'main2';
    mockInvoke.mockResolvedValueOnce('main2');
    await mockEl.renameBranchConfirmBtn.onclick();
    expect(mockShowToast).toHaveBeenCalledWith('Renamed branch "main" to "main2"');

    mockEl.renameBranchBtn.onclick();
    mockEl.renameBranchInput.value = 'main3';
    mockInvoke.mockRejectedValueOnce(new Error('ren err'));
    await mockEl.renameBranchConfirmBtn.onclick();
    expect(mockEl.renameBranchError.textContent).toBe('ren err');

    // deleteBranchModal: no branch, only local branch, fallback via defaultBranch/candidate/first
    mockGitState.branches = null;
    mockEl.deleteBranchBtn.onclick();
    await mockEl.deleteBranchConfirmBtn.onclick(); // empty target

    mockGitState.branches = { current: 'main', local: [{ name: 'main' }] };
    mockEl.deleteBranchBtn.onclick();
    expect(mockShowToast).toHaveBeenCalledWith('Cannot delete the only local branch in this repository');

    // fallback via defaultBranch
    mockGitState.branches = { current: 'feat', defaultBranch: 'main', local: [{ name: 'feat' }, { name: 'main' }] };
    mockEl.deleteBranchBtn.onclick();
    mockEl.deleteBranchModal.onclick({ target: mockEl.deleteBranchModal });

    // fallback via candidate ('develop')
    mockGitState.branches = { current: 'feat', defaultBranch: '', local: [{ name: 'feat' }, { name: 'develop' }] };
    mockEl.deleteBranchBtn.onclick();

    // fallback via localNames[0]
    mockGitState.branches = { current: 'feat', defaultBranch: '', local: [{ name: 'feat' }, { name: 'custom' }] };
    mockEl.deleteBranchBtn.onclick();
    mockInvoke.mockResolvedValueOnce({ deletedBranch: 'feat', currentBranch: 'custom' });
    await mockEl.deleteBranchConfirmBtn.onclick();
    expect(mockShowToast).toHaveBeenCalledWith('Deleted local branch "feat" and switched to "custom"');

    // delete error
    mockEl.deleteBranchBtn.onclick();
    mockInvoke.mockRejectedValueOnce(new Error('del err'));
    await mockEl.deleteBranchConfirmBtn.onclick();
    expect(mockEl.deleteBranchError.textContent).toBe('del err');
  });

  it('wires commit gear, co-authors, commit, changes filter, push/fetch/pull, squash, and stashes', async () => {
    await import('../js/events.js');

    // Commit gear menu
    const gearBtn = document.getElementById('gitCommitGearBtn');
    const gearMenu = document.getElementById('gitCommitGearMenu');
    gearBtn.click();
    expect(gearMenu.style.display).toBe('block');
    document.body.click();
    expect(gearMenu.style.display).toBe('none');
    gearBtn.click();
    gearBtn.click();
    expect(gearMenu.style.display).toBe('none');

    // Co-authors
    const coToggle = document.getElementById('gitCoAuthorsToggleBtn');
    const coRow = document.getElementById('gitCoAuthorsRow');
    const coInput = document.getElementById('gitCoAuthorsInput');
    const coPop = document.getElementById('gitCoAuthorsPopover');
    coToggle.onclick();
    expect(coRow.style.display).toBe('block');
    expect(coPop.style.display).toBe('block');
    // Click first suggestion twice (tests duplicate check)
    coPop.querySelector('button').click();
    expect(coInput.value).toContain('Alice <alice@example.com>');
    coInput.value = 'Alice <alice@example.com>, @bob';
    coInput.oninput();
    coPop.querySelector('button').click();
    // No matches hides popover; also test null commits and commit without email
    mockGitState.commits = [{ author: 'NoEmail' }];
    coInput.value = '';
    coInput.oninput();
    expect(coPop.style.display).toBe('none');
    mockGitState.commits = null;
    coInput.oninput();
    expect(coPop.style.display).toBe('none');
    mockGitState.commits = [{ author: 'Alice', authorEmail: 'alice@example.com' }];
    // Outside click hides popover
    coInput.value = '';
    coInput.onfocus();
    expect(coPop.style.display).toBe('block');
    document.body.click();
    expect(coPop.style.display).toBe('none');
    coToggle.click();
    expect(coRow.style.display).toBe('none');

    // Commit button
    mockEl.commitSummary.value = '';
    await mockEl.commitBtn.onclick();
    expect(mockShowToast).toHaveBeenCalledWith('Please enter a commit summary');

    mockEl.commitSummary.value = 'feat: test';
    mockGetIncludedFiles.mockReturnValueOnce([]);
    await mockEl.commitBtn.onclick();
    expect(mockShowToast).toHaveBeenCalledWith('Please select at least one file to commit');

    mockGetIncludedFiles.mockReturnValue([{ path: 'a.js' }]);
    mockGitState.status = {
      branch: 'main',
      upstream: 'origin/main',
      staged: [{ path: 'b.js' }],
      unstaged: [{ path: 'a.js' }],
    };
    mockGitState.excludedPaths = new Set(['b.js']);
    coInput.value = 'Alice <alice@example.com>';
    mockEl.skipHuskyCheck.checked = true;
    mockInvoke.mockResolvedValue(undefined);
    await mockEl.commitBtn.onclick();
    expect(mockShowToast).toHaveBeenCalledWith('Committed changes (bypassed hooks)');

    // Commit with pushAfter
    mockEl.commitSummary.value = 'feat: push';
    document.getElementById('gitOptPushAfter').checked = true;
    mockEl.skipHuskyCheck.checked = false;
    mockInvoke.mockResolvedValueOnce(undefined).mockResolvedValueOnce(undefined).mockResolvedValueOnce(undefined).mockResolvedValueOnce({ branch: 'main', published: false });
    await mockEl.commitBtn.onclick();

    // Commit error
    mockEl.commitSummary.value = 'feat: fail';
    mockInvoke.mockRejectedValueOnce(new Error('commit boom'));
    await mockEl.commitBtn.onclick();
    expect(mockShowToast).toHaveBeenCalledWith('Commit failed: commit boom');

    // Changes filter & select-all (with status and with null status)
    mockEl.changesFilterBtn.click();
    expect(mockEl.changesFilterPopover.hidden).toBe(false);
    const filterCb = mockEl.changesFilterPopover.querySelector('input[data-filter-key]');
    filterCb.checked = true;
    filterCb.onchange();
    expect(mockRenderChangesList).toHaveBeenCalled();
    mockGitState.status = null;
    filterCb.onchange();
    mockEl.changesFilterInput.value = 'foo';
    mockEl.changesFilterInput.oninput();
    mockEl.changesSelectAllCheckbox.checked = false;
    mockEl.changesSelectAllCheckbox.onchange();
    mockGitState.status = { branch: 'main', upstream: 'origin/main', staged: [], unstaged: [] };
    mockEl.changesFilterCloseBtn.click();
    expect(mockEl.changesFilterPopover.hidden).toBe(true);
    mockEl.changesFilterBtn.click();
    document.body.click();
    expect(mockEl.changesFilterPopover.hidden).toBe(true);

    mockEl.changesFilterInput.value = 'foo';
    mockEl.changesFilterInput.oninput();
    mockGetUnifiedChangedFiles.mockReturnValue([{ path: 'x.js' }]);
    mockEl.changesSelectAllCheckbox.checked = false;
    mockEl.changesSelectAllCheckbox.onchange();
    expect(mockGitState.excludedPaths.has('x.js')).toBe(true);
    mockEl.changesSelectAllCheckbox.checked = true;
    mockEl.changesSelectAllCheckbox.onchange();
    expect(mockGitState.excludedPaths.size).toBe(0);

    // Push / Publish / Force push
    window.confirm.mockReturnValueOnce(false);
    await mockEl.forcePushHeaderBtn.onclick(); // cancelled

    mockInvoke.mockResolvedValueOnce({ branch: 'main', published: true });
    mockEl.skipHuskyCheck.checked = true;
    await mockEl.forcePushBtn.onclick();
    expect(mockShowToast).toHaveBeenCalledWith('Force published main (skipped Husky)');

    mockInvoke.mockResolvedValueOnce({ branch: 'main', published: false });
    mockEl.skipHuskyCheck.checked = false;
    await mockEl.forcePushBtn.onclick();
    expect(mockShowToast).toHaveBeenCalledWith('Force pushed main');

    mockInvoke.mockResolvedValueOnce({ branch: 'main', published: true });
    mockGetActiveRepo.mockReturnValueOnce(null);
    await mockEl.publishBtn.onclick();
    expect(mockShowToast).toHaveBeenCalledWith('Published main');

    mockInvoke.mockRejectedValueOnce(new Error('push err'));
    await mockEl.pushHeaderBtn.onclick();
    expect(mockShowToast).toHaveBeenCalledWith('Push failed: push err');

    mockInvoke.mockRejectedValueOnce(new Error('fpush err'));
    await mockEl.forcePushBtn.onclick();
    expect(mockShowToast).toHaveBeenCalledWith('Force push failed: fpush err');

    // Fetch & Pull
    mockInvoke.mockResolvedValueOnce(undefined);
    await mockEl.fetchBtn.onclick();
    expect(mockShowToast).toHaveBeenCalledWith('Fetched remotes');
    mockGetActiveRepo.mockReturnValueOnce(null);
    mockInvoke.mockRejectedValueOnce(new Error('fetch err'));
    await mockEl.fetchBtn.onclick();
    expect(mockShowToast).toHaveBeenCalledWith('Fetch failed: fetch err');

    mockInvoke.mockResolvedValueOnce(undefined);
    await mockEl.pullBtn.onclick();
    expect(mockShowToast).toHaveBeenCalledWith('Pulled latest changes');
    mockGetActiveRepo.mockReturnValueOnce(null);
    mockInvoke.mockRejectedValueOnce(new Error('pull err'));
    await mockEl.pullBtn.onclick();
    expect(mockShowToast).toHaveBeenCalledWith('Pull failed: pull err');

    // History & Squash
    mockRefreshGitCommits.mockRejectedValueOnce(new Error('hc err'));
    mockEl.historyBranchSelect.onchange();
    await flush();
    mockGitState.selectedCommitShas = ['a1', 'a2', 'a3'];
    mockEl.toggleSquashBtn.onclick();
    expect(mockEl.squashBox.style.display).toBe('flex');
    expect(mockEl.squashCount.value).toBe('3');
    mockEl.toggleSquashBtn.onclick();
    expect(mockEl.squashBox.style.display).toBe('none');
    mockGitState.selectedCommitShas = [];

    mockEl.squashCount.value = '2';
    mockEl.squashMessage.value = 'squashed';
    mockInvoke.mockResolvedValueOnce('ok');
    await mockEl.squashConfirmBtn.onclick();
    expect(mockShowToast).toHaveBeenCalledWith('Squashed last 2 commits');

    mockInvoke.mockResolvedValueOnce('Inspect or remove it at: /tmp/rec');
    await mockEl.squashConfirmBtn.onclick();
    expect(mockShowToast).toHaveBeenCalledWith('Squash succeeded; recovery workspace retained at: /tmp/rec');

    mockInvoke.mockRejectedValueOnce(new Error('sq err'));
    mockRefreshAllGit.mockRejectedValueOnce(new Error('ref2 err'));
    await mockEl.squashConfirmBtn.onclick();
    expect(mockShowToast).toHaveBeenCalledWith('Squash failed: sq err');

    // Stashes
    mockEl.stashAll.checked = true;
    mockEl.stashAll.onchange();
    expect(mockEl.stashUntracked.disabled).toBe(true);
    mockEl.stashAll.checked = false;
    mockEl.stashAll.onchange();
    expect(mockEl.stashUntracked.disabled).toBe(false);

    mockEl.stashPushBtn.onclick();
    mockEl.changesStashAllBtn.onclick();
    expect(mockOpenCreateStashModal).toHaveBeenCalledTimes(2);

    mockEl.createStashAll.checked = true;
    mockEl.createStashAll.onchange();
    mockEl.createStashAll.checked = false;
    mockEl.createStashAll.onchange();
    mockEl.createStashModal.onclick({ target: mockEl.createStashModal });
    mockEl.createStashMessage.onkeydown({ key: 'Enter', preventDefault: vi.fn() });
    mockEl.createStashMessage.onkeydown({ key: 'a', preventDefault: vi.fn() });

    mockEl.createStashMessage.value = 'wip';
    mockInvoke.mockResolvedValueOnce(undefined);
    await mockEl.createStashConfirmBtn.onclick();
    expect(mockShowToast).toHaveBeenCalledWith('Stashed: wip');

    mockEl.createStashMessage.value = '';
    mockInvoke.mockResolvedValueOnce(undefined);
    await mockEl.createStashConfirmBtn.onclick();
    expect(mockShowToast).toHaveBeenCalledWith('Changes stashed');

    mockInvoke.mockRejectedValueOnce(new Error('st err'));
    await mockEl.createStashConfirmBtn.onclick();
    expect(mockEl.createStashError.textContent).toBe('st err');

    // Rename stash
    mockEl.renameStashModal.onclick({ target: mockEl.renameStashModal });
    mockEl.renameStashInput.onkeydown({ key: 'Enter', preventDefault: vi.fn() });
    mockEl.renameStashInput.onkeydown({ key: 'a', preventDefault: vi.fn() });
    mockEl.renameStashInput.value = '  ';
    await mockEl.renameStashConfirmBtn.onclick();
    expect(mockEl.renameStashError.style.display).toBe('block');

    mockGitState.selectedStashRef = 'stash@{0}';
    mockEl.renameStashInput.value = 'new-stash';
    mockInvoke.mockResolvedValueOnce(undefined);
    await mockEl.renameStashConfirmBtn.onclick();
    expect(mockSelectStash).toHaveBeenCalledWith('stash@{0}');

    mockInvoke.mockRejectedValueOnce(new Error('rst err'));
    await mockEl.renameStashConfirmBtn.onclick();
    expect(mockEl.renameStashError.textContent).toBe('rst err');
  });

  it('wires selection, cherry-pick, conflict, history action, and theme modals', async () => {
    await import('../js/events.js');

    // Selection & cherry-pick
    mockGetSelectedCommitsChronological.mockReturnValueOnce([]);
    mockEl.selectionCherryPickBtn.onclick();
    mockGetSelectedCommitsChronological.mockReturnValueOnce([{ sha: '1' }]);
    mockEl.selectionCherryPickBtn.onclick();
    expect(mockOpenCherryPickModal).toHaveBeenCalledWith([{ sha: '1' }]);
    mockEl.selectionClearBtn.onclick();
    expect(mockRenderCommitRows).toHaveBeenCalled();

    mockEl.cpModal.onclick({ target: mockEl.cpModal });
    mockEl.cpBranchFilter.value = 'dev';
    mockEl.cpBranchFilter.oninput();
    expect(mockRenderCherryPickBranchList).toHaveBeenCalled();
    mockGitState.cpModal.targetBranch = 'dev';
    mockEl.cpBranchFilter.onkeydown({ key: 'Enter', preventDefault: vi.fn() });
    mockEl.cpBranchFilter.onkeydown({ key: 'a', preventDefault: vi.fn() });
    await mockEl.cpConfirmBtn.onclick();
    expect(mockConfirmCherryPickModal).toHaveBeenCalled();

    // Conflict modal
    mockEl.conflictModal.onclick({ target: mockEl.conflictModal });
    await mockEl.conflictRecheckBtn.onclick();
    expect(mockRefreshConflictModal).toHaveBeenCalled();
    mockEl.resolverCloseBtn.onclick();
    expect(mockRenderConflictFilesList).toHaveBeenCalled();
    mockEl.resolverTextarea.value = 'abc';
    mockEl.resolverTextarea.oninput();
    expect(mockRenderConflictHunks).toHaveBeenCalledWith('abc');

    mockEl.resolverUseOursBtn.onclick();
    mockEl.resolverUseTheirsBtn.onclick();
    mockEl.resolverSaveBtn.onclick();
    mockGitState.conflictModal.editingFile = 'a.js';
    mockEl.resolverUseOursBtn.onclick();
    mockEl.resolverUseTheirsBtn.onclick();
    mockCountConflictMarkerLines.mockReturnValueOnce(0);
    mockEl.resolverSaveBtn.onclick();
    mockCountConflictMarkerLines.mockReturnValueOnce(2);
    window.confirm.mockReturnValueOnce(false);
    await mockEl.resolverSaveBtn.onclick();
    mockCountConflictMarkerLines.mockReturnValueOnce(2);
    window.confirm.mockReturnValueOnce(true);
    await mockEl.resolverSaveBtn.onclick();
    expect(mockResolveConflictStrategy).toHaveBeenCalledWith('a.js', 'content-allow-markers', 'abc');

    for (const op of ['rebase', 'merge', 'cherry-pick', 'revert', 'other']) {
      mockGitState.conflictModal.operation = op;
      await mockEl.conflictAbortBtn.onclick();
      await mockEl.conflictContinueBtn.onclick();
    }
    expect(mockRunCherryPickAction).toHaveBeenCalled();
    expect(mockRunRevertAction).toHaveBeenCalled();

    // History action modal
    mockEl.histActionModal.onclick({ target: mockEl.histActionModal });
    await mockEl.histActionConfirmBtn.onclick(); // no onConfirm
    mockGitState.historyActionModal.open = true;
    mockGitState.historyActionModal.onConfirm = vi.fn().mockRejectedValueOnce(new Error('ha err'));
    await mockEl.histActionConfirmBtn.onclick();
    expect(mockShowToast).toHaveBeenCalledWith('Action failed: ha err');
    mockGitState.historyActionModal.open = false;
    mockGitState.historyActionModal.onConfirm = vi.fn().mockResolvedValueOnce(undefined);
    await mockEl.histActionConfirmBtn.onclick();

    const textInp = document.createElement('input');
    mockEl.histActionFields.appendChild(textInp);
    textInp.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    const cbInp = document.createElement('input');
    cbInp.type = 'checkbox';
    mockEl.histActionFields.appendChild(cbInp);
    cbInp.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));

    // Commit context menu dismissal
    mockEl.commitContextMenu.classList.add('open');
    document.body.click();
    expect(mockCloseCommitContextMenu).toHaveBeenCalled();

    // Theme modal & shortcuts help
    window.handleMenuAction = vi.fn();
    document.getElementById('openShortcutsHelpBtn').click();
    expect(window.handleMenuAction).toHaveBeenCalledWith('show-keyboard-shortcuts');
    delete window.handleMenuAction;
    document.getElementById('openShortcutsHelpBtn').click();
    mockEl.themeModal.onclick({ target: mockEl.themeModal });
    expect(mockCloseThemeModal).toHaveBeenCalled();
  });

  it('handles closeTopmostPopup priority chain, closeCurrentWindowSafe, handleCloseTabOrPopup, and cycleWorkspaceOrGitTab', async () => {
    const mod = await import('../js/events.js');

    // 1. closeSearchableSelectPopup
    mockCloseSearchableSelectPopup.mockReturnValueOnce(true);
    expect(await mod.handleCloseTabOrPopup()).toBe(true);

    // 2. commitContextMenu
    mockEl.commitContextMenu.classList.add('open');
    expect(await mod.handleCloseTabOrPopup()).toBe(true);
    mockEl.commitContextMenu.classList.remove('open');

    // 3. settingsAddAccountMenu
    const saMenu = mk('div', 'settingsAddAccountMenu');
    saMenu.classList.add('open');
    expect(await mod.handleCloseTabOrPopup()).toBe(true);

    // 4. header dropdown
    document.getElementById('gitBranchMenu').style.display = 'block';
    expect(await mod.handleCloseTabOrPopup()).toBe(true);

    // 5. repoAddMenu
    document.getElementById('repoAddMenu').style.display = 'block';
    expect(await mod.handleCloseTabOrPopup()).toBe(true);

    // 6. commitGearMenu
    document.getElementById('gitCommitGearMenu').style.display = 'block';
    expect(await mod.handleCloseTabOrPopup()).toBe(true);

    // 7. coAuthorsPopover
    document.getElementById('gitCoAuthorsPopover').style.display = 'block';
    expect(await mod.handleCloseTabOrPopup()).toBe(true);

    // 8. changesFilterPopover
    mockEl.changesFilterPopover.hidden = false;
    expect(await mod.handleCloseTabOrPopup()).toBe(true);

    // 9. closePrFindBar
    mockClosePrFindBar.mockReturnValueOnce(true);
    expect(await mod.handleCloseTabOrPopup()).toBe(true);

    // 10. keyboardShortcutsModal
    const ks = mk('div', 'keyboardShortcutsModal');
    ks.classList.add('open');
    expect(await mod.handleCloseTabOrPopup()).toBe(true);

    // 11. appUpdaterModal (disabled close btn vs enabled)
    const upd = mk('div', 'appUpdaterModal');
    upd.classList.add('open');
    const updClose = document.createElement('button');
    updClose.id = 'updaterCloseBtn';
    updClose.disabled = true;
    upd.appendChild(updClose);
    expect(await mod.handleCloseTabOrPopup()).toBe(true);
    expect(upd.classList.contains('open')).toBe(true);
    updClose.disabled = false;
    expect(await mod.handleCloseTabOrPopup()).toBe(true);
    expect(upd.classList.contains('open')).toBe(false);

    // 12. settingsModal
    const sm = mk('div', 'settingsModal');
    sm.classList.add('open');
    expect(await mod.handleCloseTabOrPopup()).toBe(true);
    sm.classList.remove('open');

    // 13. prUI.modal
    mockPrUI.modal.classList.add('open');
    expect(await mod.handleCloseTabOrPopup()).toBe(true);
    mockPrUI.modal.classList.remove('open');

    // 14. ghExploreModal
    const gh = mk('div', 'ghExploreModal');
    gh.classList.add('open');
    expect(await mod.handleCloseTabOrPopup()).toBe(true);
    gh.classList.remove('open');

    // 15..25 modals & panels
    mockEl.repoSettingsModal.classList.add('open');
    expect(await mod.handleCloseTabOrPopup()).toBe(true);
    mockEl.repoSettingsModal.classList.remove('open');

    mockEl.createStashModal.classList.add('open');
    expect(await mod.handleCloseTabOrPopup()).toBe(true);
    mockEl.createStashModal.classList.remove('open');

    mockEl.renameStashModal.classList.add('open');
    expect(await mod.handleCloseTabOrPopup()).toBe(true);
    mockEl.renameStashModal.classList.remove('open');

    mockEl.renameBranchModal.classList.add('open');
    expect(await mod.handleCloseTabOrPopup()).toBe(true);
    mockEl.renameBranchModal.classList.remove('open');

    mockEl.deleteBranchModal.classList.add('open');
    expect(await mod.handleCloseTabOrPopup()).toBe(true);
    mockEl.deleteBranchModal.classList.remove('open');

    mockGitState.historyActionModal.open = true;
    expect(await mod.handleCloseTabOrPopup()).toBe(true);
    mockGitState.historyActionModal.open = false;

    mockGitState.cpModal.open = true;
    expect(await mod.handleCloseTabOrPopup()).toBe(true);
    mockGitState.cpModal.open = false;

    mockGitState.conflictModal.open = true;
    mockEl.inlineResolver.classList.add('open');
    expect(await mod.handleCloseTabOrPopup()).toBe(true);
    expect(await mod.handleCloseTabOrPopup()).toBe(true);
    mockGitState.conflictModal.open = false;

    mockGitState.cloneModal.open = true;
    expect(await mod.handleCloseTabOrPopup()).toBe(true);
    mockGitState.cloneModal.open = false;

    mockRepositoryUI.Modal.classList.add('open');
    expect(await mod.handleCloseTabOrPopup()).toBe(true);
    mockRepositoryUI.Modal.classList.remove('open');

    mockEl.accountsModal.classList.add('open');
    expect(await mod.handleCloseTabOrPopup()).toBe(true);
    mockEl.accountsModal.classList.remove('open');

    mockEl.themeModal.classList.add('open');
    expect(await mod.handleCloseTabOrPopup()).toBe(true);
    mockEl.themeModal.classList.remove('open');

    mockEl.branchPanel.classList.add('visible');
    expect(await mod.handleCloseTabOrPopup()).toBe(true);

    mockEl.rebasePanel.classList.add('visible');
    expect(await mod.handleCloseTabOrPopup()).toBe(true);

    mockEl.squashBox.style.display = 'flex';
    expect(await mod.handleCloseTabOrPopup()).toBe(true);

    // closeActiveTab true
    mockCloseActiveTab.mockResolvedValueOnce(true);
    expect(await mod.handleCloseTabOrPopup()).toBe(true);

    // No window param -> false
    expect(await mod.handleCloseTabOrPopup()).toBe(false);

    // ?window=pr -> Tauri webviewWindow close, error fallback to window.close, no window.close
    window.history.replaceState({}, '', '/?window=pr');
    const closeFn = vi.fn(async () => {});
    window.__TAURI__ = { webviewWindow: { getCurrentWebviewWindow: () => ({ close: closeFn }) } };
    expect(await mod.handleCloseTabOrPopup()).toBe(true);
    expect(closeFn).toHaveBeenCalled();

    window.__TAURI__ = { window: { getCurrentWindow: () => ({ close: () => Promise.reject(new Error('fail')) }) } };
    const winClose = vi.spyOn(window, 'close').mockImplementation(() => {});
    expect(await mod.handleCloseTabOrPopup()).toBe(true);
    expect(winClose).toHaveBeenCalled();

    window.__TAURI__ = {};
    const origClose = window.close;
    Object.defineProperty(window, 'close', { value: undefined, configurable: true });
    expect(await mod.handleCloseTabOrPopup()).toBe(false);
    Object.defineProperty(window, 'close', { value: origClose, configurable: true });

    // cycleWorkspaceOrGitTab
    mockActivateRelativeTab.mockResolvedValueOnce(true);
    expect(await mod.cycleWorkspaceOrGitTab(1)).toBe(true);

    mockGetActiveRepo.mockReturnValueOnce(null);
    expect(await mod.cycleWorkspaceOrGitTab(1)).toBe(false);

    mockGitState.activeTab = 'unknown';
    expect(await mod.cycleWorkspaceOrGitTab(1)).toBe(true);
    expect(mockSwitchGitTab).toHaveBeenCalledWith('history');
  });

  it('handles all global keydown shortcuts, list navigation, and space checkbox toggle', async () => {
    await import('../js/events.js');

    const fireKey = (opts, target = document.body) => {
      target.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...opts }));
    };

    // Ctrl+Tab & Ctrl+Shift+Tab
    fireKey({ key: 'Tab', ctrlKey: true });
    fireKey({ key: 'Tab', ctrlKey: true, shiftKey: true });

    // Alt+Cmd+ArrowRight / ArrowLeft
    fireKey({ key: 'ArrowRight', metaKey: true, altKey: true });
    fireKey({ key: 'ArrowLeft', metaKey: true, altKey: true });

    // Alt+Shift+Cmd+T
    fireKey({ key: 'T', metaKey: true, altKey: true, shiftKey: true });
    expect(mockReopenClosedTab).toHaveBeenCalled();

    // Cmd+W
    fireKey({ key: 'w', metaKey: true });

    // Shift+Cmd+] / [
    fireKey({ key: ']', metaKey: true, shiftKey: true });
    fireKey({ key: '[', metaKey: true, shiftKey: true });

    // Cmd+1..5
    fireKey({ key: '2', metaKey: true });
    expect(mockSwitchGitTab).toHaveBeenCalledWith('history');

    // Cmd+/
    window.handleMenuAction = vi.fn();
    fireKey({ key: '/', metaKey: true });
    expect(window.handleMenuAction).toHaveBeenCalledWith('show-keyboard-shortcuts');
    const ks = mk('div', 'keyboardShortcutsModal');
    ks.classList.add('open');
    fireKey({ key: '/', metaKey: true });
    expect(ks.classList.contains('open')).toBe(false);

    // Cmd+Shift+F
    fireKey({ key: 'F', metaKey: true, shiftKey: true });

    // Cmd+K
    mockEl.appShell.classList.add('repo-rail-collapsed');
    fireKey({ key: 'k', metaKey: true });
    expect(mockApplyRepoRailCollapsed).toHaveBeenCalledWith(false, { persist: true });

    // Cmd+Enter in commitSummary
    const commitSpy = vi.fn();
    mockEl.commitBtn.addEventListener('click', commitSpy);
    fireKey({ key: 'Enter', metaKey: true }, mockEl.commitSummary);
    expect(commitSpy).toHaveBeenCalledTimes(1);

    // Zoom keys
    fireKey({ key: '=', metaKey: true });
    fireKey({ key: '-', metaKey: true });
    fireKey({ key: '0', metaKey: true });
    expect(mockZoomIn).toHaveBeenCalled();
    expect(mockZoomOut).toHaveBeenCalled();
    expect(mockResetZoom).toHaveBeenCalled();

    // F5
    const refSpy = vi.fn();
    mockEl.refreshBtn.addEventListener('click', refSpy);
    fireKey({ key: 'F5' });
    expect(refSpy).toHaveBeenCalledTimes(1);

    // Escape: closes popup, then blurs editable element, then no-op on body
    mockEl.branchPanel.classList.add('visible');
    fireKey({ key: 'Escape' });
    expect(mockEl.branchPanel.classList.contains('visible')).toBe(false);
    const blurSpy = vi.spyOn(mockEl.commitSummary, 'blur');
    fireKey({ key: 'Escape' }, mockEl.commitSummary);
    expect(blurSpy).toHaveBeenCalled();
    fireKey({ key: 'Escape' });

    // List navigation on changes, history, stashes
    const addRows = (container, attr) => {
      container.innerHTML = '';
      for (let i = 0; i < 2; i++) {
        const r = document.createElement('div');
        r.className = 'git-item';
        if (attr) r.setAttribute(attr, String(i));
        r.scrollIntoView = vi.fn();
        r.addEventListener('click', () => {
          container.querySelectorAll('.git-item').forEach((x) => x.classList.remove('active'));
          r.classList.add('active');
        });
        container.appendChild(r);
      }
    };

    // Changes tab (empty then populated)
    mockGitState.activeTab = 'changes';
    mockSelectAllChangedFiles.mockClear();
    fireKey({ key: 'a', metaKey: true });
    fireKey({ key: 'a', ctrlKey: true });
    expect(mockSelectAllChangedFiles).toHaveBeenCalledTimes(2);
    // Cmd+A inside an input does NOT hijack text selection
    fireKey({ key: 'a', metaKey: true }, mockEl.commitSummary);
    expect(mockSelectAllChangedFiles).toHaveBeenCalledTimes(2);

    fireKey({ key: 'ArrowDown' });
    addRows(mockEl.changesList, 'data-path');
    fireKey({ key: 'j' }); // selects 0
    fireKey({ key: 'ArrowDown' }); // selects 1
    fireKey({ key: 'k' }); // selects 0

    // History tab (empty then populated)
    mockGitState.activeTab = 'history';
    fireKey({ key: 'ArrowDown' });
    addRows(mockEl.commitsList, 'data-commit-idx');
    fireKey({ key: 'ArrowUp' }); // selects last
    fireKey({ key: 'ArrowUp' }); // selects 0

    // Stashes tab (empty then populated)
    mockGitState.activeTab = 'stashes';
    fireKey({ key: 'ArrowDown' });
    addRows(mockEl.stashesList, null);
    fireKey({ key: 'ArrowDown' }); // selects 0
    fireKey({ key: 'ArrowDown' }); // selects 1

    // Other tab / no repo
    mockGitState.activeTab = 'search';
    fireKey({ key: 'ArrowDown' });
    mockGetActiveRepo.mockReturnValueOnce(null);
    fireKey({ key: 'ArrowDown' });

    // Spacebar toggleActiveChangedFileCheckbox
    mockGitState.activeTab = 'changes';
    mockEl.changesList.innerHTML = '';
    fireKey({ key: ' ' }); // no row
    mockEl.changesList.innerHTML = '<div class="changes-file-row"></div>';
    fireKey({ key: ' ' }); // no checkbox
    mockEl.changesList.innerHTML = '<div class="changes-file-row active"><input type="checkbox" class="changes-file-checkbox" /></div>';
    fireKey({ key: ' ' });
    expect(mockEl.changesList.querySelector('.changes-file-checkbox').checked).toBe(true);
    mockGitState.activeTab = 'history';
    fireKey({ key: ' ' });

    // Additional keydown branches
    fireKey({ key: 'x', metaKey: true, altKey: true, shiftKey: true });
    delete window.handleMenuAction;
    fireKey({ key: '/', metaKey: true });
    fireKey({ key: 'Enter', metaKey: true }, mockEl.commitDesc);
    fireKey({ key: 'Enter', metaKey: true }, document.getElementById('gitCoAuthorsInput'));
    fireKey({ key: 'Enter', metaKey: true }, document.body);
    fireKey({ key: 'Enter', metaKey: true }, mockEl.repoFilterInput);
    mockEl.refreshBtn.disabled = true;
    fireKey({ key: 'F5' });
    mockGitState.activeTab = '';
    fireKey({ key: 'ArrowUp' });
    mockGitState.activeTab = 'changes';
    mockEl.changesList.innerHTML = '<div class="git-item" data-path="a"></div>';
    mockEl.changesList.firstChild.scrollIntoView = vi.fn();
    fireKey({ key: 'ArrowUp' }); // curIdx === -1, delta < 0
    mockGitState.activeTab = 'history';
    mockEl.commitsList.innerHTML = '<div class="git-item" data-commit-idx="0"></div>';
    mockEl.commitsList.firstChild.scrollIntoView = vi.fn();
    fireKey({ key: 'ArrowDown' }); // curIdx === -1, delta > 0
    mockGitState.activeTab = 'stashes';
    mockEl.stashesList.innerHTML = '<div class="git-item"></div>';
    mockEl.stashesList.firstChild.scrollIntoView = vi.fn();
    fireKey({ key: 'ArrowUp' }); // curIdx === -1, delta < 0
    mockGitState.activeTab = 'search';
    fireKey({ key: 'ArrowUp' }); // returns false
    mockGitState.activeTab = '';
    fireKey({ key: ' ' });
  });

  it('covers minimal optional DOM elements and edge-case branches', async () => {
    // Remove optional elements before importing events.js
    mockEl.toggleRepoRailBtn = null;
    mockEl.openEditorLabel = null;
    mockEl.openEditorBtn = mk('button');
    mockEl.openTerminalLabel = null;
    mockEl.openTerminalDefaultBtn = mk('button');
    mockEl.repoSettingsBtn = null;
    mockEl.repoSettingsCloseBtn = null;
    mockEl.repoSettingsCancelBtn = null;
    mockEl.repoSettingsSaveBtn = null;
    mockEl.repoSettingsModal = null;
    mockEl.worktreesRefreshBtn = null;
    mockEl.changesFilterBtn = null;
    mockEl.changesFilterCloseBtn = null;
    mockEl.changesFilterPopover = null;
    mockEl.changesFilterInput = null;
    mockEl.changesSelectAllCheckbox = null;
    mockEl.appShell = null;
    mockEl.repoFilterInput = mk('input');
    document.getElementById('repoAddDropdownBtn').remove();
    document.getElementById('gitBranchMenuBtn').remove();
    document.getElementById('gitCommitGearBtn').remove();
    document.getElementById('gitCoAuthorsToggleBtn').remove();
    document.getElementById('gitCoAuthorsInput').remove();
    document.getElementById('openShortcutsHelpBtn').remove();

    const mod = await import('../js/events.js');

    // Non-backdrop clicks on modals
    const child = document.body;
    mockEl.cloneModal.onclick({ target: child });
    mockEl.renameBranchModal.onclick({ target: child });
    mockEl.deleteBranchModal.onclick({ target: child });
    mockEl.createStashModal.onclick({ target: child });
    mockEl.renameStashModal.onclick({ target: child });
    mockEl.cpModal.onclick({ target: child });
    mockEl.conflictModal.onclick({ target: child });
    mockEl.histActionModal.onclick({ target: child });
    mockEl.themeModal.onclick({ target: child });

    // importGhCliBtn without active repo (success) & patLoginBtn with active repo
    mockGetActiveRepo.mockReturnValueOnce(null);
    mockInvoke.mockResolvedValueOnce([]).mockResolvedValueOnce({});
    await mockEl.importGhCliBtn.onclick();

    mockEl.patTokenInput.value = 'tok';
    mockGetActiveRepo.mockReturnValueOnce(null);
    mockInvoke.mockResolvedValueOnce({ login: 'u' }).mockResolvedValueOnce({});
    await mockEl.patLoginBtn.onclick();

    // cloneConfirmBtn with empty accountSelect
    mockEl.cloneAccountSelect.innerHTML = '';
    mockEl.cloneUrlInput.value = 'https://github.com/a/b.git';
    mockEl.cloneParentDirInput.value = '/tmp';
    mockInvoke.mockResolvedValueOnce({ name: 'b' }).mockResolvedValueOnce({});
    await mockEl.cloneConfirmBtn.onclick();

    // branchSelect contextmenu with null branches and null renameBranchBtn
    mockGitState.branches = null;
    mockEl.renameBranchBtn = null;
    mockEl.branchSelect.oncontextmenu({ preventDefault: vi.fn(), stopPropagation: vi.fn(), clientX: 0, clientY: 0 });
    mockOpenSimpleContextMenu.mock.calls[0][3][0].onClick();

    // deleteBranchModal with non-active branch (from contextmenu) and null branches
    mockGitState.branches = { current: 'main', local: [{ name: 'main' }, { name: 'dev' }] };
    mockEl.branchSelect.value = 'dev';
    mockEl.branchSelect.oncontextmenu({ preventDefault: vi.fn(), stopPropagation: vi.fn(), clientX: 0, clientY: 0 });
    mockOpenSimpleContextMenu.mock.calls[1][3][4].onClick(); // opens delete modal for 'dev' (non-active)
    mockInvoke.mockResolvedValueOnce({ deletedBranch: 'dev', currentBranch: 'main' });
    await mockEl.deleteBranchConfirmBtn.onclick();

    // commitBtn with null status & no coAuthorsInput
    mockEl.commitSummary.value = 'msg';
    mockGetIncludedFiles.mockReturnValueOnce([{ path: 'a.js' }]);
    mockGitState.status = null;
    mockInvoke.mockResolvedValue(undefined);
    await mockEl.commitBtn.onclick();

    // doPushOrPublish with null status
    mockInvoke.mockResolvedValueOnce({ branch: 'main', published: false });
    await mockEl.pushHeaderBtn.onclick();

    // renameStashConfirmBtn when wasSelected is false
    mockGitState.selectedStashRef = 'stash@{1}';
    mockEl.renameStashInput.value = 'renamed';
    mockInvoke.mockResolvedValueOnce(undefined);
    await mockEl.renameStashConfirmBtn.onclick();

    // cycleWorkspaceOrGitTab with empty activeTab
    mockGitState.activeTab = '';
    expect(await mod.cycleWorkspaceOrGitTab(1)).toBe(true);

    // Cmd+K with null appShell & null repoFilterInput
    mockEl.repoFilterInput = null;
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', metaKey: true, bubbles: true }));

    // syncExternalOpenButtons with null openEditorBtn / openTerminalDefaultBtn
    mockEl.openEditorBtn = null;
    mockEl.openTerminalDefaultBtn = null;
    window.dispatchEvent(new Event('git-studio-settings-changed'));

    // branchSelect contextmenu with 1 local branch, and openDeleteBranchModal with null branches & missing local
    mockGitState.branches = { current: 'main', local: [{ name: 'main' }] };
    mockEl.branchSelect.value = 'main';
    mockEl.branchSelect.oncontextmenu({ preventDefault: vi.fn(), stopPropagation: vi.fn(), clientX: 0, clientY: 0 });
    mockGitState.branches = null;
    mockOpenSimpleContextMenu.mock.calls[mockOpenSimpleContextMenu.mock.calls.length - 1][3][4].onClick();
    mockGitState.branches = { current: 'other' };
    mockOpenSimpleContextMenu.mock.calls[mockOpenSimpleContextMenu.mock.calls.length - 1][3][4].onClick();
    mockGitState.branches = null;
    mockInvoke.mockResolvedValueOnce({ deletedBranch: 'main', currentBranch: 'other' });
    await mockEl.deleteBranchConfirmBtn.onclick();

    // closeTopmostPopup when repoAddMenu / commitGearMenu / changesFilterPopover open without their buttons
    document.getElementById('repoAddMenu').style.display = 'block';
    expect(await mod.handleCloseTabOrPopup()).toBe(true);
    document.getElementById('gitCommitGearMenu').style.display = 'block';
    expect(await mod.handleCloseTabOrPopup()).toBe(true);
    mockEl.changesFilterPopover = mk('div');
    mockEl.changesFilterPopover.hidden = false;
    expect(await mod.handleCloseTabOrPopup()).toBe(true);
  });

  it('covers coAuthorsPopover null and changesFilterCloseBtn null branches', async () => {
    mockEl.changesFilterCloseBtn = null;
    document.getElementById('gitCoAuthorsPopover').remove();
    await import('../js/events.js');
    document.getElementById('gitCoAuthorsInput').onfocus();
  });

  it('prevents native browser contextmenu on non-editable elements but allows it on inputs/textareas', async () => {
    await import('../js/events.js');

    const div = document.createElement('div');
    document.body.appendChild(div);
    const divEvent = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
    div.dispatchEvent(divEvent);
    expect(divEvent.defaultPrevented).toBe(true);

    const input = document.createElement('input');
    document.body.appendChild(input);
    const inputEvent = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
    input.dispatchEvent(inputEvent);
    expect(inputEvent.defaultPrevented).toBe(false);

    const textarea = document.createElement('textarea');
    document.body.appendChild(textarea);
    const textareaEvent = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
    textarea.dispatchEvent(textareaEvent);
    expect(textareaEvent.defaultPrevented).toBe(false);
  });
});
