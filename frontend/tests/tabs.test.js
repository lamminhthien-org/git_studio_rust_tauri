import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const mockIsFeatureEnabled = vi.fn(() => true);

vi.mock('../js/feature-flags.js', () => ({
  isFeatureEnabled: (...args) => mockIsFeatureEnabled(...args),
}));

import {
  tabsState,
  isPrTabActive,
  getActiveTab,
  renderTabBar,
  activateTab,
  openRepoTab,
  openPrTab,
  closeTab,
  closeActiveTab,
  activateRelativeTab,
  reopenClosedTab,
  initTabs,
} from '../js/tabs.js';

function resetTabsState() {
  tabsState.tabs = [];
  tabsState.activeTabId = null;
  tabsState.closedTabs = [];
}

describe('tabs.js', () => {
  beforeEach(() => {
    resetTabsState();
    localStorage.clear();
    document.body.innerHTML = '<div id="workspaceTabBar"></div><div id="prTabView" style="display:flex"></div>';
    mockIsFeatureEnabled.mockReset();
    mockIsFeatureEnabled.mockReturnValue(true);
    initTabs({
      onActivateRepo: null,
      onActivatePr: null,
      onPopoutRepo: null,
      onPopoutPr: null,
      onAllClosed: null,
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('loads stored tabs and handles invalid or throwing storage', () => {
    localStorage.setItem(
      'git-studio-workspace-tabs',
      JSON.stringify({
        tabs: [
          { id: 'repo:1', type: 'repo', repoId: '1', title: 'R1', subtitle: '/r1' },
          { id: 'pr:1:2', type: 'pr', repoId: '1', prNumber: 2, title: '#2', subtitle: 'R1' },
          { id: 'bad', type: 'other' },
          null,
        ],
        activeTabId: 'pr:1:2',
      })
    );
    initTabs();
    expect(tabsState.tabs).toHaveLength(2);
    expect(tabsState.activeTabId).toBe('pr:1:2');
    expect(isPrTabActive()).toBe(true);
    expect(getActiveTab()?.id).toBe('pr:1:2');

    // Non-array tabs and non-string activeTabId
    resetTabsState();
    localStorage.setItem('git-studio-workspace-tabs', JSON.stringify({ tabs: 'nope', activeTabId: 123 }));
    initTabs();
    expect(tabsState.tabs).toEqual([]);
    expect(tabsState.activeTabId).toBeNull();

    // Invalid JSON -> catch
    localStorage.setItem('git-studio-workspace-tabs', '{bad json');
    expect(() => initTabs()).not.toThrow();

    // saveStoredTabs catch
    const setSpy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('quota');
    });
    expect(() => activateTab('repo:1')).not.toThrow();
    setSpy.mockRestore();
  });

  it('isPrTabActive and getActiveTab handle disabled flag and missing active tab', async () => {
    expect(getActiveTab()).toBeNull();
    expect(isPrTabActive()).toBe(false);

    await openRepoTab({ id: 'r1', name: 'Repo 1', path: '/r1' });
    expect(isPrTabActive()).toBe(false);

    await openPrTab({ id: 'r1', name: 'Repo 1' }, 42, 'Fix bug');
    expect(isPrTabActive()).toBe(true);

    mockIsFeatureEnabled.mockReturnValue(false);
    expect(isPrTabActive()).toBe(false);
  });

  it('renderTabBar handles missing bar, disabled flag, empty tabs, and full rendering', async () => {
    document.body.innerHTML = '';
    renderTabBar(); // no bar -> early return

    document.body.innerHTML = '<div id="workspaceTabBar"></div>';
    renderTabBar();
    const bar = document.getElementById('workspaceTabBar');
    expect(bar.style.display).toBe('none');

    await openRepoTab({ id: 'r1', name: 'Repo 1', path: '/r1' });
    await openPrTab({ id: 'r1' }, 7);
    expect(bar.style.display).toBe('flex');
    expect(bar.querySelectorAll('.workspace-tab')).toHaveLength(2);

    // Disable feature flag -> hides bar
    mockIsFeatureEnabled.mockReturnValue(false);
    renderTabBar();
    expect(bar.style.display).toBe('none');
    expect(bar.innerHTML).toBe('');
  });

  it('openRepoTab and openPrTab handle invalid args, creation, and updates', async () => {
    const onActivateRepo = vi.fn();
    const onActivatePr = vi.fn();
    initTabs({ onActivateRepo, onActivatePr });

    await openRepoTab(null);
    await openRepoTab({});
    expect(tabsState.tabs).toHaveLength(0);

    await openRepoTab({ id: 'r1' });
    expect(tabsState.tabs[0]).toMatchObject({ id: 'repo:r1', title: 'Repository', subtitle: '' });
    expect(onActivateRepo).toHaveBeenCalledWith('r1');

    // Update existing with name/path and without name/path
    await openRepoTab({ id: 'r1', name: 'Alpha', path: '/alpha' });
    expect(tabsState.tabs[0]).toMatchObject({ title: 'Alpha', subtitle: '/alpha' });
    await openRepoTab({ id: 'r1' });
    expect(tabsState.tabs[0]).toMatchObject({ title: 'Alpha', subtitle: '/alpha' });

    await openPrTab(null, 1, 'T');
    await openPrTab({ id: 'r1' }, 0, 'T');
    expect(tabsState.tabs).toHaveLength(1);

    await openPrTab({ id: 'r1', name: 'Alpha' }, 5, 'Title');
    expect(tabsState.tabs[1]).toMatchObject({ id: 'pr:r1:5', title: '#5 Title', subtitle: 'Alpha' });
    expect(onActivatePr).toHaveBeenCalledWith('r1', 5);

    // Update existing PR tab without title/name
    await openPrTab({ id: 'r1' }, 5);
    expect(tabsState.tabs[1]).toMatchObject({ title: 'PR #5', subtitle: '' });

    // activateTab on unknown id
    await activateTab('nonexistent');
  });

  it('handles tab click, popout, close button, and auxclick', async () => {
    const onPopoutRepo = vi.fn();
    const onPopoutPr = vi.fn();
    const onAllClosed = vi.fn();
    initTabs({ onPopoutRepo, onPopoutPr, onAllClosed });

    await openRepoTab({ id: 'r1', name: 'R1', path: '/r1' });
    await openPrTab({ id: 'r1', name: 'R1' }, 10, 'PR 10');

    const bar = document.getElementById('workspaceTabBar');
    let tabs = bar.querySelectorAll('.workspace-tab');

    // Click first tab to activate
    tabs[0].click();
    expect(tabsState.activeTabId).toBe('repo:r1');

    // Auxclick button !== 1 does nothing
    tabs[0].dispatchEvent(new MouseEvent('auxclick', { button: 0, bubbles: true }));
    expect(tabsState.tabs).toHaveLength(2);

    // Popout repo tab
    tabs = bar.querySelectorAll('.workspace-tab');
    tabs[0].querySelector('.workspace-tab-popout').click();
    await vi.waitFor(() => expect(onPopoutRepo).toHaveBeenCalledWith('r1'));
    await vi.waitFor(() => expect(tabsState.tabs).toHaveLength(1));

    // Popout pr tab
    tabs = bar.querySelectorAll('.workspace-tab');
    tabs[0].querySelector('.workspace-tab-popout').click();
    await vi.waitFor(() => expect(onPopoutPr).toHaveBeenCalledWith('r1', 10));
    await vi.waitFor(() => expect(onAllClosed).toHaveBeenCalled());

    // Popout without callbacks
    initTabs({ onPopoutRepo: null, onPopoutPr: null, onAllClosed: null });
    await openRepoTab({ id: 'r2', name: 'R2', path: '/r2' });
    await openPrTab({ id: 'r2', name: 'R2' }, 11, 'PR 11');
    bar.querySelectorAll('.workspace-tab')[0].querySelector('.workspace-tab-popout').click();
    await vi.waitFor(() => expect(tabsState.tabs).toHaveLength(1));

    // Close button
    bar.querySelector('.workspace-tab-close').click();
    await vi.waitFor(() => expect(tabsState.tabs).toHaveLength(0));

    // Auxclick middle button (button === 1)
    await openRepoTab({ id: 'r3', name: 'R3', path: '/r3' });
    bar.querySelector('.workspace-tab').dispatchEvent(new MouseEvent('auxclick', { button: 1, bubbles: true }));
    await vi.waitFor(() => expect(tabsState.tabs).toHaveLength(0));
  });

  it('handles drag and drop reordering', async () => {
    await openRepoTab({ id: 'r1', name: 'R1', path: '/r1' });
    await openRepoTab({ id: 'r2', name: 'R2', path: '/r2' });
    await openRepoTab({ id: 'r3', name: 'R3', path: '/r3' });

    const bar = document.getElementById('workspaceTabBar');
    let tabs = bar.querySelectorAll('.workspace-tab');

    // Dragover & drop with no draggedTabId -> early return
    tabs[0].dispatchEvent(new Event('dragover', { cancelable: true }));
    tabs[0].dispatchEvent(new Event('drop', { cancelable: true }));

    // Mock getBoundingClientRect
    const mockRect = { left: 0, width: 100 };
    tabs.forEach((t) => vi.spyOn(t, 'getBoundingClientRect').mockReturnValue(mockRect));

    // Dragstart with dataTransfer
    const dt = { effectAllowed: '', dropEffect: '', setData: vi.fn() };
    const startEvt = new Event('dragstart', { bubbles: true });
    Object.defineProperty(startEvt, 'dataTransfer', { value: dt });
    tabs[0].dispatchEvent(startEvt);
    expect(dt.setData).toHaveBeenCalledWith('text/plain', 'repo:r1');

    // Dragover self -> ignored
    tabs[0].dispatchEvent(new Event('dragover', { cancelable: true }));
    // Drop self -> ignored
    tabs[0].dispatchEvent(new Event('drop', { cancelable: true }));

    // Dragover other (right half -> insertAfter = true) with dataTransfer
    const overRight = new MouseEvent('dragover', { clientX: 80, cancelable: true });
    Object.defineProperty(overRight, 'dataTransfer', { value: dt });
    tabs[2].dispatchEvent(overRight);
    expect(tabs[2].classList.contains('drag-over-right')).toBe(true);

    // Dragleave clears classes
    tabs[2].dispatchEvent(new Event('dragleave'));
    expect(tabs[2].classList.contains('drag-over-right')).toBe(false);

    // Drop on right half of r3 -> r1 moves after r3
    const dropRight = new MouseEvent('drop', { clientX: 80, cancelable: true });
    tabs[2].dispatchEvent(dropRight);
    expect(tabsState.tabs.map((t) => t.id)).toEqual(['repo:r2', 'repo:r3', 'repo:r1']);

    // Dragstart without dataTransfer, dragover left half without dataTransfer, drop left half
    tabs = bar.querySelectorAll('.workspace-tab');
    tabs.forEach((t) => vi.spyOn(t, 'getBoundingClientRect').mockReturnValue(mockRect));
    tabs[2].dispatchEvent(new Event('dragstart', { bubbles: true }));
    const overLeft = new MouseEvent('dragover', { clientX: 10, cancelable: true });
    tabs[0].dispatchEvent(overLeft);
    expect(tabs[0].classList.contains('drag-over-left')).toBe(true);
    tabs[0].dispatchEvent(new MouseEvent('drop', { clientX: 10, cancelable: true }));
    expect(tabsState.tabs.map((t) => t.id)).toEqual(['repo:r1', 'repo:r2', 'repo:r3']);

    // Drop when dragged tab was removed mid-drag -> reorderTab early return
    tabs = bar.querySelectorAll('.workspace-tab');
    tabs.forEach((t) => vi.spyOn(t, 'getBoundingClientRect').mockReturnValue(mockRect));
    tabs[0].dispatchEvent(new Event('dragstart', { bubbles: true }));
    tabsState.tabs.shift(); // remove repo:r1
    tabs[1].dispatchEvent(new MouseEvent('drop', { clientX: 10, cancelable: true }));

    // Dragend clears state
    tabs[0].dispatchEvent(new Event('dragend'));
  });

  it('closeTab, closeActiveTab, activateRelativeTab, and reopenClosedTab cover all branches', async () => {
    expect(await closeTab('missing')).toBe(false);
    expect(await closeActiveTab()).toBe(false);
    expect(await activateRelativeTab(1)).toBe(false);
    expect(await reopenClosedTab()).toBe(false);

    // Open 3 tabs
    await openRepoTab({ id: 'r1', name: 'R1' });
    await openRepoTab({ id: 'r2', name: 'R2' });
    await openRepoTab({ id: 'r3', name: 'R3' });

    // Close inactive tab (r1)
    expect(await closeTab('repo:r1')).toBe(true);
    expect(tabsState.activeTabId).toBe('repo:r3');

    // Close active last tab (r3) -> activates previous (r2)
    expect(await closeTab('repo:r3')).toBe(true);
    expect(tabsState.activeTabId).toBe('repo:r2');

    // Reopen r3
    expect(await reopenClosedTab()).toBe(true);
    expect(tabsState.activeTabId).toBe('repo:r3');

    // Close active non-last tab (r2) -> activates next (r3)
    await activateTab('repo:r2');
    expect(await closeTab('repo:r2')).toBe(true);
    expect(tabsState.activeTabId).toBe('repo:r3');

    // Cap closedTabs at 20
    for (let i = 0; i < 22; i++) {
      await openRepoTab({ id: `cap${i}`, name: `Cap ${i}` });
      await closeTab(`repo:cap${i}`);
    }
    expect(tabsState.closedTabs.length).toBe(20);

    // closeActiveTab with activeTabId null -> uses last tab
    tabsState.activeTabId = null;
    expect(await closeActiveTab()).toBe(true);

    // closeActiveTab when last tab has no id
    tabsState.tabs.push({ type: 'repo' });
    tabsState.activeTabId = null;
    expect(await closeActiveTab()).toBe(false);
    tabsState.tabs.pop();

    // activateRelativeTab with activeTabId not found -> baseIdx = 0
    await openRepoTab({ id: 'a', name: 'A' });
    await openRepoTab({ id: 'b', name: 'B' });
    tabsState.activeTabId = 'unknown';
    expect(await activateRelativeTab(1)).toBe(true);
    expect(tabsState.activeTabId).toBe('repo:b');
    expect(await activateRelativeTab(-1)).toBe(true);
    expect(tabsState.activeTabId).toBe('repo:a');

    // activateRelativeTab when nextTab is falsy
    tabsState.tabs = [{ id: 'repo:a', type: 'repo', repoId: 'a', title: 'A' }, null];
    tabsState.activeTabId = 'repo:a';
    expect(await activateRelativeTab(1)).toBe(false);

    // initTabs when window.addEventListener is not a function
    const origAdd = window.addEventListener;
    window.addEventListener = null;
    initTabs();
    window.addEventListener = origAdd;

    // reopenClosedTab: falsy entry, existing entry, non-integer closedAtIndex
    tabsState.closedTabs = [null];
    expect(await reopenClosedTab()).toBe(false);

    tabsState.closedTabs = [{ id: 'repo:a', type: 'repo', repoId: 'a', title: 'A' }];
    expect(await reopenClosedTab()).toBe(true);
    expect(tabsState.activeTabId).toBe('repo:a');

    tabsState.closedTabs = [{ id: 'repo:z', type: 'repo', repoId: 'z', title: 'Z', closedAtIndex: 'nope' }];
    expect(await reopenClosedTab()).toBe(true);
    expect(tabsState.activeTabId).toBe('repo:z');
  });

  it('handles feature-flag-changed event', async () => {
    await openRepoTab({ id: 'r1', name: 'R1' });

    // Unrelated flag -> no-op
    window.dispatchEvent(new CustomEvent('git-studio:feature-flag-changed', { detail: { flagId: 'other', enabled: false } }));
    expect(document.getElementById('prTabView').style.display).toBe('flex');

    // tabs enabled -> stays visible
    window.dispatchEvent(new CustomEvent('git-studio:feature-flag-changed', { detail: { flagId: 'tabs', enabled: true } }));
    expect(document.getElementById('prTabView').style.display).toBe('flex');

    // tabs disabled -> hides prTabView
    mockIsFeatureEnabled.mockReturnValue(false);
    window.dispatchEvent(new CustomEvent('git-studio:feature-flag-changed', { detail: { flagId: 'tabs', enabled: false } }));
    expect(document.getElementById('prTabView').style.display).toBe('none');

    // tabs disabled when prTabView is missing
    document.getElementById('prTabView').remove();
    window.dispatchEvent(new CustomEvent('git-studio:feature-flag-changed', { detail: { flagId: 'tabs', enabled: false } }));
  });

  it('does not load or overwrite localStorage when persist is false (popout repo window)', async () => {
    const stored = JSON.stringify({
      tabs: [{ id: 'repo:main-1', type: 'repo', repoId: 'main-1', title: 'Main Repo' }],
      activeTabId: 'repo:main-1',
    });
    localStorage.setItem('git-studio-workspace-tabs', stored);

    initTabs({ persist: false });
    expect(tabsState.tabs).toEqual([]);
    expect(tabsState.activeTabId).toBeNull();

    await openRepoTab({ id: 'popout-2', name: 'Popout Repo', path: '/popout' });
    expect(tabsState.tabs).toHaveLength(1);
    expect(tabsState.tabs[0].id).toBe('repo:popout-2');
    expect(localStorage.getItem('git-studio-workspace-tabs')).toBe(stored);
  });
});
