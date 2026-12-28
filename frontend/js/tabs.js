import { isFeatureEnabled } from './feature-flags.js';
import {
  tabsState,
  getCallbacks,
  setCallbacks,
  setPersistTabs,
  isPersistTabsEnabled,
  loadStoredTabs,
  saveStoredTabs,
  isPrTabActive,
  getActiveTab,
} from './tabs/state.js';
import { renderTabBar as renderTabBarView } from './tabs/render.js';

export { tabsState, isPrTabActive, getActiveTab };

export function renderTabBar() {
  renderTabBarView({ onActivateTab: activateTab, onCloseTab: closeTab });
}

export async function activateTab(tabId) {
  const tab = tabsState.tabs.find((t) => t.id === tabId);
  if (!tab) return;

  tabsState.activeTabId = tab.id;
  saveStoredTabs();
  renderTabBar();

  const callbacks = getCallbacks();
  if (tab.type === 'repo' && callbacks.onActivateRepo) {
    await callbacks.onActivateRepo(tab.repoId);
  } else if (tab.type === 'pr' && callbacks.onActivatePr) {
    await callbacks.onActivatePr(tab.repoId, tab.prNumber);
  }
}

export async function openRepoTab(repo) {
  if (!repo || !repo.id) return;
  const id = `repo:${repo.id}`;
  const existing = tabsState.tabs.find((t) => t.id === id);
  if (existing) {
    existing.title = repo.name || existing.title;
    existing.subtitle = repo.path || existing.subtitle;
  } else {
    tabsState.tabs.push({
      id,
      type: 'repo',
      repoId: repo.id,
      title: repo.name || 'Repository',
      subtitle: repo.path || '',
    });
  }
  await activateTab(id);
}

export async function openPrTab(repo, prNumber, prTitle) {
  if (!repo || !repo.id || !prNumber) return;
  const id = `pr:${repo.id}:${prNumber}`;
  const existing = tabsState.tabs.find((t) => t.id === id);
  const title = prTitle ? `#${prNumber} ${prTitle}` : `PR #${prNumber}`;
  if (existing) {
    existing.title = title;
    existing.subtitle = repo.name || '';
  } else {
    tabsState.tabs.push({
      id,
      type: 'pr',
      repoId: repo.id,
      prNumber,
      title,
      subtitle: repo.name || '',
    });
  }
  await activateTab(id);
}

export async function closeTab(tabId) {
  const idx = tabsState.tabs.findIndex((t) => t.id === tabId);
  if (idx === -1) return false;

  const wasActive = tabsState.activeTabId === tabId;
  const [removed] = tabsState.tabs.splice(idx, 1);
  tabsState.closedTabs.push({ ...removed, closedAtIndex: idx });
  if (tabsState.closedTabs.length > 20) {
    tabsState.closedTabs.shift();
  }

  const callbacks = getCallbacks();
  if (wasActive) {
    const next = tabsState.tabs[idx] || tabsState.tabs[idx - 1] || null;
    tabsState.activeTabId = next ? next.id : null;
    saveStoredTabs();
    renderTabBar();
    if (next) {
      await activateTab(next.id);
    } else if (callbacks.onAllClosed) {
      await callbacks.onAllClosed();
    }
  } else {
    saveStoredTabs();
    renderTabBar();
  }
  return true;
}

export async function closeActiveTab() {
  if (!isFeatureEnabled('tabs') || tabsState.tabs.length === 0) return false;
  const targetId = tabsState.activeTabId || tabsState.tabs[tabsState.tabs.length - 1]?.id;
  if (!targetId) return false;
  return closeTab(targetId);
}

export async function activateRelativeTab(delta) {
  if (!isFeatureEnabled('tabs') || tabsState.tabs.length < 2) return false;
  const total = tabsState.tabs.length;
  const currentIdx = tabsState.tabs.findIndex((t) => t.id === tabsState.activeTabId);
  const baseIdx = currentIdx === -1 ? 0 : currentIdx;
  const nextIdx = ((baseIdx + delta) % total + total) % total;
  const nextTab = tabsState.tabs[nextIdx];
  if (!nextTab) return false;
  await activateTab(nextTab.id);
  return true;
}

export async function reopenClosedTab() {
  if (!isFeatureEnabled('tabs') || !tabsState.closedTabs.length) return false;
  while (tabsState.closedTabs.length) {
    const entry = tabsState.closedTabs.pop();
    if (!entry) continue;
    const existing = tabsState.tabs.find((t) => t.id === entry.id);
    if (existing) {
      await activateTab(existing.id);
      return true;
    }
    const { closedAtIndex, ...tab } = entry;
    const insertIdx = Number.isInteger(closedAtIndex)
      ? Math.max(0, Math.min(closedAtIndex, tabsState.tabs.length))
      : tabsState.tabs.length;
    tabsState.tabs.splice(insertIdx, 0, tab);
    await activateTab(tab.id);
    return true;
  }
  return false;
}

export function initTabs(opts = {}) {
  const { persist = true, ...cbOpts } = opts;
  setPersistTabs(persist);
  setCallbacks(cbOpts);
  if (isPersistTabsEnabled()) {
    loadStoredTabs();
  } else {
    tabsState.tabs = [];
    tabsState.activeTabId = null;
    tabsState.closedTabs = [];
  }
  renderTabBar();

  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('git-studio:feature-flag-changed', (e) => {
      if (e.detail?.flagId === 'tabs') {
        renderTabBar();
        if (!e.detail.enabled) {
          const prTabView = document.getElementById('prTabView');
          if (prTabView) prTabView.style.display = 'none';
        }
      }
    });
  }
}
