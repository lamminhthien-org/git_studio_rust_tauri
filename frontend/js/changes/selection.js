import { gitState } from '../state.js';
import { el } from '../dom.js';
import { copyWithToast, joinRepoPath, openSimpleContextMenu } from '../branches-commits.js';
import { changesCallbacks, changesState, updateCommitButtonState } from './state.js';
import {
  clearSelectedFileDiff,
  discardMultipleFiles,
  selectChangedFile,
  selectMultipleChangedFiles,
  updateChangedFileRowSelection,
} from './diff-view.js';

export function clearBrowserTextSelection() {
  if (window.getSelection) {
    const sel = window.getSelection();
    if (sel && sel.removeAllRanges) sel.removeAllRanges();
  }
}

export function handleChangedFileRowClick(row, e) {
  const filePath = row.dataset.path;
  const rows = el.changesList ? Array.from(el.changesList.querySelectorAll('.git-item[data-path]')) : [];
  const idx = rows.indexOf(row);
  if (!Array.isArray(gitState.selectedFilePaths)) {
    gitState.selectedFilePaths = [];
  }

  if (e && e.shiftKey && gitState.fileSelectionAnchor >= 0 && idx >= 0) {
    clearBrowserTextSelection();
    const start = Math.min(gitState.fileSelectionAnchor, idx);
    const end = Math.max(gitState.fileSelectionAnchor, idx);
    gitState.selectedFilePaths = rows.slice(start, end + 1).map((r) => r.dataset.path);
    if (gitState.selectedFilePaths.length > 1) {
      selectMultipleChangedFiles(gitState.selectedFilePaths, filePath);
    } else {
      selectChangedFile(filePath, row.dataset.staged === '1', row.dataset.untracked === '1');
    }
  } else if (e && (e.metaKey || e.ctrlKey)) {
    clearBrowserTextSelection();
    if (gitState.selectedFile && gitState.selectedFilePaths.length === 0) {
      gitState.selectedFilePaths = [gitState.selectedFile.path];
    }
    const exists = gitState.selectedFilePaths.includes(filePath);
    if (exists) {
      gitState.selectedFilePaths = gitState.selectedFilePaths.filter((p) => p !== filePath);
    } else {
      gitState.selectedFilePaths = [...gitState.selectedFilePaths, filePath];
    }
    gitState.fileSelectionAnchor = idx;
    if (gitState.selectedFilePaths.length > 1) {
      const activePath = !exists
        ? filePath
        : gitState.selectedFilePaths[gitState.selectedFilePaths.length - 1];
      selectMultipleChangedFiles(gitState.selectedFilePaths, activePath);
    } else if (gitState.selectedFilePaths.length === 1) {
      const onlyPath = gitState.selectedFilePaths[0];
      const onlyRow = rows.find((r) => r.dataset.path === onlyPath);
      if (onlyRow) {
        selectChangedFile(onlyPath, onlyRow.dataset.staged === '1', onlyRow.dataset.untracked === '1');
      } else {
        updateChangedFileRowSelection();
      }
    } else {
      clearSelectedFileDiff();
      updateChangedFileRowSelection();
    }
  } else {
    gitState.selectedFilePaths = [filePath];
    gitState.fileSelectionAnchor = idx;
    selectChangedFile(filePath, row.dataset.staged === '1', row.dataset.untracked === '1');
  }
}

export function selectAllChangedFiles() {
  if (!el.changesList) return false;
  const rows = Array.from(el.changesList.querySelectorAll('.git-item[data-path]'));
  if (!rows.length) return false;
  clearBrowserTextSelection();
  gitState.selectedFilePaths = rows.map((r) => r.dataset.path);
  gitState.fileSelectionAnchor = 0;
  if (rows.length > 1) {
    const activePath =
      gitState.selectedFile && gitState.selectedFilePaths.includes(gitState.selectedFile.path)
        ? gitState.selectedFile.path
        : rows[0].dataset.path;
    selectMultipleChangedFiles(gitState.selectedFilePaths, activePath);
  } else {
    const firstRow = rows[0];
    selectChangedFile(firstRow.dataset.path, firstRow.dataset.staged === '1', firstRow.dataset.untracked === '1');
  }
  return true;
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
        changesState.counts.included += 1;
        changesState.counts.excluded = Math.max(0, changesState.counts.excluded - 1);
      }
    } else if (!wasExcluded) {
      gitState.excludedPaths.add(filePath);
      changesState.counts.excluded += 1;
      changesState.counts.included = Math.max(0, changesState.counts.included - 1);
    }
    const row = rowByPath.get(filePath);
    if (row) {
      const cb = row.querySelector('.changes-file-checkbox');
      if (cb) cb.checked = isChecked;
    }
  }

  if (el.filterCountIncluded) el.filterCountIncluded.textContent = String(changesState.counts.included);
  if (el.filterCountExcluded) el.filterCountExcluded.textContent = String(changesState.counts.excluded);
  updateCommitButtonState(changesState.counts.total, changesState.counts.included);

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

export function openMultiFileContextMenu(x, y, selectedPaths) {
  const count = selectedPaths.length;
  const rows = el.changesList ? Array.from(el.changesList.querySelectorAll('.changes-file-row[data-path]')) : [];
  const rowByPath = new Map();
  for (let i = 0; i < rows.length; i++) {
    rowByPath.set(rows[i].dataset.path, rows[i]);
  }
  const anyExcluded = selectedPaths.some((p) => gitState.excludedPaths.has(p));
  const anyIncluded = selectedPaths.some((p) => !gitState.excludedPaths.has(p));
  const absPaths = selectedPaths.map((p) => joinRepoPath(p)).join('\n');
  const relPaths = selectedPaths.join('\n');

  const items = [];
  if (anyExcluded) {
    items.push({
      label: 'Include ' + count + ' Files in Commit',
      onClick: () => applyFileInclusionChange(selectedPaths, true),
    });
  }
  if (anyIncluded) {
    items.push({
      label: 'Exclude ' + count + ' Files from Commit',
      onClick: () => applyFileInclusionChange(selectedPaths, false),
    });
  }
  items.push({ sep: true });
  items.push({
    label: 'Discard ' + count + ' Files…',
    danger: true,
    onClick: () => {
      const fileItems = selectedPaths.map((p) => {
        const r = rowByPath.get(p);
        return { path: p, untracked: r ? r.dataset.untracked === '1' : false };
      });
      discardMultipleFiles(fileItems);
    },
  });
  items.push({ sep: true });
  items.push({
    label: 'Copy ' + count + ' File Paths',
    onClick: () => copyWithToast(absPaths, 'Copied ' + count + ' file paths'),
  });
  items.push({
    label: 'Copy ' + count + ' Relative File Paths',
    onClick: () => copyWithToast(relPaths, 'Copied ' + count + ' relative file paths'),
  });

  openSimpleContextMenu(x, y, count + ' files selected', items);
}

changesCallbacks.applyFileInclusionChange = applyFileInclusionChange;
