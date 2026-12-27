import { invoke } from './utils.js';
import { gitState } from './state.js';

const DEBOUNCE_MS = 200;

let callbacksRef = { onResults: null, onClear: null };
let debounceTimer = null;
let searchSeq = 0;

function getElements() {
  return {
    queryInput: document.getElementById('gitHistorySearchInput'),
    authorInput: document.getElementById('gitHistoryAuthorInput'),
    pathInput: document.getElementById('gitHistoryPathInput'),
    clearBtn: document.getElementById('gitHistorySearchClearBtn'),
    statusEl: document.getElementById('gitHistorySearchStatus'),
    branchSelect: document.getElementById('historyBranchSelect'),
  };
}

function getFilterValues() {
  const { queryInput, authorInput, pathInput } = getElements();
  return {
    query: (queryInput?.value || '').trim(),
    author: (authorInput?.value || '').trim(),
    pathFilter: (pathInput?.value || '').trim(),
  };
}

function hasActiveHistorySearch() {
  const { query, author, pathFilter } = getFilterValues();
  return Boolean(query || author || pathFilter);
}

function setStatus(text) {
  const { statusEl } = getElements();
  if (statusEl) {
    statusEl.textContent = text;
  }
}

function cancelDebounce() {
  if (debounceTimer) {
    clearTimeout(debounceTimer);
    debounceTimer = null;
  }
}

async function runHistorySearch() {
  cancelDebounce();
  const { query, author, pathFilter } = getFilterValues();

  if (!query && !author && !pathFilter) {
    searchSeq += 1;
    setStatus('');
    if (typeof callbacksRef.onClear === 'function') {
      callbacksRef.onClear();
    }
    return [];
  }

  const repoPath = gitState.repoRoot;
  if (!repoPath) return [];

  const { branchSelect } = getElements();
  const branch =
    (branchSelect?.value || '').trim() ||
    (gitState.branches && gitState.branches.current) ||
    null;

  const currentSeq = ++searchSeq;
  const commits = await invoke('git_search_commits', {
    repoPath,
    branch,
    query: query || null,
    author: author || null,
    pathFilter: pathFilter || null,
    limit: 100,
  });

  if (currentSeq !== searchSeq) return [];

  const list = Array.isArray(commits) ? commits : [];
  if (list.length === 0) {
    setStatus('No matching commits');
  } else if (list.length === 1) {
    setStatus('1 matching commit');
  } else {
    setStatus(`${list.length} matching commits`);
  }

  if (typeof callbacksRef.onResults === 'function') {
    callbacksRef.onResults(list);
  }
  return list;
}

function clearHistorySearch() {
  cancelDebounce();
  searchSeq += 1;
  const { queryInput, authorInput, pathInput } = getElements();
  if (queryInput) queryInput.value = '';
  if (authorInput) authorInput.value = '';
  if (pathInput) pathInput.value = '';
  setStatus('');
  if (typeof callbacksRef.onClear === 'function') {
    callbacksRef.onClear();
  }
}

function scheduleSearch() {
  cancelDebounce();
  if (!hasActiveHistorySearch()) {
    searchSeq += 1;
    setStatus('');
    if (typeof callbacksRef.onClear === 'function') {
      callbacksRef.onClear();
    }
    return;
  }
  debounceTimer = setTimeout(() => {
    debounceTimer = null;
    runHistorySearch();
  }, DEBOUNCE_MS);
}

function initHistorySearch(callbacks = {}) {
  callbacksRef = {
    onResults: typeof callbacks.onResults === 'function' ? callbacks.onResults : null,
    onClear: typeof callbacks.onClear === 'function' ? callbacks.onClear : null,
  };

  const { queryInput, authorInput, pathInput, clearBtn } = getElements();
  const inputs = [queryInput, authorInput, pathInput].filter(Boolean);

  inputs.forEach((input) => {
    input.addEventListener('input', () => {
      scheduleSearch();
    });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        runHistorySearch();
      }
    });
  });

  if (clearBtn) {
    clearBtn.addEventListener('click', () => {
      clearHistorySearch();
    });
  }
}

export { clearHistorySearch, hasActiveHistorySearch, initHistorySearch, runHistorySearch };
