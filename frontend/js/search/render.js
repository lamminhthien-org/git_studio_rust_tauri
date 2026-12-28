import { escapeHtml } from '../utils.js';
import { el } from '../dom.js';
import { detectLanguage, highlightCodeLine } from '../syntax.js';
import { DIFF_EXPAND_STEP, EXPAND_UP_ICON, EXPAND_DOWN_ICON } from '../diff.js';
import {
  getLanguageColor,
  getTopDirectory,
  highlightMatchInLine,
  highlightSyntaxAndMatches,
} from './highlight.js';

export const searchState = {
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

export function renderSidebarFilters() {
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

export function renderCodeResults() {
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

export function renderFileResults() {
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

export function renderSearchView() {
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
