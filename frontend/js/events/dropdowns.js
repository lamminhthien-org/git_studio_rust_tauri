import { debounce, parseRustError, showToast } from '../utils.js';
import { appState } from '../state.js';
import { el } from '../dom.js';
import {
  applyRepoRailCollapsed,
  handleAddLocalRepo,
  renderRail,
  REPO_RAIL_COLLAPSED_KEY,
  toggleRepoRail,
} from '../rail.js';
import { openRepositoryModal } from '../repository.js';
import { openAccountsModal } from '../accounts.js';
import { openCloneModal } from '../clone.js';

export async function runWithToast(fn, errorPrefix) {
  try {
    return await fn();
  } catch (err) {
    showToast(`${errorPrefix}: ${parseRustError(err).message}`);
  }
}

el.addLocalRepoBtn.onclick = handleAddLocalRepo;
el.welcomeAddRepoBtn.onclick = handleAddLocalRepo;
el.openCloneModalBtn.onclick = openCloneModal;
el.welcomeCloneBtn.onclick = openCloneModal;
el.openAccountsBtn.onclick = openAccountsModal;
if (el.toggleRepoRailBtn) {
  el.toggleRepoRailBtn.onclick = toggleRepoRail;
  applyRepoRailCollapsed(localStorage.getItem(REPO_RAIL_COLLAPSED_KEY) === 'true');
}
el.welcomeAccountsBtn.onclick = openAccountsModal;
document.getElementById('openCreateRepoBtn').onclick = () => openRepositoryModal('create');
document.getElementById('welcomeCreateRepoBtn').onclick = () => openRepositoryModal('create');
document.getElementById('publishRepositoryBtn').onclick = () => openRepositoryModal('publish');

el.repoFilterInput.oninput = debounce(() => {
  appState.repoFilter = el.repoFilterInput.value;
  renderRail();
}, 100);

const repoAddDropdownBtn = document.getElementById('repoAddDropdownBtn');
const repoAddMenu = document.getElementById('repoAddMenu');

export function closeRepoAddMenu() {
  if (repoAddMenu && repoAddMenu.style.display !== 'none') {
    repoAddMenu.style.display = 'none';
    if (repoAddDropdownBtn) repoAddDropdownBtn.setAttribute('aria-expanded', 'false');
    return true;
  }
  return false;
}

if (repoAddDropdownBtn && repoAddMenu) {
  repoAddDropdownBtn.onclick = (e) => {
    e.stopPropagation();
    const isOpen = repoAddMenu.style.display !== 'none';
    if (isOpen) {
      closeRepoAddMenu();
    } else {
      repoAddMenu.style.display = 'block';
      repoAddDropdownBtn.setAttribute('aria-expanded', 'true');
    }
  };
  repoAddMenu.addEventListener('click', () => closeRepoAddMenu());
  document.addEventListener('click', (e) => {
    if (repoAddMenu.style.display !== 'none' && !repoAddMenu.contains(e.target) && e.target !== repoAddDropdownBtn) {
      closeRepoAddMenu();
    }
  });
}

// Header dropdown menus (Branch actions, Push options, Open in, GitHub)
const headerDropdownClosers = [];

export function closeAllHeaderDropdowns(exceptMenu) {
  let closed = false;
  headerDropdownClosers.forEach(({ menu, close }) => {
    if (menu !== exceptMenu && menu.style.display !== 'none') {
      close();
      closed = true;
    }
  });
  return closed;
}

function wireHeaderDropdown(btnId, menuId) {
  const btn = document.getElementById(btnId);
  const menu = document.getElementById(menuId);
  if (!btn || !menu) return;
  const close = () => {
    menu.style.display = 'none';
    btn.setAttribute('aria-expanded', 'false');
  };
  headerDropdownClosers.push({ menu, close });
  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    const isOpen = menu.style.display !== 'none';
    closeAllHeaderDropdowns(menu);
    if (isOpen) {
      close();
    } else {
      menu.style.display = 'block';
      btn.setAttribute('aria-expanded', 'true');
    }
  });
  menu.addEventListener('click', () => close());
  document.addEventListener('click', (e) => {
    if (menu.style.display !== 'none' && !menu.contains(e.target) && !btn.contains(e.target)) {
      close();
    }
  });
}

wireHeaderDropdown('gitBranchMenuBtn', 'gitBranchMenu');
wireHeaderDropdown('gitPushMenuBtn', 'gitPushMenu');
wireHeaderDropdown('gitOpenInMenuBtn', 'gitOpenInMenu');
wireHeaderDropdown('gitOpenTerminalMenuBtn', 'gitOpenTerminalMenu');
wireHeaderDropdown('gitGithubMenuBtn', 'gitGithubMenu');
