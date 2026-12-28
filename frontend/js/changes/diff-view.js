import { confirmDialog, escapeHtml, invoke, parseRustError, showToast } from '../utils.js';
import { gitState } from '../state.js';
import { el } from '../dom.js';
import { renderUnifiedDiff, getMediaCategory, renderMediaPreview } from '../diff.js';
import { refreshGitStatus } from '../stashes-sync.js';
import { changesCallbacks, changesState } from './state.js';

export const MAX_MULTI_DIFF_FILES = 30;

export function updateChangedFileRowSelection() {
  if (!el.changesList) return;
  const selectedSet = new Set(Array.isArray(gitState.selectedFilePaths) ? gitState.selectedFilePaths : []);
  const activePath = gitState.selectedFile ? gitState.selectedFile.path : null;
  const rows = el.changesList.querySelectorAll('.git-item[data-path]');
  for (let i = 0; i < rows.length; i++) {
    const p = rows[i].dataset.path;
    rows[i].classList.toggle('selected', selectedSet.has(p));
    rows[i].classList.toggle('active', activePath === p);
  }
}

export function updateActiveChangeRow(filePath) {
  if (!el.changesList) return;
  if (!Array.isArray(gitState.selectedFilePaths) || gitState.selectedFilePaths.length === 0) {
    gitState.selectedFilePaths = filePath ? [filePath] : [];
  }
  updateChangedFileRowSelection();
}

export async function selectMultipleChangedFiles(selectedPaths, primaryPath) {
  const reqId = ++changesState.diffReqId;
  const repoRoot = gitState.repoRoot;
  const rows = el.changesList ? Array.from(el.changesList.querySelectorAll('.git-item[data-path]')) : [];
  const rowByPath = new Map();
  for (let i = 0; i < rows.length; i++) {
    rowByPath.set(rows[i].dataset.path, rows[i]);
  }

  const items = selectedPaths.map((p) => {
    const r = rowByPath.get(p);
    return {
      path: p,
      staged: r ? r.dataset.staged === '1' : false,
      untracked: r ? r.dataset.untracked === '1' : false,
    };
  });

  const activeItem = items.find((it) => it.path === primaryPath) || items[0] || null;
  gitState.selectedFile = activeItem
    ? { path: activeItem.path, staged: activeItem.staged, untracked: activeItem.untracked }
    : null;
  updateChangedFileRowSelection();

  const count = items.length;
  if (el.changesDiffHead) {
    el.changesDiffHead.textContent = count + ' files selected';
  }
  if (!el.changesDiffBody) return;

  const summary = document.createElement('div');
  summary.className = 'git-multi-summary changes-multi-summary';

  const renderSummaryHeader = () => {
    const anyExcluded = selectedPaths.some((p) => gitState.excludedPaths.has(p));
    const anyIncluded = selectedPaths.some((p) => !gitState.excludedPaths.has(p));
    let head = summary.querySelector('.git-multi-summary-head');
    if (!head) {
      head = document.createElement('div');
      head.className = 'git-multi-summary-head';
      summary.insertBefore(head, summary.firstChild);
    }
    head.innerHTML =
      '<span>' + count + ' files selected</span>' +
      '<div class="changes-multi-summary-actions">' +
        (anyExcluded ? '<button type="button" class="git-btn git-btn-sm changes-multi-include-btn">Include All</button>' : '') +
        (anyIncluded ? '<button type="button" class="git-btn git-btn-sm changes-multi-exclude-btn">Exclude All</button>' : '') +
        '<button type="button" class="git-btn git-btn-danger git-btn-sm changes-multi-discard-btn">Discard ' + count + ' Files…</button>' +
      '</div>';

    const incBtn = head.querySelector('.changes-multi-include-btn');
    if (incBtn) {
      incBtn.onclick = () => {
        changesCallbacks.applyFileInclusionChange(selectedPaths, true);
        renderSummaryHeader();
      };
    }
    const excBtn = head.querySelector('.changes-multi-exclude-btn');
    if (excBtn) {
      excBtn.onclick = () => {
        changesCallbacks.applyFileInclusionChange(selectedPaths, false);
        renderSummaryHeader();
      };
    }
    const discBtn = head.querySelector('.changes-multi-discard-btn');
    if (discBtn) {
      discBtn.onclick = () => discardMultipleFiles(items);
    }
  };

  renderSummaryHeader();

  const summaryList = document.createElement('div');
  summaryList.className = 'git-multi-summary-list';
  items.forEach((item, index) => {
    const rowEl = document.createElement('div');
    rowEl.className = 'git-multi-summary-row changes-multi-summary-row';
    const stateLabel = item.staged ? 'staged' : item.untracked ? 'untracked' : 'unstaged';
    rowEl.innerHTML =
      '<span class="git-multi-summary-sha">' + escapeHtml(stateLabel) + '</span>' +
      '<span class="changes-multi-summary-path">' + escapeHtml(item.path) + '</span>';
    rowEl.onclick = () => {
      const targetSection = el.changesDiffBody && el.changesDiffBody.querySelector('[data-multi-diff-idx="' + index + '"]');
      if (targetSection && typeof targetSection.scrollIntoView === 'function') {
        targetSection.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    };
    summaryList.appendChild(rowEl);
  });
  summary.appendChild(summaryList);

  const diffsWrap = document.createElement('div');
  diffsWrap.className = 'changes-multi-diffs';
  diffsWrap.innerHTML = '<div class="git-empty">Loading diffs for ' + count + ' files...</div>';

  el.changesDiffBody.innerHTML = '';
  el.changesDiffBody.appendChild(summary);
  el.changesDiffBody.appendChild(diffsWrap);

  const diffItems = items.slice(0, MAX_MULTI_DIFF_FILES);
  const results = await Promise.all(
    diffItems.map(async (item) => {
      try {
        const mediaCat = getMediaCategory(item.path);
        if (mediaCat) {
          try {
            const preview = await invoke('git_read_media_preview', {
              repoPath: repoRoot,
              filePath: item.path,
              rev: item.staged ? ':0' : null,
            });
            return { item, preview, diff: null, error: null };
          } catch (_) {
            // Fall back to unified diff
          }
        }
        const diff = await invoke('git_diff', {
          repoPath: repoRoot,
          filePath: item.path,
          staged: item.staged,
          untracked: item.untracked,
        });
        return { item, preview: null, diff, error: null };
      } catch (err) {
        return { item, preview: null, diff: null, error: parseRustError(err).message };
      }
    })
  );

  if (reqId !== changesState.diffReqId || gitState.repoRoot !== repoRoot) return;

  diffsWrap.innerHTML = '';
  if (items.length > MAX_MULTI_DIFF_FILES) {
    const notice = document.createElement('div');
    notice.className = 'git-empty';
    notice.textContent = 'Showing diffs for first ' + MAX_MULTI_DIFF_FILES + ' of ' + items.length + ' selected files.';
    diffsWrap.appendChild(notice);
  }

  results.forEach((res, index) => {
    const section = document.createElement('div');
    section.className = 'changes-multi-file-section';
    section.dataset.multiDiffIdx = String(index);

    const fileHead = document.createElement('div');
    fileHead.className = 'changes-multi-file-head';
    const stateLabel = res.item.staged ? ' (staged)' : res.item.untracked ? ' (untracked)' : ' (unstaged)';
    fileHead.textContent = res.item.path + stateLabel;

    const fileBody = document.createElement('div');
    fileBody.className = 'changes-multi-file-body';

    if (res.error) {
      fileBody.innerHTML = '<div class="git-empty error">' + escapeHtml(res.error) + '</div>';
    } else if (res.preview) {
      renderMediaPreview(fileBody, res.preview, res.item.path);
    } else {
      renderUnifiedDiff(fileBody, res.diff, res.item.path, {
        repoPath: repoRoot,
        filePath: res.item.path,
        rev: res.item.staged ? ':0' : null,
      });
    }

    section.appendChild(fileHead);
    section.appendChild(fileBody);
    diffsWrap.appendChild(section);
  });
}

export async function selectChangedFile(filePath, staged, untracked) {
  const reqId = ++changesState.diffReqId;
  const repoRoot = gitState.repoRoot;
  gitState.selectedFile = { path: filePath, staged, untracked };
  updateActiveChangeRow(filePath);
  el.changesDiffHead.textContent = filePath + (staged ? ' (staged)' : untracked ? ' (untracked)' : ' (unstaged)');
  el.changesDiffBody.innerHTML = '<div class="git-empty">Loading diff...</div>';
  try {
    const mediaCat = getMediaCategory(filePath);
    if (mediaCat) {
      try {
        const preview = await invoke('git_read_media_preview', {
          repoPath: repoRoot,
          filePath,
          rev: staged ? ':0' : null,
        });
        if (reqId !== changesState.diffReqId || gitState.repoRoot !== repoRoot) return;
        renderMediaPreview(el.changesDiffBody, preview, filePath);
        return;
      } catch (_) {
        // Fall back to unified diff (e.g. deleted file or >25MB)
      }
    }
    const diff = await invoke('git_diff', {
      repoPath: repoRoot,
      filePath,
      staged,
      untracked,
    });
    if (reqId !== changesState.diffReqId || gitState.repoRoot !== repoRoot) return;
    renderUnifiedDiff(el.changesDiffBody, diff, filePath, {
      repoPath: repoRoot,
      filePath,
      rev: staged ? ':0' : null,
    });
  } catch (err) {
    if (reqId !== changesState.diffReqId || gitState.repoRoot !== repoRoot) return;
    el.changesDiffBody.innerHTML = '<div class="git-empty error">' + escapeHtml(parseRustError(err).message) + '</div>';
  }
}

export function clearSelectedFileDiff() {
  changesState.diffReqId += 1;
  gitState.selectedFile = null;
  if (el.changesDiffHead) {
    el.changesDiffHead.textContent = 'Select a file to view code changes';
  }
  if (el.changesDiffBody) {
    el.changesDiffBody.innerHTML = '<div class="git-empty">Select a changed file on the left.</div>';
  }
}

export async function discardFile(filePath, untracked) {
  if (!(await confirmDialog('Discard changes to ' + filePath + '?', { title: 'Discard Changes' }))) return;
  try {
    await invoke('git_discard', { repoPath: gitState.repoRoot, filePath, untracked });
    if (gitState.selectedFile && gitState.selectedFile.path === filePath) {
      clearSelectedFileDiff();
    }
    await refreshGitStatus();
    showToast('Discarded changes in ' + filePath);
  } catch (err) {
    showToast('Error: ' + parseRustError(err).message);
  }
}

export async function discardMultipleFiles(fileItems) {
  if (!fileItems || !fileItems.length) return;
  if (!(await confirmDialog('Discard changes to ' + fileItems.length + ' files?', { title: 'Discard Changes' }))) return;
  try {
    for (let i = 0; i < fileItems.length; i++) {
      const item = fileItems[i];
      await invoke('git_discard', {
        repoPath: gitState.repoRoot,
        filePath: item.path,
        untracked: !!item.untracked,
      });
    }
    const discardedSet = new Set(fileItems.map((item) => item.path));
    if (gitState.selectedFile && discardedSet.has(gitState.selectedFile.path)) {
      clearSelectedFileDiff();
    }
    gitState.selectedFilePaths = (gitState.selectedFilePaths || []).filter((p) => !discardedSet.has(p));
    await refreshGitStatus();
    showToast('Discarded changes in ' + fileItems.length + ' files');
  } catch (err) {
    showToast('Error: ' + parseRustError(err).message);
  }
}
