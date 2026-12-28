import { isFeatureEnabled } from '../feature-flags.js';

const TABS_STORAGE_KEY = 'git-studio-workspace-tabs';

export const tabsState = {
  tabs: [],
  activeTabId: null,
  closedTabs: [],
};

let persistTabs = true;
let callbacks = {
  onActivateRepo: null,
  onActivatePr: null,
  onPopoutRepo: null,
  onPopoutPr: null,
  onAllClosed: null,
};

export function getCallbacks() {
  return callbacks;
}

export function setCallbacks(cbOpts) {
  callbacks = { ...callbacks, ...cbOpts };
}

export function setPersistTabs(val) {
  persistTabs = val !== false;
}

export function isPersistTabsEnabled() {
  return persistTabs;
}

export function loadStoredTabs() {
  try {
    const raw = localStorage.getItem(TABS_STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed?.tabs)) {
      tabsState.tabs = parsed.tabs.filter(
        (t) => t && typeof t.id === 'string' && (t.type === 'repo' || t.type === 'pr')
      );
    }
    if (typeof parsed?.activeTabId === 'string') {
      tabsState.activeTabId = parsed.activeTabId;
    }
  } catch {
    // ignore storage errors
  }
}

export function saveStoredTabs() {
  if (!persistTabs) return;
  try {
    localStorage.setItem(
      TABS_STORAGE_KEY,
      JSON.stringify({
        tabs: tabsState.tabs,
        activeTabId: tabsState.activeTabId,
      })
    );
  } catch {
    // ignore storage errors
  }
}

export function isPrTabActive() {
  if (!isFeatureEnabled('tabs')) return false;
  const active = tabsState.tabs.find((t) => t.id === tabsState.activeTabId);
  return Boolean(active && active.type === 'pr');
}

export function getActiveTab() {
  return tabsState.tabs.find((t) => t.id === tabsState.activeTabId) || null;
}

export function reorderTab(fromId, toId, insertAfter = false) {
  const fromIdx = tabsState.tabs.findIndex((t) => t.id === fromId);
  const toIdx = tabsState.tabs.findIndex((t) => t.id === toId);
  if (fromIdx === -1 || toIdx === -1 || fromIdx === toIdx) return false;

  const [moved] = tabsState.tabs.splice(fromIdx, 1);
  let targetIdx = tabsState.tabs.findIndex((t) => t.id === toId);
  if (insertAfter) targetIdx += 1;
  tabsState.tabs.splice(targetIdx, 0, moved);
  saveStoredTabs();
  return true;
}
