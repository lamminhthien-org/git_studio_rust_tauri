import { confirmDialog, escapeHtml, invoke, parseRustError, showToast } from '../utils.js';
import { gitState } from '../state.js';
import { el } from '../dom.js';
import { renderHistoryCommitDiff } from '../diff.js';
import { getSelectedCommitsChronological, renderCommitRows, updateCommitRowSelection } from '../branches-commits.js';
import { openCherryPickModal } from '../cherry-pick.js';
import { closeConflictModal, openConflictModal, refreshConflictModal } from '../conflicts.js';
import { refreshAllGit, refreshGitStatus } from '../stashes-sync.js';

export async function handleUndoCommit(commit) {
  if (!commit) return;
  try {
    const undone = await invoke('git_undo_commit', { repoPath: gitState.repoRoot });
    if (undone && undone.subject && !el.commitSummary.value.trim()) {
      el.commitSummary.value = undone.subject;
    }
    if (undone && undone.body && !el.commitDesc.value.trim()) {
      el.commitDesc.value = undone.body;
    }
    gitState.selectedCommitShas = [];
    gitState.commitSelectionAnchor = -1;
    await refreshAllGit();
    showToast('Undid commit ' + commit.shortSha + ' — changes are staged');
  } catch (err) {
    showToast('Undo commit failed: ' + parseRustError(err).message);
  }
}

export async function handleCheckoutCommit(commit) {
  if (!commit) return;
  if (
    !(await confirmDialog(
      'Checkout commit ' + commit.shortSha + ' (' + commit.subject + ')?\n\nThis will put the repository in a detached HEAD state.',
      { title: 'Checkout Commit' }
    ))
  ) {
    return;
  }
  try {
    await invoke('git_checkout_commit', { repoPath: gitState.repoRoot, sha: commit.sha });
    await refreshAllGit();
    showToast('Checked out commit ' + commit.shortSha + ' (detached HEAD)');
  } catch (err) {
    showToast('Checkout failed: ' + parseRustError(err).message);
  }
}

export async function handleRevertSelectedCommits(commitsDisplayOrder) {
  if (!commitsDisplayOrder || !commitsDisplayOrder.length) return;
  const label = commitsDisplayOrder.length === 1
    ? commitsDisplayOrder[0].shortSha + ' (' + commitsDisplayOrder[0].subject + ')'
    : commitsDisplayOrder.length + ' selected commits';
  if (!(await confirmDialog('Revert changes in ' + label + '?', { title: 'Revert Commit' }))) return;
  await runRevertAction({
    shas: commitsDisplayOrder.map((c) => c.sha),
    action: 'revert',
  });
}

export async function runRevertAction({ shas = [], action = 'revert' }) {
  try {
    await invoke('git_revert', {
      repoPath: gitState.repoRoot,
      shas,
      action,
    });
    if (gitState.conflictModal.open) closeConflictModal();
    gitState.selectedCommitShas = [];
    gitState.commitSelectionAnchor = -1;
    await refreshAllGit();
    if (action === 'abort') showToast('Revert aborted');
    else if (action === 'skip') showToast('Skipped revert commit');
    else showToast(shas.length > 1 ? 'Reverted ' + shas.length + ' commits' : 'Reverted commit');
  } catch (err) {
    const parsed = parseRustError(err);
    await refreshGitStatus();
    if (parsed.hasConflicts) {
      showToast('Revert hit conflicts — resolve them in the popup');
      if (gitState.conflictModal.open) await refreshConflictModal('revert');
      else await openConflictModal('revert');
    } else {
      showToast('Revert issue: ' + parsed.message);
    }
  }
}

export function handleCommitRowClick(commit, idx, e) {
  if (e && e.shiftKey && gitState.commitSelectionAnchor >= 0) {
    if (window.getSelection) {
      const sel = window.getSelection();
      if (sel && sel.removeAllRanges) sel.removeAllRanges();
    }
    const start = Math.min(gitState.commitSelectionAnchor, idx);
    const end = Math.max(gitState.commitSelectionAnchor, idx);
    gitState.selectedCommitShas = gitState.commits.slice(start, end + 1).map((item) => item.sha);
    gitState.selectedCommitSha = commit.sha;
  } else if (e && (e.metaKey || e.ctrlKey)) {
    const exists = gitState.selectedCommitShas.includes(commit.sha);
    gitState.selectedCommitShas = exists
      ? gitState.selectedCommitShas.filter((s) => s !== commit.sha)
      : [...gitState.selectedCommitShas, commit.sha];
    gitState.commitSelectionAnchor = idx;
    gitState.selectedCommitSha = commit.sha;
  } else {
    gitState.selectedCommitShas = [commit.sha];
    gitState.commitSelectionAnchor = idx;
    gitState.selectedCommitSha = commit.sha;
  }
  updateCommitRowSelection();
  selectCommit(commit);
}

let renderedHistorySelectionKey = null;

function getHistorySelectionKey(repoRoot, commit, selectedCommits) {
  if (!commit) return null;
  const suffix =
    selectedCommits && selectedCommits.length > 1
      ? selectedCommits.map((sc) => sc.sha).join(',')
      : commit.sha;
  return (repoRoot || '') + '::' + suffix;
}

function makeHistoryMediaLoader(repoPath, headRev, baseRev) {
  return (file) => {
    const rev = file.status === 'D' ? baseRev : headRev;
    if (!rev) return Promise.resolve(null);
    return invoke('git_read_media_preview', {
      repoPath,
      filePath: file.path,
      rev,
    });
  };
}

export async function refreshGitCommits() {
  const branch = el.historyBranchSelect.value || '';
  const currentBranch = (gitState.branches && gitState.branches.current) || (gitState.status && gitState.status.branch) || '';
  const commits = await invoke('git_commits', {
    repoPath: gitState.repoRoot,
    branch,
    limit: 50,
  });
  gitState.commits = commits || [];
  const validSet = new Set(gitState.commits.map((c) => c.sha));
  gitState.selectedCommitShas = gitState.selectedCommitShas.filter((sha) => validSet.has(sha));
  if (!validSet.has(gitState.selectedCommitSha)) {
    gitState.selectedCommitSha = null;
    gitState.commitSelectionAnchor = -1;
  }
  renderCommitRows();

  const selectedCommit = gitState.selectedCommitSha
    ? gitState.commits.find((c) => c.sha === gitState.selectedCommitSha) || null
    : null;
  if (selectedCommit) {
    const selectedCommits = getSelectedCommitsChronological();
    const selectionKey = getHistorySelectionKey(gitState.repoRoot, selectedCommit, selectedCommits);
    if (renderedHistorySelectionKey === selectionKey && el.historyDiffBody.childNodes.length > 0) {
      return;
    }
    await selectCommit(selectedCommit);
    return;
  }

  renderedHistorySelectionKey = null;

  if (branch && currentBranch && branch !== currentBranch) {
    el.historyDiffHead.textContent = 'Comparing ' + currentBranch + '... ' + branch;
    el.historyDiffBody.innerHTML = '<div class="git-empty">Loading branch comparison...</div>';
    try {
      const diff = await invoke('git_branch_diff', {
        repoPath: gitState.repoRoot,
        base: currentBranch,
        head: branch,
      });
      el.historyDiffHead.textContent = 'Comparing ' + currentBranch + '... ' + branch;
      el.historyDiffBody.innerHTML = '';
      renderHistoryCommitDiff(el.historyDiffHead, el.historyDiffBody, el.historyDiffHead.textContent, diff, {
        loadMediaPreview: makeHistoryMediaLoader(gitState.repoRoot, branch, currentBranch),
        headRev: branch,
        baseRev: currentBranch,
      });
    } catch (err) {
      el.historyDiffBody.innerHTML = '<div class="git-empty error">' + escapeHtml(parseRustError(err).message) + '</div>';
    }
  } else {
    el.historyDiffHead.textContent = 'Select a commit to view diff (Shift+Click to select multiple)';
    el.historyDiffBody.innerHTML = '<div class="git-empty">Click any commit on the left to inspect its changes, Shift+Click to select multiple commits, or click Cherry-pick to cherry-pick.</div>';
  }
}

export async function selectCommit(commit) {
  const reqId = (selectCommit._reqId = (selectCommit._reqId || 0) + 1);
  const repoRoot = gitState.repoRoot;
  gitState.selectedCommitSha = commit.sha;
  const selectedCommits = getSelectedCommitsChronological();
  const isMulti = selectedCommits.length > 1;
  const headTitle = isMulti
    ? selectedCommits.length + ' commits selected (' + selectedCommits[0].shortSha + ' → ' + selectedCommits[selectedCommits.length - 1].shortSha + ')'
    : commit.shortSha + ' — ' + commit.subject;
  el.historyDiffHead.textContent = headTitle;
  el.historyDiffBody.innerHTML = '<div class="git-empty">' + (isMulti ? 'Loading combined diff...' : 'Loading commit diff...') + '</div>';
  try {
    const diff = isMulti
      ? await invoke('git_multi_commit_diff', {
          repoPath: repoRoot,
          shas: selectedCommits.map((sc) => sc.sha),
        })
      : await invoke('git_commit_diff', { repoPath: repoRoot, sha: commit.sha });
    if (reqId !== selectCommit._reqId || gitState.repoRoot !== repoRoot || gitState.selectedCommitSha !== commit.sha) return;
    const headRev = isMulti ? selectedCommits[selectedCommits.length - 1].sha : commit.sha;
    const baseRev = (isMulti ? selectedCommits[0].sha : commit.sha) + '^';
    renderHistoryCommitDiff(el.historyDiffHead, el.historyDiffBody, headTitle, diff, {
      loadMediaPreview: makeHistoryMediaLoader(repoRoot, headRev, baseRev),
      headRev,
      baseRev,
    });
    renderedHistorySelectionKey = getHistorySelectionKey(repoRoot, commit, selectedCommits);
    if (selectedCommits.length > 1) {
      const summary = document.createElement('div');
      summary.className = 'git-multi-summary';
      summary.innerHTML =
        '<div class="git-multi-summary-head">' +
          '<span>' + selectedCommits.length + ' commits selected (oldest → newest)</span>' +
          '<button id="gitMultiDiffCpBtn" class="git-btn git-btn-primary git-btn-sm">🍒 Cherry-pick ' + selectedCommits.length + ' commits…</button>' +
        '</div>' +
        '<div class="git-multi-summary-list">' +
          selectedCommits
            .map(
              (sc) =>
                '<div class="git-multi-summary-row">' +
                  '<span class="git-multi-summary-sha">' + escapeHtml(sc.shortSha) + '</span>' +
                  '<span>' + escapeHtml(sc.subject) + '</span>' +
                '</div>'
            )
            .join('') +
        '</div>';
      el.historyDiffBody.insertBefore(summary, el.historyDiffBody.firstChild);
      document.getElementById('gitMultiDiffCpBtn').onclick = () => openCherryPickModal(selectedCommits);
    }
  } catch (err) {
    if (reqId !== selectCommit._reqId || gitState.repoRoot !== repoRoot || gitState.selectedCommitSha !== commit.sha) return;
    renderedHistorySelectionKey = null;
    el.historyDiffBody.innerHTML = '<div class="git-empty error">' + escapeHtml(parseRustError(err).message) + '</div>';
  }
}
