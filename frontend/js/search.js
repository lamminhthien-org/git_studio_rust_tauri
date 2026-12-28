import { escapeHtml, invoke, parseRustError } from './utils.js';
import { gitState } from './state.js';
import { el } from './dom.js';
import { openFilePathContextMenu } from './branches-commits.js';
import { DIFF_EXPAND_STEP } from './diff.js';
import { renderCodeResults, renderSearchView, searchState } from './search/render.js';

async function runRepoSearch() {
  if (!gitState.repoRoot) {
    if (el.searchResultsBody) {
      el.searchResultsBody.innerHTML = '<div class="git-empty">Select an active repository first.</div>';
    }
    return;
  }

  const query = el.repoSearchInput ? el.repoSearchInput.value : searchState.query;
  searchState.query = query;
  searchState.expandedFiles.clear();
  searchState.collapsedFiles.clear();

  const reqId = ++searchState.requestId;
  searchState.loading = true;
  renderSearchView();

  try {
    const [codeResp, fileResp] = await Promise.all([
      query.trim()
        ? invoke('git_search_code', {
            repoPath: gitState.repoRoot,
            query,
            caseSensitive: searchState.caseSensitive,
            useRegex: searchState.useRegex,
            maxFiles: 100,
          })
        : Promise.resolve({ files: [], totalFiles: 0, totalMatches: 0, durationMs: 0, truncated: false }),
      invoke('git_search_files', {
        repoPath: gitState.repoRoot,
        query,
        maxResults: 300,
      }),
    ]);

    if (reqId !== searchState.requestId) return;
    searchState.codeResponse = codeResp;
    searchState.fileResponse = fileResp;
    searchState.loading = false;
    renderSearchView();
  } catch (err) {
    if (reqId !== searchState.requestId) return;
    searchState.loading = false;
    if (el.searchResultsBody) {
      el.searchResultsBody.innerHTML = `<div class="git-empty">Search error: ${escapeHtml(parseRustError(err).message)}</div>`;
    }
  }
}

async function expandSearchBlockLines(filePath, blockIdx, dir, btnEl) {
  if (!gitState.repoRoot || !searchState.codeResponse || !searchState.codeResponse.files) return;
  const file = searchState.codeResponse.files.find((f) => f.path === filePath);
  if (!file || !file.blocks || !file.blocks[blockIdx]) return;
  const block = file.blocks[blockIdx];
  if (!block.lines || !block.lines.length) return;

  const firstLine = block.lines[0].lineNumber;
  const lastLine = block.lines[block.lines.length - 1].lineNumber;
  let startLine;
  let endLine;
  if (dir === 'up') {
    if (firstLine <= 1) return;
    startLine = Math.max(1, firstLine - DIFF_EXPAND_STEP);
    endLine = firstLine - 1;
  } else {
    startLine = lastLine + 1;
    endLine = lastLine + DIFF_EXPAND_STEP;
  }

  if (btnEl) btnEl.disabled = true;
  try {
    const resp = await invoke('git_read_file_lines', {
      repoPath: gitState.repoRoot,
      filePath,
      rev: null,
      startLine,
      endLine,
    });
    const fetched = (resp && Array.isArray(resp.lines)) ? resp.lines : [];
    const newLines = fetched.map((text, idx) => ({
      lineNumber: resp.startLine + idx,
      text,
      isMatch: false,
    }));
    if (dir === 'up') {
      if (newLines.length) {
        block.lines = [...newLines, ...block.lines];
      }
    } else {
      if (newLines.length) {
        block.lines = [...block.lines, ...newLines];
      }
      if (!newLines.length || (resp && resp.endLine >= resp.totalLines)) {
        block._eof = true;
      }
    }
    renderCodeResults();
  } catch (_) {
    if (dir === 'down') {
      block._eof = true;
      renderCodeResults();
    } else if (btnEl) {
      btnEl.disabled = false;
    }
  }
}

function initSearchHandlers() {
  if (el.repoSearchBtn) {
    el.repoSearchBtn.addEventListener('click', () => runRepoSearch());
  }
  if (el.repoSearchInput) {
    el.repoSearchInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        runRepoSearch();
      }
    });
  }
  if (el.searchCaseBtn) {
    el.searchCaseBtn.addEventListener('click', () => {
      searchState.caseSensitive = !searchState.caseSensitive;
      el.searchCaseBtn.classList.toggle('active', searchState.caseSensitive);
      el.searchCaseBtn.setAttribute('aria-pressed', String(searchState.caseSensitive));
      if (searchState.query.trim()) runRepoSearch();
    });
  }
  if (el.searchRegexBtn) {
    el.searchRegexBtn.addEventListener('click', () => {
      searchState.useRegex = !searchState.useRegex;
      el.searchRegexBtn.classList.toggle('active', searchState.useRegex);
      el.searchRegexBtn.setAttribute('aria-pressed', String(searchState.useRegex));
      if (searchState.query.trim()) runRepoSearch();
    });
  }
  if (el.tabSearch) {
    el.tabSearch.addEventListener('click', (e) => {
      const modeBtn = e.target.closest('[data-search-mode]');
      if (modeBtn) {
        searchState.mode = modeBtn.getAttribute('data-search-mode');
        searchState.selectedLanguage = null;
        searchState.selectedPathPrefix = null;
        renderSearchView();
        return;
      }

      const langBtn = e.target.closest('[data-filter-lang]');
      if (langBtn) {
        const lang = langBtn.getAttribute('data-filter-lang');
        searchState.selectedLanguage = searchState.selectedLanguage === lang ? null : lang;
        renderSearchView();
        return;
      }

      const pathBtn = e.target.closest('[data-filter-path]');
      if (pathBtn) {
        const dir = pathBtn.getAttribute('data-filter-path');
        searchState.selectedPathPrefix = searchState.selectedPathPrefix === dir ? null : dir;
        renderSearchView();
        return;
      }

      if (e.target.closest('[data-clear-lang]')) {
        searchState.selectedLanguage = null;
        renderSearchView();
        return;
      }
      if (e.target.closest('[data-clear-path]')) {
        searchState.selectedPathPrefix = null;
        renderSearchView();
        return;
      }

      const searchExpandBtn = e.target.closest('[data-search-expand]');
      if (searchExpandBtn) {
        const dir = searchExpandBtn.getAttribute('data-search-expand');
        const filePath = searchExpandBtn.getAttribute('data-file-path');
        const blockIdx = parseInt(searchExpandBtn.getAttribute('data-block-idx'), 10);
        expandSearchBlockLines(filePath, blockIdx, dir, searchExpandBtn);
        return;
      }

      const expandBtn = e.target.closest('[data-expand-file]');
      if (expandBtn) {
        searchState.expandedFiles.add(expandBtn.getAttribute('data-expand-file'));
        renderCodeResults();
        return;
      }

      const toggleHeader = e.target.closest('[data-toggle-file]');
      if (toggleHeader) {
        const filePath = toggleHeader.getAttribute('data-toggle-file');
        if (searchState.collapsedFiles.has(filePath)) {
          searchState.collapsedFiles.delete(filePath);
        } else {
          searchState.collapsedFiles.add(filePath);
        }
        renderCodeResults();
      }
    });
  }
  if (el.searchResultsBody) {
    el.searchResultsBody.addEventListener('contextmenu', (e) => {
      const fileRow = e.target && e.target.closest('.search-file-row[data-path]');
      const codeHeader = e.target && e.target.closest('.search-file-card-header[data-toggle-file]');
      const filePath = fileRow
        ? fileRow.getAttribute('data-path')
        : codeHeader
          ? codeHeader.getAttribute('data-toggle-file')
          : null;
      if (!filePath) return;
      e.preventDefault();
      e.stopPropagation();
      openFilePathContextMenu(e.clientX, e.clientY, filePath);
    });
  }
}

export { initSearchHandlers, runRepoSearch, renderSearchView };
