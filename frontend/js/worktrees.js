import { el } from './dom.js';
import { gitState } from './state.js';
import { escapeHtml, invoke, parseRustError, showToast } from './utils.js';

let selectedWorktreePath = null;
let cachedWorktrees = [];

function worktreeLabel(wt) {
  if (wt.isBare) return '(bare)';
  if (wt.branch) return wt.branch;
  if (wt.isDetached) return 'HEAD detached';
  return '(unknown)';
}

function renderWorktreeDetails(wt) {
  if (!el.worktreeDetailHead || !el.worktreeDetailBody) return;
  if (!wt) {
    el.worktreeDetailHead.textContent = 'Select a worktree to inspect';
    el.worktreeDetailBody.innerHTML =
      '<div class="git-empty">Select a worktree on the left to view its details.</div>';
    return;
  }

  el.worktreeDetailHead.textContent = worktreeLabel(wt);
  const badges = [];
  if (wt.isCurrent) badges.push('<span class="git-badge">Current</span>');
  if (wt.isMain) badges.push('<span class="git-badge">Main</span>');
  if (wt.isBare) badges.push('<span class="git-badge">Bare</span>');
  if (wt.isDetached) badges.push('<span class="git-badge">Detached</span>');
  if (wt.isLocked) badges.push('<span class="git-badge">Locked</span>');
  if (wt.isPrunable) badges.push('<span class="git-badge">Prunable</span>');

  const rows = [
    `<div class="worktree-detail-row"><strong>Path:</strong> <code>${escapeHtml(wt.path)}</code></div>`,
    `<div class="worktree-detail-row"><strong>Branch:</strong> ${escapeHtml(worktreeLabel(wt))}</div>`,
    `<div class="worktree-detail-row"><strong>HEAD:</strong> <code>${escapeHtml(wt.head || 'N/A')}</code></div>`,
  ];

  if (badges.length) {
    rows.push(`<div class="worktree-detail-row"><strong>Flags:</strong> ${badges.join(' ')}</div>`);
  }
  if (wt.lockReason) {
    rows.push(`<div class="worktree-detail-row"><strong>Lock Reason:</strong> ${escapeHtml(wt.lockReason)}</div>`);
  }
  if (wt.prunableReason) {
    rows.push(`<div class="worktree-detail-row"><strong>Prunable Reason:</strong> ${escapeHtml(wt.prunableReason)}</div>`);
  }

  el.worktreeDetailBody.innerHTML = `<div class="worktree-detail-card">${rows.join('')}</div>`;
}

function renderWorktreesList(worktrees) {
  cachedWorktrees = Array.isArray(worktrees) ? worktrees : [];
  if (el.worktreesCount) {
    el.worktreesCount.textContent = cachedWorktrees.length ? `(${cachedWorktrees.length})` : '';
  }
  if (!el.worktreeList) return;

  if (!cachedWorktrees.length) {
    el.worktreeList.innerHTML = '<div class="git-empty">No worktrees found.</div>';
    selectedWorktreePath = null;
    renderWorktreeDetails(null);
    return;
  }

  const active =
    cachedWorktrees.find((wt) => wt.path === selectedWorktreePath) ||
    cachedWorktrees.find((wt) => wt.isCurrent) ||
    cachedWorktrees[0];
  selectedWorktreePath = active ? active.path : null;

  el.worktreeList.innerHTML = '';
  cachedWorktrees.forEach((wt) => {
    const item = document.createElement('button');
    item.type = 'button';
    item.className = 'git-list-item worktree-item' + (wt.path === selectedWorktreePath ? ' active' : '');
    const tags = [];
    if (wt.isCurrent) tags.push('current');
    if (wt.isMain) tags.push('main');
    if (wt.isLocked) tags.push('locked');
    if (wt.isPrunable) tags.push('prunable');

    item.innerHTML = `
      <div class="worktree-item-title">
        <span>${escapeHtml(worktreeLabel(wt))}</span>
        ${tags.length ? `<span class="worktree-item-tags">${escapeHtml(tags.join(' · '))}</span>` : ''}
      </div>
      <div class="worktree-item-path">${escapeHtml(wt.path)}</div>
    `;
    item.onclick = () => {
      selectedWorktreePath = wt.path;
      renderWorktreesList(cachedWorktrees);
    };
    el.worktreeList.appendChild(item);
  });

  renderWorktreeDetails(active);
}

async function refreshGitWorktrees() {
  if (!gitState.repoRoot) {
    renderWorktreesList([]);
    return;
  }
  const reqRepo = gitState.repoRoot;
  try {
    const worktrees = await invoke('git_worktrees', { repoPath: reqRepo });
    if (gitState.repoRoot !== reqRepo) return;
    renderWorktreesList(worktrees);
  } catch (err) {
    showToast('Worktrees error: ' + parseRustError(err).message);
  }
}

export { refreshGitWorktrees, renderWorktreesList };
