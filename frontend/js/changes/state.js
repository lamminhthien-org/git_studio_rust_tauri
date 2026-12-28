import { gitState } from '../state.js';
import { el } from '../dom.js';

export const changesState = {
  lastCredSig: null,
  lastInProgressSig: null,
  listDelegated: false,
  diffReqId: 0,
  counts: { total: 0, included: 0, excluded: 0 },
  lastCtrlContextMenuAt: 0,
};

export const changesCallbacks = {
  applyFileInclusionChange: () => {},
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
