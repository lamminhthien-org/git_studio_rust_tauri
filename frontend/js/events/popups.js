import { gitState } from '../state.js';
import { el } from '../dom.js';
import { closeThemeModal } from '../theme.js';
import { closeRepoSettingsModal, closeRepositoryModal, repositoryUI } from '../repository.js';
import { closeAccountsModal } from '../accounts.js';
import { closeCloneModal } from '../clone.js';
import { closeCommitContextMenu } from '../branches-commits.js';
import { closeHistoryActionModal } from '../history-actions.js';
import { closeCherryPickModal } from '../cherry-pick.js';
import { closeConflictModal } from '../conflicts.js';
import { closeCreateStashModal, closeRenameStashModal } from '../stashes-sync.js';
import { closePrFindBar, closePrModal, prUI } from '../pull-requests.js';
import { closeSettingsModal } from '../settings-modal.js';
import { closeGhExploreModal } from '../gh-explore.js';
import { closeSearchableSelectPopup } from '../searchable-select.js';
import { closeActiveTab } from '../tabs.js';
import { closeAllHeaderDropdowns, closeRepoAddMenu } from './dropdowns.js';
import { closeDeleteBranchModal, closeRenameBranchModal } from './branches.js';
import { closeCoAuthorsPopover, closeCommitGearMenu } from './commit-sync.js';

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
  if (closeCommitGearMenu()) return true;
  if (closeCoAuthorsPopover()) return true;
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
