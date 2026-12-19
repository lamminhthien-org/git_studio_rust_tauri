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
  renderWorktreeActions(wt);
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
  selectedWorktreePath = active.path;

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

async function runWorktreeOp(cmd, args, okMsg) {
  try {
    await invoke(cmd, { repoPath: gitState.repoRoot, ...args });
    showToast(okMsg);
    clearForm();
    await refreshGitWorktrees();
  } catch (err) {
    showToast('Worktree error: ' + parseRustError(err).message);
  }
}

function clearForm() {
  const f = document.getElementById('gitWorktreeForm');
  if (f) f.innerHTML = '';
}

function showForm(title, fields, submitLabel, onSubmit) {
  const f = document.getElementById('gitWorktreeForm');
  if (!f) return;
  f.innerHTML = '';
  const box = document.createElement('div');
  box.className = 'worktree-detail-card';
  const h = document.createElement('div');
  h.innerHTML = `<strong>${escapeHtml(title)}</strong>`;
  box.appendChild(h);
  const inputs = {};
  fields.forEach((fd) => {
    const row = document.createElement('div');
    row.className = 'worktree-detail-row';
    const label = document.createElement('label');
    label.textContent = fd.label + ' ';
    const input = document.createElement('input');
    input.type = fd.type || 'text';
    if (fd.type === 'checkbox') input.checked = !!fd.value;
    else input.value = fd.value || '';
    input.style.width = fd.type === 'checkbox' ? 'auto' : '70%';
    label.appendChild(input);
    row.appendChild(label);
    box.appendChild(row);
    inputs[fd.name] = input;
  });
  const ok = document.createElement('button');
  ok.type = 'button';
  ok.className = 'git-btn';
  ok.textContent = submitLabel;
  ok.onclick = () => {
    const vals = {};
    for (const k in inputs) {
      vals[k] = inputs[k].type === 'checkbox' ? inputs[k].checked : inputs[k].value;
    }
    onSubmit(vals);
  };
  const cancel = document.createElement('button');
  cancel.type = 'button';
  cancel.className = 'git-btn';
  cancel.textContent = 'Cancel';
  cancel.onclick = clearForm;
  box.append(ok, cancel);
  f.appendChild(box);
}

function showAddForm() {
  if (!gitState.repoRoot) return;
  showForm(
    'New worktree',
    [
      { name: 'path', label: 'Path' },
      { name: 'branch', label: 'Branch' },
      { name: 'createBranch', label: 'Create new branch', type: 'checkbox', value: true },
    ],
    'Create',
    (v) =>
      runWorktreeOp(
        'git_worktree_add',
        { path: v.path, branch: v.branch, createBranch: v.createBranch },
        'Worktree created',
      ),
  );
}

function renderWorktreeActions(wt) {
  const box = document.getElementById('gitWorktreeActions');
  if (!box) return;
  box.innerHTML = '';
  if (!wt || wt.isBare) return;
  const mk = (text, fn) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'git-btn';
    b.textContent = text;
    b.onclick = fn;
    box.appendChild(b);
    return b;
  };
  if (!wt.isMain) {
    if (wt.branch) {
      mk('Rename', () =>
        showForm('Rename branch', [{ name: 'name', label: 'New name', value: wt.branch }], 'Rename', (v) =>
          runWorktreeOp(
            'git_worktree_rename_branch',
            { oldBranch: wt.branch, newBranch: v.name },
            'Branch renamed',
          ),
        ),
      );
    }
    mk('Move', () =>
      showForm('Move worktree', [{ name: 'newPath', label: 'New path', value: wt.path }], 'Move', (v) =>
        runWorktreeOp('git_worktree_move', { path: wt.path, newPath: v.newPath }, 'Worktree moved'),
      ),
    );
    if (wt.isLocked) {
      mk('Unlock', () =>
        runWorktreeOp('git_worktree_lock', { path: wt.path, lock: false, reason: '' }, 'Worktree unlocked'),
      );
    } else {
      mk('Lock', () =>
        showForm('Lock worktree', [{ name: 'reason', label: 'Reason' }], 'Lock', (v) =>
          runWorktreeOp('git_worktree_lock', { path: wt.path, lock: true, reason: v.reason }, 'Worktree locked'),
        ),
      );
    }
    mk('Delete', () =>
      showForm(
        `Delete worktree ${wt.path}?`,
        [{ name: 'force', label: 'Force (discard changes)', type: 'checkbox' }],
        'Delete',
        (v) => runWorktreeOp('git_worktree_remove', { path: wt.path, force: v.force }, 'Worktree deleted'),
      ),
    );
  }
}

const addBtn = document.getElementById('gitWorktreeAddBtn');
if (addBtn) addBtn.onclick = showAddForm;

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
