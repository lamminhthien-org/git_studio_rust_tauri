const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function loadTabsModule() {
  const code = fs
    .readFileSync(`${__dirname}/js/tabs.js`, 'utf8')
    .replace(/^import[^;]*;\n/gm, '')
    .replace(/^export\s+const\s+/gm, 'var ')
    .replace(/^export\s+/gm, '');

  const storage = new Map();
  let featureTabsEnabled = true;
  const activated = [];
  let allClosedCalls = 0;

  const bar = {
    style: {},
    innerHTML: '',
    children: [],
    appendChild(child) {
      this.children.push(child);
    },
    querySelectorAll() {
      return [];
    },
  };

  const makeEl = () => ({
    className: '',
    draggable: false,
    dataset: {},
    title: '',
    textContent: '',
    innerHTML: '',
    classList: {
      add() {},
      remove() {},
      toggle() {},
    },
    setAttribute() {},
    addEventListener() {},
    appendChild() {},
  });

  const context = vm.createContext({
    isFeatureEnabled: (id) => (id === 'tabs' ? featureTabsEnabled : false),
    localStorage: {
      getItem: (k) => storage.get(k) || null,
      setItem: (k, v) => storage.set(k, v),
    },
    document: {
      getElementById: (id) => (id === 'workspaceTabBar' ? bar : null),
      createElement: () => makeEl(),
    },
    window: {
      addEventListener() {},
    },
  });

  vm.runInContext(code, context);
  context.initTabs({
    onActivateRepo: async (repoId) => {
      activated.push({ type: 'repo', repoId });
    },
    onActivatePr: async (repoId, prNumber) => {
      activated.push({ type: 'pr', repoId, prNumber });
    },
    onAllClosed: async () => {
      allClosedCalls += 1;
    },
  });

  return {
    context,
    activated,
    getAllClosedCalls: () => allClosedCalls,
    setFeatureEnabled: (val) => {
      featureTabsEnabled = val;
    },
  };
}

test('closeActiveTab closes active workspace tab, selects neighbor, and reopenClosedTab restores it', async () => {
  const { context, activated, getAllClosedCalls } = loadTabsModule();

  await context.openRepoTab({ id: 'r1', name: 'Repo 1', path: '/r1' });
  await context.openRepoTab({ id: 'r2', name: 'Repo 2', path: '/r2' });
  await context.openPrTab({ id: 'r2', name: 'Repo 2', path: '/r2' }, 42, 'Fix shortcuts');

  assert.equal(context.tabsState.tabs.length, 3);
  assert.equal(context.tabsState.activeTabId, 'pr:r2:42');

  // Close active PR tab -> switches to Repo 2
  const closedPr = await context.closeActiveTab();
  assert.equal(closedPr, true);
  assert.equal(context.tabsState.tabs.length, 2);
  assert.equal(context.tabsState.activeTabId, 'repo:r2');

  // Cycle tabs forward/backward
  await context.activateRelativeTab(1);
  assert.equal(context.tabsState.activeTabId, 'repo:r1');
  await context.activateRelativeTab(-1);
  assert.equal(context.tabsState.activeTabId, 'repo:r2');

  // Reopen closed PR tab -> restores at previous position and activates it
  const reopened = await context.reopenClosedTab();
  assert.equal(reopened, true);
  assert.equal(context.tabsState.tabs.length, 3);
  assert.equal(context.tabsState.activeTabId, 'pr:r2:42');
  assert.deepEqual(activated[activated.length - 1], { type: 'pr', repoId: 'r2', prNumber: 42 });

  // Closing all tabs invokes onAllClosed and returns false once empty
  await context.closeActiveTab();
  await context.closeActiveTab();
  await context.closeActiveTab();
  assert.equal(context.tabsState.tabs.length, 0);
  assert.equal(getAllClosedCalls(), 1);
  assert.equal(await context.closeActiveTab(), false);
});

test('Cmd/Ctrl+W closes open popup/modal before closing workspace tab', async () => {
  const eventsSource = fs.readFileSync(`${__dirname}/js/events.js`, 'utf8');
  const startIdx = eventsSource.indexOf('const GIT_TABS_ORDER =');
  assert.ok(startIdx !== -1, 'Shortcut block not found in events.js');

  const snippet = eventsSource
    .slice(startIdx)
    .replace(/^export\s+/gm, '');

  const makeModal = () => ({
    open: false,
    classList: {
      contains(cls) {
        return cls === 'open' ? this._owner.open : false;
      },
      remove(cls) {
        if (cls === 'open') this._owner.open = false;
      },
    },
  });
  const wireOwner = (m) => {
    m.classList._owner = m;
    return m;
  };

  const shortcutsModal = wireOwner(makeModal());
  const settingsModal = wireOwner(makeModal());
  const prModal = wireOwner(makeModal());
  let activeTabsCount = 2;
  let switchedGitTab = null;
  let keydownHandler = null;

  const el = {
    commitContextMenu: wireOwner(makeModal()),
    changesFilterPopover: { hidden: true },
    changesFilterBtn: { setAttribute() {} },
    repoSettingsModal: wireOwner(makeModal()),
    createStashModal: wireOwner(makeModal()),
    renameStashModal: wireOwner(makeModal()),
    renameBranchModal: wireOwner(makeModal()),
    deleteBranchModal: wireOwner(makeModal()),
    accountsModal: wireOwner(makeModal()),
    themeModal: wireOwner(makeModal()),
    branchPanel: wireOwner(makeModal()),
    rebasePanel: wireOwner(makeModal()),
    squashBox: { style: { display: 'none' } },
    appShell: { classList: { contains: () => false } },
    repoFilterInput: { focus() {}, select() {} },
    commitBtn: { disabled: false, click() {} },
    refreshBtn: { disabled: false, click() {} },
  };

  const context = vm.createContext({
    URLSearchParams,
    Event: class { constructor(type) { this.type = type; } },
    el,
    prUI: { modal: prModal },
    repositoryUI: { Modal: wireOwner(makeModal()) },
    gitState: {
      activeTab: 'changes',
      historyActionModal: { open: false },
      cpModal: { open: false },
      conflictModal: { open: false },
      cloneModal: { open: false },
    },
    repoAddMenu: { style: { display: 'none' } },
    repoAddDropdownBtn: { setAttribute() {} },
    commitGearMenu: { style: { display: 'none' } },
    commitGearBtn: { setAttribute() {} },
    coAuthorsPopover: { style: { display: 'none' } },
    coAuthorsInput: null,
    closeSearchableSelectPopup: () => false,
    closeCommitContextMenu: () => { el.commitContextMenu.open = false; },
    closeAllHeaderDropdowns: () => false,
    closePrFindBar: () => false,
    closeSettingsModal: () => { settingsModal.open = false; },
    closePrModal: () => { prModal.open = false; },
    closeGhExploreModal: () => {},
    closeRepoSettingsModal: () => { el.repoSettingsModal.open = false; },
    closeCreateStashModal: () => { el.createStashModal.open = false; },
    closeRenameStashModal: () => { el.renameStashModal.open = false; },
    closeRenameBranchModal: () => { el.renameBranchModal.open = false; },
    closeDeleteBranchModal: () => { el.deleteBranchModal.open = false; },
    closeHistoryActionModal: () => {},
    closeCherryPickModal: () => {},
    closeConflictModal: () => {},
    closeCloneModal: () => {},
    closeRepositoryModal: () => {},
    closeAccountsModal: () => {},
    closeThemeModal: () => {},
    closeActiveTab: async () => {
      if (activeTabsCount > 0) {
        activeTabsCount -= 1;
        return true;
      }
      return false;
    },
    activateRelativeTab: async () => false,
    reopenClosedTab: async () => true,
    isPrTabActive: () => false,
    getActiveRepo: () => ({ id: 'r1', path: '/r1' }),
    switchGitTab: (tab) => {
      switchedGitTab = tab;
      context.gitState.activeTab = tab;
    },
    applyRepoRailCollapsed: () => {},
    zoomIn: () => {},
    zoomOut: () => {},
    resetZoom: () => {},
    window: {
      location: { search: '' },
      handleMenuAction: () => {},
    },
    document: {
      body: { classList: { contains: () => false } },
      getElementById: (id) => {
        if (id === 'keyboardShortcutsModal') return shortcutsModal;
        if (id === 'settingsModal') return settingsModal;
        return null;
      },
      querySelector: () => null,
      addEventListener: (type, fn) => {
        if (type === 'keydown') keydownHandler = fn;
      },
    },
  });

  vm.runInContext(snippet, context);
  assert.equal(typeof keydownHandler, 'function');

  // Open Settings modal and Shortcuts modal: first Cmd+W closes Shortcuts, second closes Settings, third closes active tab
  settingsModal.open = true;
  shortcutsModal.open = true;

  let prevented = 0;
  const fireKey = (opts) =>
    keydownHandler({
      key: '',
      code: '',
      metaKey: false,
      ctrlKey: false,
      altKey: false,
      shiftKey: false,
      target: { tagName: 'DIV' },
      preventDefault() {
        prevented += 1;
      },
      ...opts,
    });

  fireKey({ key: 'w', code: 'KeyW', metaKey: true });
  await new Promise((r) => setImmediate(r));
  assert.equal(shortcutsModal.open, false);
  assert.equal(settingsModal.open, true);
  assert.equal(activeTabsCount, 2);

  fireKey({ key: 'w', code: 'KeyW', ctrlKey: true });
  await new Promise((r) => setImmediate(r));
  assert.equal(settingsModal.open, false);
  assert.equal(activeTabsCount, 2);

  fireKey({ key: 'w', code: 'KeyW', metaKey: true });
  await new Promise((r) => setImmediate(r));
  assert.equal(activeTabsCount, 1);

  // Cmd+3 switches to stashes tab; Shift+Cmd+] cycles to next git tab (worktrees) when workspace tab cycling returns false
  fireKey({ key: '3', metaKey: true });
  assert.equal(switchedGitTab, 'stashes');

  fireKey({ key: ']', code: 'BracketRight', metaKey: true, shiftKey: true });
  await new Promise((r) => setImmediate(r));
  assert.equal(switchedGitTab, 'worktrees');
  assert.ok(prevented >= 5);
});
