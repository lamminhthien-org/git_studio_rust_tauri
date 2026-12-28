import { isFeatureEnabled } from './feature-flags.js';

const TABS_STORAGE_KEY = 'git-studio-workspace-tabs';

export const tabsState = {
  tabs: [],
  activeTabId: null,
  closedTabs: [],
};

let draggedTabId = null;
let persistTabs = true;

function reorderTab(fromId, toId, insertAfter = false) {
  const fromIdx = tabsState.tabs.findIndex((t) => t.id === fromId);
  const toIdx = tabsState.tabs.findIndex((t) => t.id === toId);
  if (fromIdx === -1 || toIdx === -1 || fromIdx === toIdx) return;

  const [moved] = tabsState.tabs.splice(fromIdx, 1);
  let targetIdx = tabsState.tabs.findIndex((t) => t.id === toId);
  if (insertAfter) targetIdx += 1;
  tabsState.tabs.splice(targetIdx, 0, moved);
  saveStoredTabs();
  renderTabBar();
}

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
    el.draggable = true;
    el.dataset.tabId = tab.id;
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
    closeBtn.title = 'Close tab (⌘W)';
    closeBtn.setAttribute('aria-label', `Close ${tab.title}`);
    closeBtn.innerHTML =
      '<svg class="ui-icon ui-icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>';
    closeBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      closeTab(tab.id);
    });

    el.addEventListener('click', () => activateTab(tab.id));
    el.addEventListener('auxclick', (e) => {
      if (e.button === 1) {
        e.preventDefault();
        e.stopPropagation();
        closeTab(tab.id);
      }
    });
    el.addEventListener('dragstart', (e) => {
      draggedTabId = tab.id;
      el.classList.add('dragging');
      if (e.dataTransfer) {
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', tab.id);
      }
    });
    el.addEventListener('dragend', () => {
      draggedTabId = null;
      bar.querySelectorAll('.workspace-tab').forEach((node) => {
        node.classList.remove('dragging', 'drag-over-left', 'drag-over-right');
      });
    });
    el.addEventListener('dragover', (e) => {
      if (!draggedTabId || draggedTabId === tab.id) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
      const rect = el.getBoundingClientRect();
      const insertAfter = e.clientX >= rect.left + rect.width / 2;
      el.classList.toggle('drag-over-left', !insertAfter);
      el.classList.toggle('drag-over-right', insertAfter);
    });
    el.addEventListener('dragleave', () => {
      el.classList.remove('drag-over-left', 'drag-over-right');
    });
    el.addEventListener('drop', (e) => {
      e.preventDefault();
      if (!draggedTabId || draggedTabId === tab.id) return;
      const rect = el.getBoundingClientRect();
      const insertAfter = e.clientX >= rect.left + rect.width / 2;
      el.classList.remove('drag-over-left', 'drag-over-right');
      reorderTab(draggedTabId, tab.id, insertAfter);
    });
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
  if (idx === -1) return false;

  const wasActive = tabsState.activeTabId === tabId;
  const [removed] = tabsState.tabs.splice(idx, 1);
  tabsState.closedTabs.push({ ...removed, closedAtIndex: idx });
  if (tabsState.closedTabs.length > 20) {
    tabsState.closedTabs.shift();
  }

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
  persistTabs = persist !== false;
  callbacks = { ...callbacks, ...cbOpts };
  if (persistTabs) {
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
