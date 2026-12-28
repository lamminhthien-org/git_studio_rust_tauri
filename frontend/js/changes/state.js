import { gitState } from '../state.js';
import { el } from '../dom.js';

export const changesRuntime = {
  counts: { total: 0, included: 0, excluded: 0 },
  diffReqId: 0,
};

export function classifyFileStatus(item) {
  if (item.untracked || item.status === 'A' || item.status === '??') return 'added';
  if (item.status && item.status[0] === 'D') return 'deleted';
  return 'modified';
}

export function getUnifiedChangedFiles(status) {
  const staged = (status && status.staged) || [];
  const unstaged = (status && status.unstaged) || [];
  const byPath = new Map();
  staged.forEach((item) => {
    byPath.set(item.path, {
      ...item,
      staged: true,
      kind: classifyFileStatus(item),
      pathLower: item.path.toLowerCase(),
    });
  });
  unstaged.forEach((item) => {
    if (!byPath.has(item.path)) {
      byPath.set(item.path, {
        ...item,
        staged: false,
        kind: classifyFileStatus(item),
        pathLower: item.path.toLowerCase(),
      });
    }
  });
  return Array.from(byPath.values());
}

export function getIncludedFiles(status) {
  const files = getUnifiedChangedFiles(status);
  return files.filter((item) => !gitState.excludedPaths.has(item.path));
}

export function updateCommitButtonState(statusOrTotal, includedCountArg) {
  let total;
  let includedCount;
  if (typeof statusOrTotal === 'number') {
    total = statusOrTotal;
    includedCount = typeof includedCountArg === 'number' ? includedCountArg : 0;
  } else {
    const files = getUnifiedChangedFiles(statusOrTotal);
    total = files.length;
    includedCount = files.filter((f) => !gitState.excludedPaths.has(f.path)).length;
  }

  if (el.commitBtn) {
    el.commitBtn.disabled = includedCount === 0;
  }
  if (el.changesSelectAllCheckbox) {
    el.changesSelectAllCheckbox.disabled = total === 0;
    el.changesSelectAllCheckbox.checked = total > 0 && includedCount === total;
    el.changesSelectAllCheckbox.indeterminate = includedCount > 0 && includedCount < total;
  }
  if (el.changesSelectAllText) {
    el.changesSelectAllText.textContent = total === 1 ? '1 changed file' : total + ' changed files';
  }
}

export function applyFileInclusionChange(filePaths, isChecked) {
  const pathSet = new Set(filePaths);
  const rows = el.changesList ? Array.from(el.changesList.querySelectorAll('.changes-file-row[data-path]')) : [];
  const rowByPath = new Map();
  for (let i = 0; i < rows.length; i++) {
    rowByPath.set(rows[i].dataset.path, rows[i]);
  }

  for (const filePath of pathSet) {
    const wasExcluded = gitState.excludedPaths.has(filePath);
    if (isChecked) {
      if (wasExcluded) {
        gitState.excludedPaths.delete(filePath);
        changesRuntime.counts.included += 1;
        changesRuntime.counts.excluded = Math.max(0, changesRuntime.counts.excluded - 1);
      }
    } else if (!wasExcluded) {
      gitState.excludedPaths.add(filePath);
      changesRuntime.counts.excluded += 1;
      changesRuntime.counts.included = Math.max(0, changesRuntime.counts.included - 1);
    }
    const row = rowByPath.get(filePath);
    if (row) {
      const cb = row.querySelector('.changes-file-checkbox');
      if (cb) cb.checked = isChecked;
    }
  }

  if (el.filterCountIncluded) el.filterCountIncluded.textContent = String(changesRuntime.counts.included);
  if (el.filterCountExcluded) el.filterCountExcluded.textContent = String(changesRuntime.counts.excluded);
  updateCommitButtonState(changesRuntime.counts.total, changesRuntime.counts.included);

  const f = gitState.changesFilter;
  if (f.included || f.excluded) {
    const isExcluded = !isChecked;
    const stillMatches = (f.included && !isExcluded) || (f.excluded && isExcluded);
    if (!stillMatches) {
      for (const filePath of pathSet) {
        const row = rowByPath.get(filePath);
        if (row) row.remove();
      }
      if (el.changesList && !el.changesList.querySelector('.git-item')) {
        el.changesList.innerHTML = '<div class="git-empty">No files match current filter.</div>';
      }
    }
  }
}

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
