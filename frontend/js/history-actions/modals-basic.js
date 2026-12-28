import { escapeHtml, invoke, showToast } from '../utils.js';
import { gitState } from '../state.js';
import { el } from '../dom.js';
import { refreshAllGit } from '../stashes-sync.js';

export function closeHistoryActionModal() {
  gitState.historyActionModal.open = false;
  gitState.historyActionModal.type = null;
  gitState.historyActionModal.commits = [];
  gitState.historyActionModal.onConfirm = null;
  el.histActionModal.classList.remove('open');
  el.histActionConfirmBtn.disabled = false;
  el.histActionConfirmBtn.className = 'ghd-btn ghd-btn-primary';
}

export function openHistoryActionModal({ type, title, commits, fieldsHtml, confirmLabel, onMount, onConfirm }) {
  gitState.historyActionModal = { open: true, type, commits, onConfirm };
  el.histActionTitle.textContent = title;
  el.histActionCommitPreview.innerHTML = commits
    .map(
      (c) =>
        '<div class="ghd-commit-preview-row">' +
          '<span class="ghd-commit-preview-sha">' + escapeHtml(c.shortSha) + '</span>' +
          '<span class="ghd-commit-preview-subj" title="' + escapeHtml(c.subject) + '">' + escapeHtml(c.subject) + '</span>' +
        '</div>'
    )
    .join('');
  el.histActionFields.innerHTML = fieldsHtml;
  el.histActionConfirmBtn.textContent = confirmLabel;
  el.histActionConfirmBtn.disabled = false;
  el.histActionConfirmBtn.className = 'ghd-btn ghd-btn-primary';
  el.histActionModal.classList.add('open');
  onMount();
}

export function openCreateBranchFromCommitModal(commit) {
  if (!commit) return;
  openHistoryActionModal({
    type: 'create-branch',
    title: '🌿 Create Branch from Commit',
    commits: [commit],
    confirmLabel: 'Create Branch',
    fieldsHtml:
      '<div class="form-row">' +
        '<label for="histBranchNameInput">New Branch Name</label>' +
        '<input id="histBranchNameInput" class="git-input" placeholder="feature/my-branch" autocomplete="off" />' +
      '</div>' +
      '<label class="git-checkbox-row">' +
        '<input id="histBranchCheckoutCheck" type="checkbox" checked />' +
        '<span>Checkout branch immediately</span>' +
      '</label>',
    onMount: () => {
      const inp = document.getElementById('histBranchNameInput');
      setTimeout(() => inp.focus(), 20);
    },
    onConfirm: async () => {
      const name = (document.getElementById('histBranchNameInput').value || '').trim();
      const checkout = document.getElementById('histBranchCheckoutCheck').checked;
      if (!name) {
        showToast('Please enter a branch name');
        return;
      }
      await invoke('git_create_branch', {
        repoPath: gitState.repoRoot,
        name,
        startPoint: commit.sha,
        checkout,
      });
      closeHistoryActionModal();
      await refreshAllGit();
      showToast((checkout ? 'Created & checked out ' : 'Created branch ') + name);
    },
  });
}

export function openCreateTagModal(commit) {
  if (!commit) return;
  openHistoryActionModal({
    type: 'create-tag',
    title: '🏷️ Create Tag',
    commits: [commit],
    confirmLabel: 'Create Tag',
    fieldsHtml:
      '<div class="form-row">' +
        '<label for="histTagNameInput">Tag Name</label>' +
        '<input id="histTagNameInput" class="git-input" placeholder="v1.0.0" autocomplete="off" />' +
      '</div>' +
      '<div class="form-row">' +
        '<label for="histTagMessageInput">Annotation Message (optional — leave empty for lightweight tag)</label>' +
        '<textarea id="histTagMessageInput" class="git-textarea" rows="2" placeholder="Release notes or tag description"></textarea>' +
      '</div>',
    onMount: () => {
      const inp = document.getElementById('histTagNameInput');
      setTimeout(() => inp.focus(), 20);
    },
    onConfirm: async () => {
      const name = (document.getElementById('histTagNameInput').value || '').trim();
      const message = (document.getElementById('histTagMessageInput').value || '').trim();
      if (!name) {
        showToast('Please enter a tag name');
        return;
      }
      await invoke('git_create_tag', {
        repoPath: gitState.repoRoot,
        sha: commit.sha,
        name,
        message,
      });
      closeHistoryActionModal();
      await refreshAllGit();
      showToast('Created tag ' + name + ' at ' + commit.shortSha);
    },
  });
}

export async function openAmendCommitModal(commit) {
  if (!commit) return;
  let subject = commit.subject || '';
  let body = '';
  try {
    const info = await invoke('git_commit_message', { repoPath: gitState.repoRoot, sha: commit.sha });
    if (info) {
      subject = info.subject || subject;
      body = info.body || '';
    }
  } catch {}

  const stagedCount = (gitState.status && gitState.status.staged ? gitState.status.staged.length : 0);
  const stagedNotice = stagedCount > 0
    ? '<div class="ghd-callout"><span>ℹ️</span><span><strong>' + stagedCount + ' staged file' + (stagedCount === 1 ? '' : 's') + '</strong> will also be included in the amended commit.</span></div>'
    : '';

  openHistoryActionModal({
    type: 'amend',
    title: '✏️ Amend Commit',
    commits: [commit],
    confirmLabel: 'Amend Commit',
    fieldsHtml:
      stagedNotice +
      '<div class="form-row">' +
        '<label for="histAmendSummaryInput">Commit Summary</label>' +
        '<input id="histAmendSummaryInput" class="git-input" autocomplete="off" />' +
      '</div>' +
      '<div class="form-row">' +
        '<label for="histAmendDescInput">Description (optional)</label>' +
        '<textarea id="histAmendDescInput" class="git-textarea" rows="3"></textarea>' +
      '</div>' +
      '<label class="git-checkbox-row">' +
        '<input id="histAmendSkipHusky" type="checkbox"' + (el.skipHuskyCheck.checked ? ' checked' : '') + ' />' +
        '<span>Skip Husky / Hooks (<code>--no-verify</code>, <code>HUSKY=0</code>)</span>' +
      '</label>',
    onMount: () => {
      const sumEl = document.getElementById('histAmendSummaryInput');
      const descEl = document.getElementById('histAmendDescInput');
      sumEl.value = subject;
      setTimeout(() => { sumEl.focus(); sumEl.select(); }, 20);
      descEl.value = body;
    },
    onConfirm: async () => {
      const message = (document.getElementById('histAmendSummaryInput').value || '').trim();
      const description = (document.getElementById('histAmendDescInput').value || '').trim();
      const skipHusky = document.getElementById('histAmendSkipHusky').checked;
      if (!message) {
        showToast('Commit summary is required');
        return;
      }
      await invoke('git_amend_commit', {
        repoPath: gitState.repoRoot,
        message,
        description,
        skipHusky,
      });
      closeHistoryActionModal();
      await refreshAllGit();
      showToast('Amended commit ' + commit.shortSha);
    },
  });
}
