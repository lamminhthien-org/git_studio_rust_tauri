import { isFeatureEnabled } from './feature-flags.js';

const TABS_STORAGE_KEY = 'git-studio-workspace-tabs';

export const tabsState = {
  tabs: [],
  activeTabId: null,
};

let callbacks = {
  onActivateRepo: null,
  onActivatePr: null,
  onPopoutRepo: null,
  onPopoutPr: null,
  onAllClosed: null,
};

function loadStoredTabs() {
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

function saveStoredTabs() {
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

export function renderTabBar() {
  const bar = document.getElementById('workspaceTabBar');
  if (!bar) return;

  if (!isFeatureEnabled('tabs') || tabsState.tabs.length === 0) {
    bar.style.display = 'none';
    bar.innerHTML = '';
    return;
  }

  bar.style.display = 'flex';
  bar.innerHTML = '';

  for (const tab of tabsState.tabs) {
    const el = document.createElement('div');
    el.className = 'workspace-tab' + (tab.id === tabsState.activeTabId ? ' active' : '');
    el.setAttribute('role', 'tab');
    el.setAttribute('aria-selected', String(tab.id === tabsState.activeTabId));
    el.title = tab.subtitle ? `${tab.title} — ${tab.subtitle}` : tab.title;

    const icon = document.createElement('span');
    icon.className = 'workspace-tab-icon';
    icon.innerHTML =
      tab.type === 'pr'
        ? '<svg class="ui-icon ui-icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><circle cx="18" cy="18" r="3"/><circle cx="6" cy="6" r="3"/><path d="M13 6h3a2 2 0 0 1 2 2v7"/><line x1="6" x2="6" y1="9" y2="21"/></svg>'
        : '<svg class="ui-icon ui-icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/></svg>';

    const label = document.createElement('span');
    label.className = 'workspace-tab-label';
    label.textContent = tab.title;

    const popoutBtn = document.createElement('button');
    popoutBtn.type = 'button';
    popoutBtn.className = 'workspace-tab-popout';
    popoutBtn.title = 'Pop out to new window';
    popoutBtn.setAttribute('aria-label', `Pop out ${tab.title}`);
    popoutBtn.innerHTML =
      '<svg class="ui-icon ui-icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2"/><path d="M9 15 15 9"/><path d="M10 9h5v5"/></svg>';
    popoutBtn.addEventListener('click', async (e) => {
      e.stopPropagation();
      if (tab.type === 'repo' && callbacks.onPopoutRepo) {
        await callbacks.onPopoutRepo(tab.repoId);
      } else if (tab.type === 'pr' && callbacks.onPopoutPr) {
        await callbacks.onPopoutPr(tab.repoId, tab.prNumber);
      }
      await closeTab(tab.id);
    });

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'workspace-tab-close';
    closeBtn.title = 'Close tab';
    closeBtn.setAttribute('aria-label', `Close ${tab.title}`);
    closeBtn.innerHTML =
      '<svg class="ui-icon ui-icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>';
    closeBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      closeTab(tab.id);
    });

    el.addEventListener('click', () => activateTab(tab.id));
    el.appendChild(icon);
    el.appendChild(label);
    el.appendChild(popoutBtn);
    el.appendChild(closeBtn);
    bar.appendChild(el);
  }
}

export async function activateTab(tabId) {
  const tab = tabsState.tabs.find((t) => t.id === tabId);
  if (!tab) return;

  tabsState.activeTabId = tab.id;
  saveStoredTabs();
  renderTabBar();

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
  if (idx === -1) return;

  const wasActive = tabsState.activeTabId === tabId;
  tabsState.tabs.splice(idx, 1);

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
}

export function initTabs(opts = {}) {
  callbacks = { ...callbacks, ...opts };
  loadStoredTabs();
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
