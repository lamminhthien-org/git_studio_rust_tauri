import { getActiveRepo, gitState } from '../state.js';
import { el } from '../dom.js';
import { resetZoom, zoomIn, zoomOut } from '../theme.js';
import { applyRepoRailCollapsed } from '../rail.js';
import { selectAllChangedFiles } from '../changes.js';
import { switchGitTab } from '../stashes-sync.js';
import { activateRelativeTab, isPrTabActive, reopenClosedTab } from '../tabs.js';
import { isCoAuthorsInput } from './commit-sync.js';
import { closeTopmostPopup, handleCloseTabOrPopup, isAnyModalOpen } from './popups.js';

const GIT_TABS_ORDER = ['changes', 'history', 'stashes', 'worktrees', 'search'];

function isEditableElement(target) {
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || Boolean(target.isContentEditable);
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

function navigateActiveGitList(delta) {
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

function toggleActiveChangedFileCheckbox() {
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

window.closeTabOrPopup = handleCloseTabOrPopup;
window.cycleWorkspaceOrGitTab = cycleWorkspaceOrGitTab;
window.reopenWorkspaceTab = reopenClosedTab;

document.addEventListener('keydown', (e) => {
  const hasPrimaryMod = e.ctrlKey || e.metaKey;

  // Ctrl+Tab / Ctrl+Shift+Tab cycles tabs on all platforms
  if (e.ctrlKey && !e.metaKey && !e.altKey && e.key === 'Tab') {
    e.preventDefault();
    cycleWorkspaceOrGitTab(e.shiftKey ? -1 : 1);
    return;
  }

  // Alt+Cmd/Ctrl+Left / Right cycles tabs
  if (hasPrimaryMod && e.altKey && !e.shiftKey && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) {
    e.preventDefault();
    cycleWorkspaceOrGitTab(e.key === 'ArrowRight' ? 1 : -1);
    return;
  }

  // Alt+Shift+Cmd/Ctrl+T reopens the last closed workspace tab
  if (hasPrimaryMod && e.altKey && e.shiftKey && (e.key === 't' || e.key === 'T' || e.code === 'KeyT')) {
    e.preventDefault();
    reopenClosedTab();
    return;
  }

  if (hasPrimaryMod && !e.altKey) {
    // Cmd/Ctrl + A -> select all changed files when on Changes tab (outside inputs/modals)
    if (!e.shiftKey && (e.key === 'a' || e.key === 'A' || e.code === 'KeyA')) {
      if (
        !isEditableElement(e.target) &&
        !isAnyModalOpen() &&
        getActiveRepo() &&
        !isPrTabActive() &&
        (gitState.activeTab || 'changes') === 'changes'
      ) {
        if (selectAllChangedFiles()) {
          e.preventDefault();
          return;
        }
      }
    }

    // Cmd/Ctrl + W -> close topmost popup/modal first, otherwise close active workspace tab
    if (!e.shiftKey && (e.key === 'w' || e.key === 'W' || e.code === 'KeyW')) {
      e.preventDefault();
      handleCloseTabOrPopup();
      return;
    }

    // Shift + Cmd/Ctrl + [ or ] -> previous / next tab
    if (e.shiftKey && (e.key === ']' || e.key === '}' || e.code === 'BracketRight')) {
      e.preventDefault();
      cycleWorkspaceOrGitTab(1);
      return;
    }
    if (e.shiftKey && (e.key === '[' || e.key === '{' || e.code === 'BracketLeft')) {
      e.preventDefault();
      cycleWorkspaceOrGitTab(-1);
      return;
    }

    // Cmd/Ctrl + 1..5 -> switch repository sub-tabs when no modal is open
    if (!e.shiftKey && !isAnyModalOpen()) {
      const digitMap = {
        '1': 'changes',
        '2': 'history',
        '3': 'stashes',
        '4': 'worktrees',
        '5': 'search',
      };
      const targetTab = digitMap[e.key];
      if (targetTab && getActiveRepo()) {
        e.preventDefault();
        switchGitTab(targetTab);
        return;
      }
    }

    // Cmd/Ctrl + / or Cmd/Ctrl + ? -> toggle Keyboard Shortcuts modal
    if (e.key === '/' || e.key === '?' || e.code === 'Slash') {
      e.preventDefault();
      const shortcutsModal = document.getElementById('keyboardShortcutsModal');
      if (shortcutsModal && shortcutsModal.classList.contains('open')) {
        shortcutsModal.classList.remove('open');
      } else if (typeof window.handleMenuAction === 'function') {
        window.handleMenuAction('show-keyboard-shortcuts');
      }
      return;
    }

    // Cmd/Ctrl + Shift + F -> open repository code/file Search tab
    if (e.shiftKey && (e.key === 'f' || e.key === 'F') && !isAnyModalOpen() && getActiveRepo()) {
      // Note: macOS menu maps Shift+Cmd+F to Show in Finder; keep Ctrl+Shift+F or non-menu fallback working smoothly
    }

    // Cmd/Ctrl + K -> focus repository filter (quick switch repository)
    if (!e.shiftKey && (e.key === 'k' || e.key === 'K') && !isAnyModalOpen()) {
      e.preventDefault();
      if (el.appShell && el.appShell.classList.contains('repo-rail-collapsed')) {
        applyRepoRailCollapsed(false, { persist: true });
      }
      if (el.repoFilterInput) {
        el.repoFilterInput.focus();
        el.repoFilterInput.select();
      }
      return;
    }

    // Cmd/Ctrl + Enter -> Commit changes
    if (!e.shiftKey && (e.key === 'Enter' || e.code === 'Enter' || e.code === 'NumpadEnter')) {
      const target = e.target;
      const inCommitBox = Boolean(
        target === el.commitSummary ||
        target === el.commitDesc ||
        isCoAuthorsInput(target)
      );
      const anyModalOpen = isAnyModalOpen();
      const changesTabActive = Boolean(
        document.querySelector('[data-git-tab="changes"].active')
      );
      const inOtherInput = Boolean(!inCommitBox && isEditableElement(target));
      if ((inCommitBox || (changesTabActive && !inOtherInput)) && !anyModalOpen && el.commitBtn && !el.commitBtn.disabled) {
        e.preventDefault();
        el.commitBtn.click();
        return;
      }
    }

    if (e.key === '+' || e.key === '=' || e.code === 'Equal' || e.code === 'NumpadAdd') {
      e.preventDefault();
      zoomIn();
      return;
    }
    if (e.key === '-' || e.key === '_' || e.code === 'Minus' || e.code === 'NumpadSubtract') {
      e.preventDefault();
      zoomOut();
      return;
    }
    if (e.key === '0' || e.code === 'Digit0' || e.code === 'Numpad0') {
      e.preventDefault();
      resetZoom();
      return;
    }
  }

  // F5 -> Refresh repository status (when no modal is open)
  if (e.key === 'F5' && !hasPrimaryMod && !e.altKey && !isAnyModalOpen()) {
    e.preventDefault();
    if (el.refreshBtn && !el.refreshBtn.disabled) {
      el.refreshBtn.click();
    }
    return;
  }

  if (e.key === 'Escape') {
    if (closeTopmostPopup()) {
      e.preventDefault();
      return;
    }
    if (isEditableElement(e.target) && typeof e.target.blur === 'function') {
      e.target.blur();
    }
    return;
  }

  // Single-key list navigation when focus is not inside an input/button/modal
  if (!hasPrimaryMod && !e.altKey && !isAnyModalOpen() && !isEditableElement(e.target)) {
    const tag = e.target?.tagName;
    const onInteractiveControl = tag === 'BUTTON' || tag === 'A' || tag === 'SUMMARY';
    if ((e.key === 'ArrowDown' || e.key === 'j') && !e.shiftKey) {
      if (navigateActiveGitList(1)) {
        e.preventDefault();
        return;
      }
    }
    if ((e.key === 'ArrowUp' || e.key === 'k') && !e.shiftKey) {
      if (navigateActiveGitList(-1)) {
        e.preventDefault();
        return;
      }
    }
    if (e.key === ' ' && !e.shiftKey && !onInteractiveControl) {
      if (toggleActiveChangedFileCheckbox()) {
        e.preventDefault();
      }
    }
  }
});
