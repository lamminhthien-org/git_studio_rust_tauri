import { escapeHtml, invoke, openUrlInBrowser, parseRustError, showToast } from '../utils.js';
import { gitState } from '../state.js';
import { el } from '../dom.js';
import {
  handleCheckoutCommit,
  handleRevertSelectedCommits,
  handleUndoCommit,
  openAmendCommitModal,
  openCreateBranchFromCommitModal,
  openCreateTagModal,
  openResetToCommitModal,
  openSquashSelectedModal,
} from '../history-actions.js';
import { openCherryPickModal } from '../cherry-pick.js';
import { getConfiguredExternalEditor } from '../settings-modal.js';
import {
  buildGitHubCommitUrl,
  buildGitHubFileUrl,
  copyTextToClipboard,
  copyWithToast,
  extractTagsFromRefs,
  joinRepoPath,
} from './github-urls.js';

function isViewingCurrentBranch() {
  const selected = (el.historyBranchSelect.value || '').trim();
  if (!selected) return true;
  const currentBranch = (gitState.branches && gitState.branches.current) || (gitState.status && gitState.status.branch) || '';
  return selected === currentBranch;
}

function areSelectedCommitsContiguous() {
  if (gitState.selectedCommitShas.length < 2) return false;
  const selectedSet = new Set(gitState.selectedCommitShas);
  const indices = [];
  gitState.commits.forEach((c, idx) => {
    if (selectedSet.has(c.sha)) indices.push(idx);
  });
  if (indices.length < 2) return false;
  const minIdx = indices[0];
  const maxIdx = indices[indices.length - 1];
  return maxIdx - minIdx + 1 === indices.length;
}

function getSelectedCommitsDisplayOrder() {
  const selectedSet = new Set(gitState.selectedCommitShas);
  return gitState.commits.filter((c) => selectedSet.has(c.sha));
}

function openFileInEditor(app, filePath) {
  invoke('open_external', { app, repoPath: filePath }).catch((e) => showToast(parseRustError(e).message));
}

function openFileInGitk(filePath) {
  if (!gitState.repoRoot || !filePath) return;
  invoke('open_in_gitk', { repoPath: gitState.repoRoot, filePath })
    .catch((e) => showToast(parseRustError(e).message));
}

export function closeCommitContextMenu() {
  el.commitContextMenu.classList.remove('open');
  el.commitContextMenu.setAttribute('aria-hidden', 'true');
  el.commitContextMenu.innerHTML = '';
}

export function openSimpleContextMenu(clientX, clientY, headerText, items) {
  const menu = el.commitContextMenu;
  menu.innerHTML = '';
  if (headerText) {
    const header = document.createElement('div');
    header.className = 'git-context-menu-header';
    header.textContent = headerText;
    menu.appendChild(header);
  }
  items.forEach((it) => {
    if (it.sep) {
      const sep = document.createElement('div');
      sep.className = 'git-context-menu-sep';
      menu.appendChild(sep);
      return;
    }
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'git-context-menu-item' + (it.danger ? ' danger' : '');
    btn.disabled = Boolean(it.disabled);
    if (it.title) btn.title = it.title;
    btn.innerHTML = '<span class="git-context-menu-item-left"><span>' + escapeHtml(it.label) + '</span></span>';
    btn.onclick = (ev) => {
      ev.stopPropagation();
      closeCommitContextMenu();
      if (!it.disabled && it.onClick) it.onClick();
    };
    menu.appendChild(btn);
  });
  menu.classList.add('open');
  menu.setAttribute('aria-hidden', 'false');
  const rect = menu.getBoundingClientRect();
  menu.style.left = Math.max(4, Math.min(clientX, window.innerWidth - rect.width - 4)) + 'px';
  menu.style.top = Math.max(4, Math.min(clientY, window.innerHeight - rect.height - 4)) + 'px';
}

export function openFilePathContextMenu(x, y, rawPath) {
  const rel = String(rawPath || '').split(' → ').pop();
  const abs = joinRepoPath(rel);
  const githubUrl = buildGitHubFileUrl(rel);
  openSimpleContextMenu(x, y, rel, [
    {
      label: 'Track File History in gitk',
      disabled: !gitState.repoRoot || !rel,
      title: rel ? 'Open gitk to track commit history for ' + rel : 'No file selected',
      onClick: () => openFileInGitk(rel),
    },
    { sep: true },
    {
      label: 'Reveal in Finder',
      onClick: () => invoke('reveal_in_finder', { path: abs }).catch(() => openFileInEditor('finder', abs)),
    },
    { label: 'Open in External Editor', onClick: () => openFileInEditor(getConfiguredExternalEditor().app, abs) },
    { label: 'Open with Default Program', onClick: () => openFileInEditor('default', abs) },
    { sep: true },
    { label: 'Copy File Path', onClick: () => copyWithToast(abs, 'Copied file path') },
    { label: 'Copy Relative File Path', onClick: () => copyWithToast(rel, 'Copied relative file path') },
    { sep: true },
    {
      label: 'View on GitHub',
      disabled: !githubUrl,
      title: githubUrl ? 'Open ' + githubUrl + ' in browser' : 'No GitHub remote configured for this repository',
      onClick: () => openUrlInBrowser(githubUrl),
    },
  ]);
}

export function openCommitContextMenu(clientX, clientY) {
  const selectedDisplay = getSelectedCommitsDisplayOrder();
  const selectedChrono = [...selectedDisplay].reverse();
  const count = selectedChrono.length;
  if (!count) return;

  const single = count === 1 ? selectedChrono[0] : null;
  const onCurrentBranch = isViewingCurrentBranch();
  const headOid = gitState.status && gitState.status.oid;
  const isHeadCommit = Boolean(single && headOid && single.sha === headOid && onCurrentBranch);
  const singleTags = single ? extractTagsFromRefs(single.refs) : [];
  const contiguous = areSelectedCommitsContiguous();
  const canSquash = count >= 2 && onCurrentBranch && contiguous;
  const githubUrl = single ? buildGitHubCommitUrl(single.sha) : null;

  const menu = el.commitContextMenu;
  menu.innerHTML = '';

  const header = document.createElement('div');
  header.className = 'git-context-menu-header';
  header.textContent = single
    ? single.shortSha + ' — ' + single.subject
    : count + ' commits selected';
  menu.appendChild(header);

  const addItem = ({ icon, label, disabled = false, title = '', danger = false, onClick }) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'git-context-menu-item' + (danger ? ' danger' : '');
    btn.disabled = disabled;
    if (title) btn.title = title;
    btn.innerHTML =
      '<span class="git-context-menu-item-left">' +
        '<span class="git-context-menu-item-icon">' + icon + '</span>' +
        '<span>' + escapeHtml(label) + '</span>' +
      '</span>';
    btn.onclick = (ev) => {
      ev.stopPropagation();
      closeCommitContextMenu();
      if (!disabled && onClick) onClick();
    };
    menu.appendChild(btn);
  };

  const addSep = () => {
    const sep = document.createElement('div');
    sep.className = 'git-context-menu-sep';
    menu.appendChild(sep);
  };

  // Group 1: Commit history mutations
  addItem({
    icon: '🗜️',
    label: count >= 2 ? 'Squash ' + count + ' Commits…' : 'Squash Commits…',
    disabled: !canSquash,
    title: !onCurrentBranch
      ? 'Switch to this branch to squash commits'
      : count < 2
      ? 'Select 2 or more contiguous commits to squash'
      : !contiguous
      ? 'Selected commits must be contiguous to squash'
      : 'Squash selected commits into one commit',
    onClick: () => openSquashSelectedModal(selectedChrono),
  });
  addItem({
    icon: '✏️',
    label: 'Amend Commit…',
    disabled: !isHeadCommit,
    title: isHeadCommit
      ? 'Edit the latest commit message and include staged changes'
      : 'Only the latest commit (HEAD) on the current branch can be amended',
    onClick: () => openAmendCommitModal(single),
  });
  addItem({
    icon: '↶',
    label: 'Undo Commit',
    disabled: !isHeadCommit,
    title: isHeadCommit
      ? 'Undo the latest commit and keep its changes staged'
      : 'Only the latest commit (HEAD) on the current branch can be undone',
    onClick: () => handleUndoCommit(single),
  });
  addItem({
    icon: '↩️',
    label: count > 1 ? 'Revert Changes in ' + count + ' Commits' : 'Revert Changes in Commit',
    disabled: !onCurrentBranch,
    title: onCurrentBranch
      ? 'Create revert commit(s) undoing the selected changes'
      : 'Switch to this branch to revert commits',
    onClick: () => handleRevertSelectedCommits(selectedDisplay),
  });
  addItem({
    icon: '🍒',
    label: count > 1 ? 'Cherry-pick ' + count + ' Commits…' : 'Cherry-pick Commit…',
    onClick: () => openCherryPickModal(selectedChrono),
  });

  addSep();

  // Group 2: Branch / Tag / Checkout / Reset
  addItem({
    icon: '🌿',
    label: 'Create Branch from Commit…',
    disabled: !single,
    title: single ? 'Create a new branch starting at ' + single.shortSha : 'Select a single commit',
    onClick: () => openCreateBranchFromCommitModal(single),
  });
  addItem({
    icon: '🏷️',
    label: 'Create Tag…',
    disabled: !single,
    title: single ? 'Create a Git tag at ' + single.shortSha : 'Select a single commit',
    onClick: () => openCreateTagModal(single),
  });
  addItem({
    icon: '📌',
    label: 'Checkout Commit',
    disabled: !single,
    title: single ? 'Checkout ' + single.shortSha + ' in detached HEAD state' : 'Select a single commit',
    onClick: () => handleCheckoutCommit(single),
  });
  addItem({
    icon: '⏪',
    label: 'Reset to Commit…',
    disabled: !single || !onCurrentBranch,
    title: !single
      ? 'Select a single commit'
      : !onCurrentBranch
      ? 'Switch to this branch to reset'
      : 'Reset current branch HEAD to ' + single.shortSha,
    danger: true,
    onClick: () => openResetToCommitModal(single),
  });

  addSep();

  // Group 3: Copy & View on GitHub
  addItem({
    icon: '📋',
    label: count > 1 ? 'Copy ' + count + ' SHAs' : 'Copy SHA',
    onClick: async () => {
      const text = selectedDisplay.map((c) => c.sha).join('\n');
      await copyTextToClipboard(text);
      showToast(count > 1 ? 'Copied ' + count + ' SHAs' : 'Copied SHA: ' + single.shortSha);
    },
  });
  addItem({
    icon: '🏷️',
    label:
      singleTags.length === 1
        ? 'Copy Tag (' + singleTags[0] + ')'
        : singleTags.length > 1
        ? 'Copy Tags (' + singleTags.length + ')'
        : 'Copy Tag',
    disabled: !single || singleTags.length === 0,
    title: !single
      ? 'Select a single commit'
      : singleTags.length === 0
      ? 'This commit has no tags'
      : 'Copy tag name(s): ' + singleTags.join(', '),
    onClick: async () => {
      const text = singleTags.join('\n');
      await copyTextToClipboard(text);
      showToast(singleTags.length === 1 ? 'Copied tag: ' + singleTags[0] : 'Copied ' + singleTags.length + ' tags');
    },
  });
  addItem({
    icon: '🌐',
    label: 'View on GitHub',
    disabled: !single || !githubUrl,
    title: !single
      ? 'Select a single commit'
      : githubUrl
      ? 'Open ' + githubUrl + ' in browser'
      : 'No GitHub remote configured for this repository',
    onClick: () => openUrlInBrowser(githubUrl),
  });

  menu.classList.add('open');
  menu.setAttribute('aria-hidden', 'false');

  const rect = menu.getBoundingClientRect();
  const pad = 8;
  const left = Math.min(clientX, window.innerWidth - rect.width - pad);
  const top = Math.min(clientY, window.innerHeight - rect.height - pad);
  menu.style.left = Math.max(pad, left) + 'px';
  menu.style.top = Math.max(pad, top) + 'px';
}
