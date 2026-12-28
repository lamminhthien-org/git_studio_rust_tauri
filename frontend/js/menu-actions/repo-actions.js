import { isBranchPublished } from '../branches-commits.js';
import { applyAppState, syncActiveRepoView } from '../rail.js';
import { getConfiguredExternalEditor, loadSettings } from '../settings-modal.js';
import { getActiveRepo, gitState } from '../state.js';
import { confirmDialog, invoke, openUrlInBrowser, parseRustError, showToast } from '../utils.js';

export function clickIfPresent(selector) {
  const node = document.querySelector(selector);
  if (node) {
    node.click();
    return true;
  }
  return false;
}

export function focusIfPresent(selector) {
  const node = document.querySelector(selector);
  if (node) {
    node.focus();
    return true;
  }
  return false;
}

export function getGithubRepoBaseUrl() {
  const repo = getActiveRepo();
  const raw = repo?.remoteUrl || '';
  if (!raw) return null;
  const match = raw.match(/github\.com[:/]([^/]+)\/([^/.]+?)(?:\.git)?$/i);
  if (!match) return null;
  return `https://github.com/${match[1]}/${match[2]}`;
}

export function handleDiscardAllChanges() {
  const repo = getActiveRepo();
  if (!repo || !gitState.repoRoot) {
    showToast('Select a repository first', true);
    return;
  }
  const staged = (gitState.status && gitState.status.staged) || [];
  const unstaged = (gitState.status && gitState.status.unstaged) || [];
  const byPath = new Map();
  staged.forEach((f) => byPath.set(f.path, Boolean(f.untracked)));
  unstaged.forEach((f) => {
    if (!byPath.has(f.path)) byPath.set(f.path, Boolean(f.untracked));
  });
  if (!byPath.size) {
    showToast('No local changes to discard');
    return;
  }
  const settings = loadSettings();
  (async () => {
    if (
      settings.promptDiscardChanges !== false &&
      !(await confirmDialog(`Discard all changes in ${byPath.size} changed file(s)? This cannot be undone.`, {
        title: 'Discard All Changes',
      }))
    ) {
      return;
    }
    try {
      for (const [filePath, untracked] of byPath.entries()) {
        await invoke('git_discard', { repoPath: gitState.repoRoot, filePath, untracked });
      }
      clickIfPresent('#gitRefreshBtn');
      showToast(`Discarded changes in ${byPath.size} file(s)`);
    } catch (e) {
      showToast('Discard failed: ' + parseRustError(e).message);
    }
  })();
}

export function handleRemoveRepository() {
  const repo = getActiveRepo();
  if (!repo) {
    showToast('Select a repository first', true);
    return;
  }
  const settings = loadSettings();
  (async () => {
    if (
      settings.promptRemoveRepo !== false &&
      !(await confirmDialog(`Remove "${repo.name}" from Git Studio? (Files on disk are kept.)`, {
        title: 'Remove Repository',
      }))
    ) {
      return;
    }
    try {
      const updated = await invoke('remove_repository', { repoId: repo.id });
      applyAppState(updated);
      await syncActiveRepoView();
      showToast(`Removed ${repo.name} from list`);
    } catch (e) {
      showToast('Remove repo failed: ' + parseRustError(e).message);
    }
  })();
}

export function handleOpenExternalEditor() {
  const repo = getActiveRepo();
  if (repo) {
    const editorInfo = getConfiguredExternalEditor();
    invoke('open_external', { app: editorInfo.app, repoPath: repo.path }).catch((e) => showToast(parseRustError(e).message));
  } else {
    showToast('Select a repository first', true);
  }
}

export function handleGithubBranchUrlAction(kind) {
  const baseUrl = getGithubRepoBaseUrl();
  if (!baseUrl) {
    showToast('No GitHub remote configured for this repository', true);
    return;
  }
  const branch = gitState.currentBranch;
  if (kind === 'create-pr') {
    const url = branch
      ? `${baseUrl}/compare/${encodeURIComponent(branch)}?expand=1`
      : `${baseUrl}/compare`;
    openUrlInBrowser(url);
  } else if (kind === 'create-issue') {
    openUrlInBrowser(`${baseUrl}/issues/new`);
  } else if (kind === 'compare') {
    openUrlInBrowser(branch ? `${baseUrl}/compare/${encodeURIComponent(branch)}` : `${baseUrl}/compare`);
  } else if (kind === 'view-branch') {
    if (branch && !isBranchPublished(branch)) {
      showToast('Branch has not been published yet', true);
      return;
    }
    openUrlInBrowser(branch ? `${baseUrl}/tree/${encodeURIComponent(branch)}` : baseUrl);
  }
}

export function handleUpdateFromMain() {
  if (!gitState.repoRoot) {
    showToast('Select a repository first', true);
    return;
  }
  const remotes = (gitState.branches?.remote || []).map((b) => b.name);
  const locals = (gitState.branches?.local || []).map((b) => b.name);
  const source = ['origin/main', 'origin/master'].find((n) => remotes.includes(n))
    || ['main', 'master'].find((n) => locals.includes(n));
  if (!source) {
    showToast('No main or master branch found', true);
    return;
  }
  import('../stashes-sync.js').then((m) => m.runMergeAction('start', source));
}
