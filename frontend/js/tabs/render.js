import { isFeatureEnabled } from '../feature-flags.js';
import { tabsState, getCallbacks, reorderTab } from './state.js';

let draggedTabId = null;

export function renderTabBar({ onActivateTab, onCloseTab }) {
  const bar = document.getElementById('workspaceTabBar');
  if (!bar) return;

  if (!isFeatureEnabled('tabs') || tabsState.tabs.length === 0) {
    bar.style.display = 'none';
    bar.innerHTML = '';
    return;
  }

  bar.style.display = 'flex';
  bar.innerHTML = '';

  const callbacks = getCallbacks();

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
      await onCloseTab(tab.id);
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
      onCloseTab(tab.id);
    });

    el.addEventListener('click', () => onActivateTab(tab.id));
    el.addEventListener('auxclick', (e) => {
      if (e.button === 1) {
        e.preventDefault();
        e.stopPropagation();
        onCloseTab(tab.id);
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
      if (reorderTab(draggedTabId, tab.id, insertAfter)) {
        renderTabBar({ onActivateTab, onCloseTab });
      }
    });
    el.appendChild(icon);
    el.appendChild(label);
    el.appendChild(popoutBtn);
    el.appendChild(closeBtn);
    bar.appendChild(el);
  }
}
