import { invoke, escapeHtml, showToast } from './utils.js';
import { gitState } from './state.js';
import { renderUnifiedDiff } from './diff.js';

let reflogEntries = [];
let selectedSha = null;
let reflogCallbacks = null;
let initialized = false;

function getElements() {
  return {
    modal: document.getElementById('reflogModal'),
    closeBtn: document.getElementById('reflogModalCloseBtn'),
    filterInput: document.getElementById('reflogFilterInput'),
    refreshBtn: document.getElementById('reflogRefreshBtn'),
    list: document.getElementById('reflogList'),
    diffHead: document.getElementById('reflogDiffHead'),
    diffBody: document.getElementById('reflogDiffBody'),
  };
}

function getFilteredEntries(query) {
  const q = (query || '').trim().toLowerCase();
  if (!q) return reflogEntries;
  return reflogEntries.filter((entry) => {
    const selector = (entry.selector || '').toLowerCase();
    const action = (entry.action || '').toLowerCase();
    const message = (entry.message || '').toLowerCase();
    const sha = (entry.sha || '').toLowerCase();
    const shortSha = (entry.shortSha || '').toLowerCase();
    return (
      selector.includes(q) ||
      action.includes(q) ||
      message.includes(q) ||
      sha.includes(q) ||
      shortSha.includes(q)
    );
  });
}

async function previewEntryDiff(entry) {
  const { diffHead, diffBody } = getElements();
  if (!diffHead || !diffBody) return;

  selectedSha = entry.sha;
  diffHead.textContent = `${entry.selector} · ${entry.shortSha} · ${entry.action}: ${entry.message}`;
  diffBody.innerHTML = '<div class="empty-state">Loading diff…</div>';

  try {
    const diff = await invoke('git_commit_diff', {
      repoPath: gitState.repoRoot,
      sha: entry.sha,
    });
    renderUnifiedDiff(diffBody, diff || '');
  } catch (err) {
    diffBody.innerHTML = `<div class="empty-state">${escapeHtml(String(err))}</div>`;
  }
}

async function handleCheckout(entry) {
  try {
    await invoke('git_checkout_commit', {
      repoPath: gitState.repoRoot,
      sha: entry.sha,
    });
    showToast(`Checked out ${entry.shortSha || entry.sha}`);
    await reflogCallbacks?.onRecovered?.();
  } catch (err) {
    showToast(`Checkout failed: ${err}`, 'error');
  }
}

async function handleResetMixed(entry) {
  try {
    await invoke('git_reset_to_commit', {
      repoPath: gitState.repoRoot,
      sha: entry.sha,
      mode: 'mixed',
    });
    showToast(`Reset (--mixed) to ${entry.shortSha || entry.sha}`);
    await reflogCallbacks?.onRecovered?.();
  } catch (err) {
    showToast(`Reset failed: ${err}`, 'error');
  }
}

async function handleRecoverBranch(entry) {
  const branchName = window.prompt(
    `Create recovery branch at ${entry.shortSha || entry.sha}:`,
    `recover-${entry.shortSha || 'commit'}`
  );
  if (!branchName || !branchName.trim()) return;

  try {
    await invoke('git_recover_reflog_branch', {
      repoPath: gitState.repoRoot,
      branchName: branchName.trim(),
      targetSha: entry.sha,
    });
    showToast(`Created branch ${branchName.trim()}`);
    await reflogCallbacks?.onRecovered?.();
  } catch (err) {
    showToast(`Branch recovery failed: ${err}`, 'error');
  }
}

function renderReflogList() {
  const { list, filterInput, diffHead, diffBody } = getElements();
  if (!list) return;

  const filtered = getFilteredEntries(filterInput ? filterInput.value : '');
  list.innerHTML = '';

  if (filtered.length === 0) {
    list.innerHTML = '<div class="empty-state">No reflog entries found.</div>';
    if (diffHead) diffHead.textContent = 'Select a reflog entry to preview';
    if (diffBody) diffBody.innerHTML = '';
    return;
  }

  for (const entry of filtered) {
    const item = document.createElement('div');
    item.className = 'reflog-item' + (entry.sha === selectedSha ? ' active' : '');
    item.dataset.sha = entry.sha;

    item.innerHTML = `
      <div class="reflog-item-main">
        <div class="reflog-item-top">
          <span class="reflog-selector">${escapeHtml(entry.selector || '')}</span>
          <span class="reflog-action-badge">${escapeHtml(entry.action || '')}</span>
          <span class="reflog-sha">${escapeHtml(entry.shortSha || '')}</span>
          <span class="reflog-date">${escapeHtml(entry.date || '')}</span>
        </div>
        <div class="reflog-message">${escapeHtml(entry.message || '')}</div>
      </div>
      <div class="reflog-item-actions">
        <button type="button" class="btn btn-xs reflog-checkout-btn">Checkout</button>
        <button type="button" class="btn btn-xs reflog-reset-btn">Reset (--mixed)</button>
        <button type="button" class="btn btn-xs reflog-branch-btn">Branch...</button>
      </div>
    `;

    item.addEventListener('click', (e) => {
      if (e.target.closest('.reflog-item-actions')) return;
      list.querySelectorAll('.reflog-item.active').forEach((el) => el.classList.remove('active'));
      item.classList.add('active');
      previewEntryDiff(entry);
    });

    item.querySelector('.reflog-checkout-btn')?.addEventListener('click', (e) => {
      e.stopPropagation();
      handleCheckout(entry);
    });

    item.querySelector('.reflog-reset-btn')?.addEventListener('click', (e) => {
      e.stopPropagation();
      handleResetMixed(entry);
    });

    item.querySelector('.reflog-branch-btn')?.addEventListener('click', (e) => {
      e.stopPropagation();
      handleRecoverBranch(entry);
    });

    list.appendChild(item);
  }
}

export async function loadReflog(limit = 200) {
  const { list, diffHead, diffBody } = getElements();
  if (!gitState.repoRoot) {
    reflogEntries = [];
    selectedSha = null;
    if (list) list.innerHTML = '<div class="empty-state">No repository open.</div>';
    if (diffHead) diffHead.textContent = 'Select a reflog entry to preview';
    if (diffBody) diffBody.innerHTML = '';
    return [];
  }

  if (list) list.innerHTML = '<div class="empty-state">Loading reflog…</div>';

  try {
    const entries = await invoke('git_list_reflog', {
      repoPath: gitState.repoRoot,
      limit,
    });
    reflogEntries = Array.isArray(entries) ? entries : [];
    renderReflogList();
    return reflogEntries;
  } catch (err) {
    reflogEntries = [];
    if (list) {
      list.innerHTML = `<div class="empty-state">${escapeHtml(String(err))}</div>`;
    }
    showToast(`Failed to load reflog: ${err}`, 'error');
    return [];
  }
}

export async function openReflogModal() {
  const { modal, filterInput } = getElements();
  if (!modal) return;
  modal.classList.remove('hidden');
  modal.classList.add('open');
  if (filterInput) filterInput.value = '';
  selectedSha = null;
  await loadReflog();
}

export function closeReflogModal() {
  const { modal } = getElements();
  if (!modal) return;
  modal.classList.add('hidden');
  modal.classList.remove('open');
}

export function initReflogModal(callbacks = {}) {
  reflogCallbacks = callbacks;
  if (initialized) return;
  initialized = true;

  const { closeBtn, filterInput, refreshBtn, modal } = getElements();

  closeBtn?.addEventListener('click', () => closeReflogModal());
  refreshBtn?.addEventListener('click', () => loadReflog());
  filterInput?.addEventListener('input', () => renderReflogList());
  modal?.addEventListener('click', (e) => {
    if (e.target === modal) closeReflogModal();
  });
}
