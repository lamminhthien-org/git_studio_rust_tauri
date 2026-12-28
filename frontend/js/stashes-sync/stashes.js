import { escapeHtml, invoke, parseRustError, showToast } from '../utils.js';
import { gitState } from '../state.js';
import { el } from '../dom.js';
import { withLoading } from '../repository.js';
import { renderUnifiedDiff } from '../diff.js';
import { refreshAllGit } from '../refresh-bus.js';

let renameStashTarget = '';

export async function refreshGitStashes(getRefreshGeneration) {
  const reqRepo = gitState.repoRoot;
  if (!reqRepo) return;
  const gen = getRefreshGeneration();
  const stashes = await invoke('git_stashes', { repoPath: reqRepo });
  if (gen !== getRefreshGeneration() || gitState.repoRoot !== reqRepo) return;

  el.stashesCount.textContent = stashes.length ? '(' + stashes.length + ')' : '';
  el.stashesList.innerHTML = '';

  if (!stashes.length) {
    el.stashesList.innerHTML = '<div class="git-empty">No stashes saved.</div>';
    return;
  }

  const frag = document.createDocumentFragment();
  stashes.forEach((s) => {
    const row = document.createElement('div');
    row.className = 'git-item' + (gitState.selectedStashRef === s.ref ? ' active' : '');
    row.style.flexDirection = 'column';
    row.style.alignItems = 'stretch';
    row.innerHTML =
      '<div style="display:flex;align-items:center;justify-content:space-between;gap:6px">' +
        '<span class="git-item-name" style="font-weight:600"></span>' +
        '<span style="font-size:10.5px;color:var(--muted)">' + escapeHtml(s.ref) + '</span>' +
      '</div>' +
      '<div style="display:flex;align-items:center;justify-content:space-between;gap:4px;margin-top:4px">' +
        '<span style="font-size:11px;color:var(--muted)">' + escapeHtml(s.relativeDate) + '</span>' +
        '<div style="display:flex;gap:4px">' +
          '<button class="git-btn git-btn-sm rename-btn" title="Set stash name">Rename</button>' +
          '<button class="git-btn git-btn-sm apply-btn">Apply</button>' +
          '<button class="git-btn git-btn-sm pop-btn">Pop</button>' +
          '<button class="git-btn git-btn-danger git-btn-sm drop-btn">Drop</button>' +
        '</div>' +
      '</div>';
    row.querySelector('.git-item-name').textContent = s.message;
    const renameBtn = row.querySelector('.rename-btn');
    const applyBtn = row.querySelector('.apply-btn');
    const popBtn = row.querySelector('.pop-btn');
    const dropBtn = row.querySelector('.drop-btn');
    const rowBtns = [renameBtn, applyBtn, popBtn, dropBtn];
    renameBtn.onclick = (e) => { e.stopPropagation(); openRenameStashModal(s.ref, s.message); };
    applyBtn.onclick = (e) => { e.stopPropagation(); withLoading(rowBtns, () => runStashAction('apply', s.ref)); };
    popBtn.onclick = (e) => { e.stopPropagation(); withLoading(rowBtns, () => runStashAction('pop', s.ref)); };
    dropBtn.onclick = (e) => { e.stopPropagation(); withLoading(rowBtns, () => runStashAction('drop', s.ref)); };
    row.onclick = () => selectStash(s.ref, getRefreshGeneration);
    frag.appendChild(row);
  });
  el.stashesList.appendChild(frag);
}

export async function selectStash(ref, getRefreshGeneration = () => 0) {
  const reqRepo = gitState.repoRoot;
  const gen = getRefreshGeneration();
  gitState.selectedStashRef = ref;
  el.stashDiffHead.textContent = ref;
  el.stashDiffBody.innerHTML = '<div class="git-empty">Loading stash diff...</div>';
  try {
    const diff = await invoke('git_stash_diff', { repoPath: reqRepo, stashRef: ref });
    if (gen !== getRefreshGeneration() || gitState.repoRoot !== reqRepo || gitState.selectedStashRef !== ref) return;
    renderUnifiedDiff(el.stashDiffBody, diff);
  } catch (err) {
    if (gen !== getRefreshGeneration() || gitState.repoRoot !== reqRepo || gitState.selectedStashRef !== ref) return;
    el.stashDiffBody.innerHTML = '<div class="git-empty error">' + escapeHtml(parseRustError(err).message) + '</div>';
  }
}

export function openCreateStashModal(defaults = {}) {
  if (!gitState.repoRoot) return;
  const includeAll = Boolean(defaults.includeAll);
  const includeUntracked = includeAll ? true : (defaults.includeUntracked !== undefined ? Boolean(defaults.includeUntracked) : true);
  el.createStashMessage.value = defaults.message || '';
  el.createStashAll.checked = includeAll;
  el.createStashUntracked.checked = includeUntracked;
  el.createStashUntracked.disabled = includeAll;
  el.createStashError.style.display = 'none';
  el.createStashError.textContent = '';
  el.createStashConfirmBtn.disabled = false;
  el.createStashConfirmBtn.textContent = 'Create Stash';
  el.createStashModal.classList.add('open');
  setTimeout(() => {
    el.createStashMessage.focus();
    el.createStashMessage.select();
  }, 0);
}

export function closeCreateStashModal() {
  el.createStashModal.classList.remove('open');
  el.createStashConfirmBtn.disabled = false;
  el.createStashConfirmBtn.textContent = 'Create Stash';
}

export function openRenameStashModal(stashRef, currentMessage = '') {
  if (!gitState.repoRoot || !stashRef) return;
  renameStashTarget = stashRef;
  el.renameStashMessage.innerHTML = 'Set a new name for stash <strong>' + escapeHtml(stashRef) + '</strong>:';
  el.renameStashInput.value = currentMessage || '';
  el.renameStashError.style.display = 'none';
  el.renameStashError.textContent = '';
  el.renameStashConfirmBtn.disabled = false;
  el.renameStashConfirmBtn.textContent = 'Save Name';
  el.renameStashModal.classList.add('open');
  setTimeout(() => {
    el.renameStashInput.focus();
    el.renameStashInput.select();
  }, 0);
}

export function closeRenameStashModal() {
  el.renameStashModal.classList.remove('open');
  el.renameStashConfirmBtn.disabled = false;
  el.renameStashConfirmBtn.textContent = 'Save Name';
}

export function getRenameStashTarget() {
  return renameStashTarget;
}

export async function runStashAction(action, stashRef, overrides = {}) {
  try {
    const message = overrides.message !== undefined ? overrides.message : el.stashMessage.value;
    const includeUntracked = overrides.includeUntracked !== undefined ? overrides.includeUntracked : el.stashUntracked.checked;
    const includeAll = overrides.includeAll !== undefined ? overrides.includeAll : el.stashAll.checked;
    await invoke('git_stash_action', {
      repoPath: gitState.repoRoot,
      action,
      stashRef,
      message,
      includeUntracked,
      includeAll,
    });
    if (action === 'push' && overrides.message === undefined) el.stashMessage.value = '';
    await refreshAllGit();
    showToast(overrides.toast || ('Stash ' + action + ' completed'));
  } catch (err) {
    showToast('Stash error: ' + parseRustError(err).message);
  }
}
