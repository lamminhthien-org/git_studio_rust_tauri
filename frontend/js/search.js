import { escapeHtml, invoke, parseRustError } from './utils.js';
import { gitState } from './state.js';
import { el } from './dom.js';
import { openFilePathContextMenu } from './branches-commits.js';
import { detectLanguage, tokenizeCodeLine, highlightCodeLine } from './syntax.js';
import { DIFF_EXPAND_STEP, EXPAND_UP_ICON, EXPAND_DOWN_ICON } from './diff.js';

const LANGUAGE_COLORS = {
  Rust: '#dea584',
  TypeScript: '#3178c6',
  JavaScript: '#f1e05a',
  Markdown: '#083fa1',
  HTML: '#e34c26',
  CSS: '#563d7c',
  JSON: '#292929',
  Python: '#3572A5',
  Go: '#00ADD8',
  YAML: '#cb171e',
  TOML: '#9c4221',
  Shell: '#89e051',
  SQL: '#e38c00',
  Swift: '#F05138',
  Kotlin: '#A97BFF',
  Java: '#b07219',
  C: '#555555',
  'C++': '#f34b7d',
  Ruby: '#701516',
  PHP: '#4F5D95',
  XML: '#0060ac',
  Other: '#8b949e',
};

const searchState = {
  mode: 'code', // 'code' | 'files'
  query: '',
  caseSensitive: false,
  useRegex: false,
  selectedLanguage: null,
  selectedPathPrefix: null,
  codeResponse: null,
  fileResponse: null,
  expandedFiles: new Set(),
  collapsedFiles: new Set(),
  loading: false,
  requestId: 0,
};

function getLanguageColor(lang) {
  return LANGUAGE_COLORS[lang] || LANGUAGE_COLORS.Other;
}

function getTopDirectory(filePath) {
  const idx = filePath.indexOf('/');
  if (idx === -1) return null;
  return filePath.slice(0, idx + 1);
}

function getMatchRanges(text, query, caseSensitive, useRegex) {
  if (!query) return [];
  try {
    const flags = caseSensitive ? 'g' : 'gi';
    const pattern = useRegex ? query : query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(pattern, flags);
    const ranges = [];
    let match;
    while ((match = regex.exec(text)) !== null) {
      if (match[0].length === 0) {
        regex.lastIndex += 1;
        continue;
      }
      ranges.push({ start: match.index, end: match.index + match[0].length });
    }
    return ranges;
  } catch {
    return [];
  }
}

function highlightMatchInLine(text, query, caseSensitive, useRegex) {
  const ranges = getMatchRanges(text, query, caseSensitive, useRegex);
  if (!ranges.length) return escapeHtml(text);
  let result = '';
  let lastIndex = 0;
  for (const r of ranges) {
    result += escapeHtml(text.slice(lastIndex, r.start));
    result += `<mark class="search-match">${escapeHtml(text.slice(r.start, r.end))}</mark>`;
    lastIndex = r.end;
  }
  result += escapeHtml(text.slice(lastIndex));
  return result;
}

function highlightSyntaxAndMatches(text, lang, query, caseSensitive, useRegex) {
  if (!text) return '';
  if (text.length > 2000) {
    return highlightMatchInLine(text, query, caseSensitive, useRegex);
  }
  const ranges = getMatchRanges(text, query, caseSensitive, useRegex);
  if (!ranges.length) return highlightCodeLine(text, lang);

  const tokens = tokenizeCodeLine(text, lang);
  let html = '';
  let pos = 0;
  let rangeIdx = 0;

  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    const tStart = pos;
    const tEnd = pos + t.text.length;
    pos = tEnd;

    while (rangeIdx < ranges.length && ranges[rangeIdx].end <= tStart) {
      rangeIdx++;
    }

    let inner = '';
    if (rangeIdx >= ranges.length || ranges[rangeIdx].start >= tEnd) {
      inner = escapeHtml(t.text);
    } else {
      let cur = tStart;
      let rIdx = rangeIdx;
      while (rIdx < ranges.length && ranges[rIdx].start < tEnd) {
        const mStart = Math.max(cur, ranges[rIdx].start);
        const mEnd = Math.min(tEnd, ranges[rIdx].end);
        if (mStart > cur) {
          inner += escapeHtml(text.slice(cur, mStart));
        }
        if (mEnd > mStart) {
          inner += `<mark class="search-match">${escapeHtml(text.slice(mStart, mEnd))}</mark>`;
        }
        cur = mEnd;
        if (ranges[rIdx].end <= tEnd) {
          rIdx++;
        } else {
          break;
        }
      }
      if (cur < tEnd) {
        inner += escapeHtml(text.slice(cur, tEnd));
      }
    }

    if (t.type === 'plain') {
      html += inner;
    } else {
      html += `<span class="syn-${t.type}">${inner}</span>`;
    }
  }

  return html;
}

function getFilteredCodeFiles() {
  const files = searchState.codeResponse?.files || [];
  return files.filter((f) => {
    if (searchState.selectedLanguage && f.language !== searchState.selectedLanguage) return false;
    if (searchState.selectedPathPrefix && !f.path.startsWith(searchState.selectedPathPrefix)) return false;
    return true;
  });
}

function getFilteredFileEntries() {
  const files = searchState.fileResponse?.files || [];
  return files.filter((f) => {
    if (searchState.selectedLanguage && f.language !== searchState.selectedLanguage) return false;
    if (searchState.selectedPathPrefix && !f.path.startsWith(searchState.selectedPathPrefix)) return false;
    return true;
  });
}

function renderSidebarFilters() {
  if (el.searchCodeCount) {
    el.searchCodeCount.textContent = String(searchState.codeResponse?.totalFiles ?? 0);
  }
  if (el.searchFilesCount) {
    el.searchFilesCount.textContent = String(searchState.fileResponse?.totalCount ?? 0);
  }

  if (el.tabSearch) {
    el.tabSearch.querySelectorAll('[data-search-mode]').forEach((btn) => {
      btn.classList.toggle('active', btn.getAttribute('data-search-mode') === searchState.mode);
    });
  }

  const sourceItems = searchState.mode === 'code'
    ? (searchState.codeResponse?.files || [])
    : (searchState.fileResponse?.files || []);

  const langCounts = new Map();
  const pathCounts = new Map();
  for (const item of sourceItems) {
    langCounts.set(item.language, (langCounts.get(item.language) || 0) + 1);
    const dir = getTopDirectory(item.path);
    if (dir) {
      pathCounts.set(dir, (pathCounts.get(dir) || 0) + 1);
    }
  }

  if (el.searchLanguageFilters) {
    const langs = [...langCounts.entries()].sort((a, b) => b[1] - a[1]);
    if (!langs.length) {
      el.searchLanguageFilters.innerHTML = '<div class="search-filter-empty">No languages</div>';
    } else {
      el.searchLanguageFilters.innerHTML = langs
        .map(([lang, count]) => {
          const active = searchState.selectedLanguage === lang ? ' active' : '';
          const color = getLanguageColor(lang);
          return `<button type="button" class="search-filter-item${active}" data-filter-lang="${escapeHtml(lang)}">` +
            `<span class="search-lang-dot" style="background:${color}"></span>` +
            `<span class="search-filter-name">${escapeHtml(lang)}</span>` +
            `<span class="search-filter-count">${count}</span>` +
            `</button>`;
        })
        .join('');
    }
  }

  if (el.searchPathFilters) {
    const dirs = [...pathCounts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12);
    if (!dirs.length) {
      el.searchPathFilters.innerHTML = '<div class="search-filter-empty">No paths</div>';
    } else {
      el.searchPathFilters.innerHTML = dirs
        .map(([dir, count]) => {
          const active = searchState.selectedPathPrefix === dir ? ' active' : '';
          return `<button type="button" class="search-filter-item${active}" data-filter-path="${escapeHtml(dir)}">` +
            `<span class="search-path-icon">📁</span>` +
            `<span class="search-filter-name">${escapeHtml(dir)}</span>` +
            `<span class="search-filter-count">${count}</span>` +
            `</button>`;
        })
        .join('');
    }
  }
}

function renderSummaryBar(filteredCount) {
  if (!el.searchSummaryBar) return;
  const resp = searchState.mode === 'code' ? searchState.codeResponse : searchState.fileResponse;
  if (!resp) {
    el.searchSummaryBar.style.display = 'none';
    return;
  }

  const duration = resp.durationMs ?? 0;
  const truncatedNote = resp.truncated ? ' (truncated)' : '';
  const chips = [];
  if (searchState.selectedLanguage) {
    chips.push(
      `<button type="button" class="search-chip" data-clear-lang="1">lang: ${escapeHtml(searchState.selectedLanguage)} ×</button>`
    );
  }
  if (searchState.selectedPathPrefix) {
    chips.push(
      `<button type="button" class="search-chip" data-clear-path="1">path: ${escapeHtml(searchState.selectedPathPrefix)} ×</button>`
    );
  }

  el.searchSummaryBar.style.display = 'flex';
  el.searchSummaryBar.innerHTML =
    `<span class="search-summary-text"><strong>${filteredCount}</strong> ${filteredCount === 1 ? 'file' : 'files'} (${duration} ms)${truncatedNote}</span>` +
    (chips.length ? `<div class="search-chips">${chips.join('')}</div>` : '');
}

function renderCodeResults() {
  if (!el.searchResultsBody) return;
  const files = getFilteredCodeFiles();
  renderSummaryBar(files.length);

  if (!searchState.query.trim()) {
    el.searchResultsBody.innerHTML = '<div class="git-empty">Type a query above to search code in the active repository.</div>';
    return;
  }
  if (!files.length) {
    el.searchResultsBody.innerHTML = '<div class="git-empty">No code matches found.</div>';
    return;
  }

  const html = files
    .map((file) => {
      const isCollapsed = searchState.collapsedFiles.has(file.path);
      const isExpanded = searchState.expandedFiles.has(file.path);
      const visibleBlocks = isExpanded ? file.blocks : file.blocks.slice(0, 1);
      const hiddenBlocksCount = file.blocks.length - visibleBlocks.length;
      const color = getLanguageColor(file.language);
      const lang = detectLanguage(file.path);

      const blocksHtml = isCollapsed
        ? ''
        : visibleBlocks
            .map((block, blockIdx) => {
              const firstLineNum = block.lines.length ? block.lines[0].lineNumber : 1;
              const lastLineNum = block.lines.length ? block.lines[block.lines.length - 1].lineNumber : 0;
              const expandUpHtml = firstLineNum > 1
                ? `<div class="search-expand-row">` +
                  `<button type="button" class="git-diff-expand-btn" data-search-expand="up" data-file-path="${escapeHtml(file.path)}" data-block-idx="${blockIdx}" title="Expand up ${Math.min(DIFF_EXPAND_STEP, firstLineNum - 1)} lines" aria-label="Expand up ${Math.min(DIFF_EXPAND_STEP, firstLineNum - 1)} lines">${EXPAND_UP_ICON}</button>` +
                  `</div>`
                : '';
              const linesHtml = block.lines
                .map((line) => {
                  const rowClass = line.isMatch ? 'search-code-line is-match' : 'search-code-line';
                  const contentHtml = line.isMatch
                    ? highlightSyntaxAndMatches(line.text, lang, searchState.query, searchState.caseSensitive, searchState.useRegex)
                    : highlightCodeLine(line.text, lang);
                  return `<div class="${rowClass}">` +
                    `<span class="search-line-num">${line.lineNumber}</span>` +
                    `<span class="search-line-code">${contentHtml}</span>` +
                    `</div>`;
                })
                .join('');
              const expandDownHtml = !block._eof && lastLineNum > 0
                ? `<div class="search-expand-row">` +
                  `<button type="button" class="git-diff-expand-btn" data-search-expand="down" data-file-path="${escapeHtml(file.path)}" data-block-idx="${blockIdx}" title="Expand down ${DIFF_EXPAND_STEP} lines" aria-label="Expand down ${DIFF_EXPAND_STEP} lines">${EXPAND_DOWN_ICON}</button>` +
                  `</div>`
                : '';
              return `<div class="search-code-block">${expandUpHtml}${linesHtml}${expandDownHtml}</div>`;
            })
            .join('') +
          (hiddenBlocksCount > 0
            ? `<button type="button" class="search-show-more-btn" data-expand-file="${escapeHtml(file.path)}">Show ${hiddenBlocksCount} more ${hiddenBlocksCount === 1 ? 'match' : 'matches'}</button>`
            : '');

      return `<div class="search-file-card">` +
        `<div class="search-file-card-header" data-toggle-file="${escapeHtml(file.path)}">` +
        `<span class="search-chevron">${isCollapsed ? '▸' : '▾'}</span>` +
        `<span class="search-lang-dot" style="background:${color}"></span>` +
        `<span class="search-file-path">${escapeHtml(file.path)}</span>` +
        `<span class="search-file-match-badge">${file.matchCount} ${file.matchCount === 1 ? 'match' : 'matches'}</span>` +
        `</div>` +
        `<div class="search-file-card-body">${blocksHtml}</div>` +
        `</div>`;
    })
    .join('');

  el.searchResultsBody.innerHTML = html;
}

function renderFileResults() {
  if (!el.searchResultsBody) return;
  const files = getFilteredFileEntries();
  renderSummaryBar(files.length);

  if (!files.length) {
    el.searchResultsBody.innerHTML = '<div class="git-empty">No matching files found.</div>';
    return;
  }

  const html = files
    .map((file) => {
      const color = getLanguageColor(file.language);
      const pathHtml = searchState.query.trim()
        ? highlightMatchInLine(file.path, searchState.query.trim(), false, false)
        : escapeHtml(file.path);
      return `<div class="search-file-row" data-path="${escapeHtml(file.path)}">` +
        `<span class="search-lang-dot" style="background:${color}"></span>` +
        `<span class="search-file-row-path">${pathHtml}</span>` +
        `<span class="search-file-row-lang">${escapeHtml(file.language)}</span>` +
        `</div>`;
    })
    .join('');

  el.searchResultsBody.innerHTML = `<div class="search-file-list">${html}</div>`;
}

function renderSearchView() {
  renderSidebarFilters();
  if (searchState.loading) {
    if (el.searchResultsBody) {
      el.searchResultsBody.innerHTML = '<div class="git-empty">Searching active repository…</div>';
    }
    return;
  }
  if (searchState.mode === 'code') {
    renderCodeResults();
  } else {
    renderFileResults();
  }
}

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
