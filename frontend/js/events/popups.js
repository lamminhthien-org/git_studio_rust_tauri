import { getActiveRepo, gitState } from '../state.js';
import { el } from '../dom.js';
import { closeThemeModal } from '../theme.js';
import { closeRepoSettingsModal, closeRepositoryModal, repositoryUI } from '../repository.js';
import { closeAccountsModal } from '../accounts.js';
import { closeCloneModal } from '../clone.js';
import { closeCommitContextMenu } from '../branches-commits.js';
import { closeHistoryActionModal } from '../history-actions.js';
import { closeCherryPickModal } from '../cherry-pick.js';
import { selectAllChangedFiles } from '../changes.js';
import { closeConflictModal } from '../conflicts.js';
import { closeCreateStashModal, closeRenameStashModal, switchGitTab } from '../stashes-sync.js';
import { closePrFindBar, closePrModal, prUI } from '../pull-requests.js';
import { closeSettingsModal } from '../settings-modal.js';
import { closeGhExploreModal } from '../gh-explore.js';
import { closeSearchableSelectPopup } from '../searchable-select.js';
import { activateRelativeTab, closeActiveTab, isPrTabActive } from '../tabs.js';
import { closeAllHeaderDropdowns, closeRepoAddMenu } from './dropdowns.js';
import { closeDeleteBranchModal, closeRenameBranchModal } from './branches.js';
import { closeCommitMenus } from './commit-sync.js';

const GIT_TABS_ORDER = ['changes', 'history', 'stashes', 'worktrees', 'search'];

export function isEditableElement(target) {
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || Boolean(target.isContentEditable);
}

export function isAnyModalOpen() {
  return Boolean(
    document.querySelector(
      '.modal-backdrop.open, .ghd-modal-backdrop.open, .settings-modal-backdrop.open, #keyboardShortcutsModal.open'
    )
  );
}

export function closeTopmostPopup() {
  // 1. Floating dropdowns, searchable selects, context menus, and popovers
  if (closeSearchableSelectPopup()) return true;
  if (el.commitContextMenu && el.commitContextMenu.classList.contains('open')) {
    closeCommitContextMenu();
    return true;
  }
  const settingsAddAccountMenu = document.getElementById('settingsAddAccountMenu');
  if (settingsAddAccountMenu && settingsAddAccountMenu.classList.contains('open')) {
    settingsAddAccountMenu.classList.remove('open');
    return true;
  }
  if (closeAllHeaderDropdowns(null)) return true;
  if (closeRepoAddMenu()) return true;
  if (closeCommitMenus()) return true;
  if (el.changesFilterPopover && !el.changesFilterPopover.hidden) {
    el.changesFilterPopover.hidden = true;
    if (el.changesFilterBtn) el.changesFilterBtn.setAttribute('aria-expanded', 'false');
    return true;
  }
  if (closePrFindBar()) return true;

  // 2. Topmost modal dialogs
  const shortcutsModal = document.getElementById('keyboardShortcutsModal');
  if (shortcutsModal && shortcutsModal.classList.contains('open')) {
    shortcutsModal.classList.remove('open');
    return true;
  }
  const updaterModal = document.getElementById('appUpdaterModal');
  if (updaterModal && updaterModal.classList.contains('open')) {
    const updaterCloseBtn = updaterModal.querySelector('#updaterCloseBtn');
    if (!updaterCloseBtn || !updaterCloseBtn.disabled) {
      updaterModal.classList.remove('open');
    }
    return true;
  }
  const settingsModal = document.getElementById('settingsModal');
  if (settingsModal && settingsModal.classList.contains('open')) {
    closeSettingsModal();
    return true;
  }
  const isStandalonePr = document.body.classList.contains('pr-standalone-window');
  if (!isStandalonePr && prUI.modal && prUI.modal.classList.contains('open')) {
    closePrModal();
    return true;
  }
  const isStandaloneExplore = document.body.classList.contains('explore-standalone-window');
  const ghExploreModal = document.getElementById('ghExploreModal');
  if (!isStandaloneExplore && ghExploreModal && ghExploreModal.classList.contains('open')) {
    closeGhExploreModal();
    return true;
  }
  if (el.repoSettingsModal && el.repoSettingsModal.classList.contains('open')) {
    closeRepoSettingsModal();
    return true;
  }
  if (el.createStashModal && el.createStashModal.classList.contains('open')) {
    closeCreateStashModal();
    return true;
  }
  if (el.renameStashModal && el.renameStashModal.classList.contains('open')) {
    closeRenameStashModal();
    return true;
  }
  if (el.renameBranchModal && el.renameBranchModal.classList.contains('open')) {
    closeRenameBranchModal();
    return true;
  }
  if (el.deleteBranchModal && el.deleteBranchModal.classList.contains('open')) {
    closeDeleteBranchModal();
    return true;
  }
  if (gitState.historyActionModal.open) {
    closeHistoryActionModal();
    return true;
  }
  if (gitState.cpModal.open) {
    closeCherryPickModal();
    return true;
  }
  if (gitState.conflictModal.open) {
    if (el.inlineResolver && el.inlineResolver.classList.contains('open') && el.resolverCloseBtn) {
      el.resolverCloseBtn.click();
      return true;
    }
    closeConflictModal();
    return true;
  }
  if (gitState.cloneModal.open) {
    closeCloneModal();
    return true;
  }
  if (repositoryUI.Modal && repositoryUI.Modal.classList.contains('open')) {
    closeRepositoryModal();
    return true;
  }
  if (el.accountsModal && el.accountsModal.classList.contains('open')) {
    closeAccountsModal();
    return true;
  }
  if (el.themeModal && el.themeModal.classList.contains('open')) {
    closeThemeModal();
    return true;
  }

  // 3. Inline expandable action panels
  if (el.branchPanel && el.branchPanel.classList.contains('visible')) {
    el.branchPanel.classList.remove('visible');
    return true;
  }
  if (el.rebasePanel && el.rebasePanel.classList.contains('visible')) {
    el.rebasePanel.classList.remove('visible');
    return true;
  }
  if (el.squashBox && el.squashBox.style.display === 'flex') {
    el.squashBox.style.display = 'none';
    return true;
  }

  return false;
}

async function closeCurrentWindowSafe() {
  try {
    const getWin = window.__TAURI__?.webviewWindow?.getCurrentWebviewWindow
      || window.__TAURI__?.window?.getCurrentWindow;
    if (typeof getWin === 'function') {
      await getWin().close();
      return true;
    }
  } catch {
    // Fallback to window.close below
  }
  if (typeof window.close === 'function') {
    window.close();
    return true;
  }
  return false;
}

export async function handleCloseTabOrPopup() {
  if (closeTopmostPopup()) return true;
  if (await closeActiveTab()) return true;
  const params = new URLSearchParams(window.location.search);
  if (params.get('window')) {
    return closeCurrentWindowSafe();
  }
  return false;
}

export async function cycleWorkspaceOrGitTab(delta) {
  if (await activateRelativeTab(delta)) return true;
  if (!getActiveRepo() || isPrTabActive()) return false;
  const idx = GIT_TABS_ORDER.indexOf(gitState.activeTab || 'changes');
  const baseIdx = idx === -1 ? 0 : idx;
  const nextIdx = ((baseIdx + delta) % GIT_TABS_ORDER.length + GIT_TABS_ORDER.length) % GIT_TABS_ORDER.length;
  switchGitTab(GIT_TABS_ORDER[nextIdx]);
  return true;
}

export function navigateActiveGitList(delta) {
  if (!getActiveRepo() || isPrTabActive()) return false;
  const tab = gitState.activeTab || 'changes';
  if (tab === 'changes' && el.changesList) {
    const rows = Array.from(el.changesList.querySelectorAll('.git-item[data-path]'));
    if (!rows.length) return false;
    const curIdx = rows.findIndex((r) => r.classList.contains('active'));
    const nextIdx = curIdx === -1
      ? (delta > 0 ? 0 : rows.length - 1)
      : Math.max(0, Math.min(rows.length - 1, curIdx + delta));
    const targetRow = rows[nextIdx];
    if (targetRow) {
      targetRow.click();
      targetRow.scrollIntoView({ block: 'nearest' });
      return true;
    }
  } else if (tab === 'history' && el.commitsList) {
    const rows = Array.from(el.commitsList.querySelectorAll('.git-item[data-commit-idx]'));
    if (!rows.length) return false;
    const curIdx = rows.findIndex((r) => r.classList.contains('active'));
    const nextIdx = curIdx === -1
      ? (delta > 0 ? 0 : rows.length - 1)
      : Math.max(0, Math.min(rows.length - 1, curIdx + delta));
    const targetRow = rows[nextIdx];
    if (targetRow) {
      targetRow.click();
      targetRow.scrollIntoView({ block: 'nearest' });
      return true;
    }
  } else if (tab === 'stashes' && el.stashesList) {
    const rows = Array.from(el.stashesList.querySelectorAll('.git-item'));
    if (!rows.length) return false;
    const curIdx = rows.findIndex((r) => r.classList.contains('active'));
    const nextIdx = curIdx === -1
      ? (delta > 0 ? 0 : rows.length - 1)
      : Math.max(0, Math.min(rows.length - 1, curIdx + delta));
    const targetRow = rows[nextIdx];
    if (targetRow) {
      targetRow.click();
      targetRow.scrollIntoView({ block: 'nearest' });
      return true;
    }
  }
  return false;
}

export function toggleActiveChangedFileCheckbox() {
  if (!getActiveRepo() || isPrTabActive() || (gitState.activeTab || 'changes') !== 'changes' || !el.changesList) {
    return false;
  }
  const activeRow = el.changesList.querySelector('.changes-file-row.active')
    || el.changesList.querySelector('.changes-file-row');
  if (!activeRow) return false;
  const checkbox = activeRow.querySelector('.changes-file-checkbox');
  if (!checkbox) return false;
  checkbox.checked = !checkbox.checked;
  checkbox.dispatchEvent(new Event('change', { bubbles: true }));
  return true;
}

export function handleSelectAll() {
  const active = document.activeElement;
  if (active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA') && typeof active.select === 'function') {
    active.select();
    return true;
  }
  if (active && active.isContentEditable && window.getSelection && document.createRange) {
    const range = document.createRange();
    range.selectNodeContents(active);
    const sel = window.getSelection();
    if (sel) {
      sel.removeAllRanges();
      sel.addRange(range);
      return true;
    }
  }
  if (!isAnyModalOpen() && getActiveRepo() && !isPrTabActive() && (gitState.activeTab || 'changes') === 'changes') {
    return selectAllChangedFiles();
  }
  return false;
}
