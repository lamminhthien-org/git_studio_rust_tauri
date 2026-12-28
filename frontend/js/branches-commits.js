import { escapeHtml, invoke } from './utils.js';
import { gitState } from './state.js';
import { el } from './dom.js';
import { handleCommitRowClick, selectCommit } from './history-actions.js';
import { openCherryPickModal } from './cherry-pick.js';
import {
  buildGitHubBranchUrl,
  buildGitHubCommitUrl,
  buildGitHubFileUrl,
  copyWithToast,
  extractTagsFromRefs,
  isBranchPublished,
  joinRepoPath,
} from './branches-commits/github-urls.js';
import {
  closeCommitContextMenu,
  openCommitContextMenu,
  openFilePathContextMenu,
  openSimpleContextMenu,
} from './branches-commits/context-menu.js';

async function refreshGitBranches() {
  const data = await invoke('git_branches', { repoPath: gitState.repoRoot });
  gitState.branches = data;

  const populate = (selectEl, includeRemote = false, selectedName = data.current) => {
    const frag = document.createDocumentFragment();
    (data.local || []).forEach((b) => {
      const opt = document.createElement('option');
      opt.value = b.name;
      opt.textContent = b.current ? '● ' + b.name : b.name;
      if (b.name === selectedName) opt.selected = true;
      frag.appendChild(opt);
    });
    if (includeRemote && data.remote && data.remote.length) {
      const grp = document.createElement('optgroup');
      grp.label = 'Remote';
      data.remote.forEach((b) => {
        const opt = document.createElement('option');
        opt.value = b.name;
        opt.textContent = b.name;
        grp.appendChild(opt);
      });
      frag.appendChild(grp);
    }
    selectEl.innerHTML = '';
    selectEl.appendChild(frag);
  };

  populate(el.branchSelect, true, data.current);
  populate(el.newBranchBase, true, data.current);
  populate(el.rebaseTargetSelect, true, data.current);
  if (el.mergeSourceSelect) populate(el.mergeSourceSelect, true, data.current);
  populate(el.historyBranchSelect, true, data.current);

  const localCount = (data.local || []).length;
  el.renameBranchBtn.disabled = !data.current;
  el.renameBranchBtn.title = data.current
    ? 'Rename current branch "' + data.current + '"'
    : 'Cannot rename branch while in detached HEAD state';

  const canDelete = Boolean(data.current) && localCount > 1;
  el.deleteBranchBtn.disabled = !canDelete;
  if (!data.current) {
    el.deleteBranchBtn.title = 'Cannot delete branch while in detached HEAD state';
  } else if (localCount <= 1) {
    el.deleteBranchBtn.title = 'Cannot delete the only local branch in this repository';
  } else {
    el.deleteBranchBtn.title = 'Delete current branch "' + data.current + '"';
  }
}

function getSelectedCommitsChronological() {
  const selectedSet = new Set(gitState.selectedCommitShas);
  return gitState.commits.filter((c) => selectedSet.has(c.sha)).reverse();
}

function updateCommitSelectionBar() {
  const count = gitState.selectedCommitShas.length;
  if (count >= 2 && el.squashCount) {
    el.squashCount.value = String(Math.min(count, 50));
  }
  if (count > 0) {
    el.commitSelectionBar.classList.add('visible');
    el.commitSelectionLabel.textContent = count === 1 ? '1 commit selected' : count + ' commits selected';
    el.selectionCherryPickBtn.textContent = count === 1 ? '🍒 Cherry-pick…' : '🍒 Cherry-pick ' + count + '…';
  } else {
    el.commitSelectionBar.classList.remove('visible');
  }
}

let commitsListDelegated = false;

function handleCommitRowContextMenu(commit, idx, e) {
  e.preventDefault();
  e.stopPropagation();
  if (!gitState.selectedCommitShas.includes(commit.sha)) {
    gitState.selectedCommitShas = [commit.sha];
    gitState.commitSelectionAnchor = idx;
    gitState.selectedCommitSha = commit.sha;
    updateCommitRowSelection();
    selectCommit(commit);
  }
  openCommitContextMenu(e.clientX, e.clientY);
}

function bindCommitsListEvents() {
  if (commitsListDelegated || !el.commitsList) return;
  commitsListDelegated = true;

  el.commitsList.addEventListener('click', (e) => {
    const row = e.target && e.target.closest('.git-item[data-commit-idx]');
    if (!row) return;
    const idx = Number(row.dataset.commitIdx);
    const c = gitState.commits[idx];
    if (!c) return;
    if (e.target.closest('.cp-btn')) {
      e.stopPropagation();
      if (gitState.selectedCommitShas.includes(c.sha) && gitState.selectedCommitShas.length > 1) {
        openCherryPickModal(getSelectedCommitsChronological());
      } else {
        gitState.selectedCommitSha = c.sha;
        gitState.selectedCommitShas = [c.sha];
        gitState.commitSelectionAnchor = idx;
        updateCommitRowSelection();
        openCherryPickModal([c]);
      }
      return;
    }
    handleCommitRowClick(c, idx, e);
  });

  el.commitsList.addEventListener('contextmenu', (e) => {
    const row = e.target && e.target.closest('.git-item[data-commit-idx]');
    if (!row) return;
    const idx = Number(row.dataset.commitIdx);
    const c = gitState.commits[idx];
    if (!c) return;
    handleCommitRowContextMenu(c, idx, e);
  });
}

function updateCommitRowSelection() {
  const selectedSet = new Set(gitState.selectedCommitShas);
  const activeSha = gitState.selectedCommitSha;
  const rows = el.commitsList.children;
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const sha = row.dataset && row.dataset.sha;
    if (!sha) continue;
    row.classList.toggle('selected', selectedSet.has(sha));
    row.classList.toggle('active', activeSha === sha);
  }
  updateCommitSelectionBar();
}

function renderCommitRows() {
  bindCommitsListEvents();
  const commits = gitState.commits || [];
  const selectedSet = new Set(gitState.selectedCommitShas);
  el.commitsList.innerHTML = '';
  if (!commits.length) {
    el.commitsList.innerHTML = '<div class="git-empty">No commits found.</div>';
    updateCommitSelectionBar();
    return;
  }

  const frag = document.createDocumentFragment();
  commits.forEach((c, idx) => {
    const row = document.createElement('div');
    const isSelected = selectedSet.has(c.sha);
    row.className = 'git-item' + (isSelected ? ' selected' : '') + (gitState.selectedCommitSha === c.sha ? ' active' : '');
    row.dataset.commitIdx = String(idx);
    row.dataset.sha = c.sha;
    row.style.flexDirection = 'column';
    row.style.alignItems = 'stretch';
    const tags = extractTagsFromRefs(c.refs);
    const tagsHtml = tags.length
      ? '<div class="git-commit-tags">' +
          tags.map((t) => '<span class="git-commit-tag-pill" title="Tag: ' + escapeHtml(t) + '">🏷️ ' + escapeHtml(t) + '</span>').join('') +
        '</div>'
      : '';
    const unpushedBadge = c.unpushed
      ? '<span class="git-commit-unpushed" title="This commit has not been pushed to the remote" aria-label="Unpushed commit">' +
          '<svg viewBox="0 0 16 16" width="14" height="14" fill="currentColor" aria-hidden="true">' +
            '<path d="M3.47 7.78a.75.75 0 0 1 0-1.06l4.25-4.25a.75.75 0 0 1 1.06 0l4.25 4.25a.751.751 0 0 1-.018 1.042.751.751 0 0 1-1.042.018L9 4.81v7.44a.75.75 0 0 1-1.5 0V4.81L4.53 7.78a.75.75 0 0 1-1.06 0Z"></path>' +
          '</svg>' +
        '</span>'
      : '';
    row.innerHTML =
      '<div style="display:flex;align-items:center;justify-content:space-between;gap:6px">' +
        '<span class="git-item-name" style="font-weight:600"></span>' +
        '<div class="git-commit-actions">' +
          unpushedBadge +
          '<button type="button" class="git-btn git-btn-sm cp-btn" title="Cherry-pick onto target branch…">🍒</button>' +
        '</div>' +
      '</div>' +
      '<div style="display:flex;justify-content:space-between;font-size:11px;color:var(--muted)">' +
        '<span>' + escapeHtml(c.shortSha) + ' · ' + escapeHtml(c.author) + '</span>' +
        '<span>' + escapeHtml(c.relativeDate) + '</span>' +
      '</div>' +
      tagsHtml;
    row.querySelector('.git-item-name').textContent = c.subject;
    frag.appendChild(row);
  });
  el.commitsList.appendChild(frag);
  updateCommitSelectionBar();
}

export {
  buildGitHubBranchUrl,
  buildGitHubCommitUrl,
  buildGitHubFileUrl,
  closeCommitContextMenu,
  copyWithToast,
  getSelectedCommitsChronological,
  isBranchPublished,
  joinRepoPath,
  openFilePathContextMenu,
  openSimpleContextMenu,
  refreshGitBranches,
  renderCommitRows,
  updateCommitRowSelection,
};
