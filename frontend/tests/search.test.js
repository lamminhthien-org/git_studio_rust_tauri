import { describe, it, expect, vi, beforeEach } from 'vitest';

const openFilePathContextMenuMock = vi.fn();
vi.mock('../js/branches-commits.js', () => ({
  openFilePathContextMenu: (...args) => openFilePathContextMenuMock(...args),
}));

function setupSearchDom() {
  document.body.innerHTML = `
    <div id="gitTabSearch">
      <input id="repoSearchInput" type="text" />
      <button id="repoSearchBtn">Search</button>
      <button id="searchCaseBtn">Aa</button>
      <button id="searchRegexBtn">.*</button>
      <button data-search-mode="code">Code <span id="searchCodeCount">0</span></button>
      <button data-search-mode="files">Files <span id="searchFilesCount">0</span></button>
      <div id="searchLanguageFilters"></div>
      <div id="searchPathFilters"></div>
      <div id="searchSummaryBar"></div>
      <div id="searchResultsBody"></div>
    </div>
  `;
}

async function loadSearchModule(withDom = true) {
  vi.resetModules();
  if (withDom) {
    setupSearchDom();
  } else {
    document.body.innerHTML = '';
  }
  const stateMod = await import('../js/state.js');
  const searchMod = await import('../js/search.js');
  return { ...searchMod, gitState: stateMod.gitState };
}

describe('search.js', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('handles missing DOM elements gracefully', async () => {
    const { initSearchHandlers, runRepoSearch, renderSearchView, gitState } = await loadSearchModule(false);
    initSearchHandlers();
    renderSearchView();

    // No repoRoot and no searchResultsBody
    gitState.repoRoot = null;
    await runRepoSearch();

    // With repoRoot, no repoSearchInput, no searchResultsBody, error path
    gitState.repoRoot = '/repo';
    window.__TAURI__.core.invoke.mockRejectedValueOnce(new Error('boom'));
    await runRepoSearch();

    // With repoRoot, no DOM elements, success path
    window.__TAURI__.core.invoke.mockResolvedValueOnce({ files: [], totalCount: 0 });
    await runRepoSearch();

    // Partial DOM: tabSearch present, searchResultsBody & searchSummaryBar missing -> covers renderFileResults(!el.searchResultsBody)
    vi.resetModules();
    document.body.innerHTML = `<div id="gitTabSearch"><button data-search-mode="files">Files</button></div>`;
    const searchMod2 = await import('../js/search.js');
    searchMod2.initSearchHandlers();
    document.querySelector('[data-search-mode="files"]').click();

    // Partial DOM: searchResultsBody present, searchSummaryBar missing -> covers renderSummaryBar(!el.searchSummaryBar)
    vi.resetModules();
    document.body.innerHTML = `<div id="searchResultsBody"></div>`;
    const searchMod3 = await import('../js/search.js');
    searchMod3.renderSearchView();
  });

  it('shows message when no active repository is selected and renders initial empty state', async () => {
    const { runRepoSearch, renderSearchView, initSearchHandlers, gitState } = await loadSearchModule(true);
    initSearchHandlers();
    renderSearchView();
    expect(document.getElementById('searchSummaryBar').style.display).toBe('none');

    // Switch to files mode before any search (fileResponse is null)
    document.querySelector('[data-search-mode="files"]').click();
    expect(document.getElementById('searchSummaryBar').style.display).toBe('none');

    gitState.repoRoot = null;
    await runRepoSearch();
    expect(document.getElementById('searchResultsBody').textContent).toContain('Select an active repository first.');
  });

  it('searches code and files, renders results, highlights matches, and handles filters/toggles', async () => {
    const { initSearchHandlers, gitState } = await loadSearchModule(true);
    gitState.repoRoot = '/repo';
    initSearchHandlers();

    const codeResp = {
      files: [
        {
          path: 'src/main.rs',
          language: 'Rust',
          matchCount: 2,
          blocks: [
            {
              lines: [
                { lineNumber: 1, text: 'fn main() {', isMatch: false },
                { lineNumber: 2, text: '  println!("hello");', isMatch: true },
              ],
            },
            {
              lines: [{ lineNumber: 10, text: '  // hello again', isMatch: true }],
            },
            {
              lines: [{ lineNumber: 20, text: '  // hello third', isMatch: true }],
            },
          ],
        },
        {
          path: 'README.md',
          language: 'UnknownLang',
          matchCount: 1,
          blocks: [
            {
              lines: [{ lineNumber: 1, text: 'Hello world', isMatch: true }],
            },
            {
              lines: [{ lineNumber: 5, text: 'Hello second', isMatch: true }],
            },
          ],
        },
        {
          path: 'docs/guide.md',
          language: 'Markdown',
          matchCount: 1,
          blocks: [
            {
              lines: [{ lineNumber: 1, text: 'Hello docs', isMatch: true }],
            },
          ],
        },
      ],
      totalFiles: 3,
      totalMatches: 4,
      durationMs: 12,
      truncated: true,
    };

    const fileResp = {
      files: [
        { path: 'src/main.rs', language: 'Rust' },
        { path: 'README.md', language: 'UnknownLang' },
        { path: 'docs/guide.md', language: 'Markdown' },
      ],
      totalCount: 3,
      durationMs: undefined,
      truncated: false,
    };

    window.__TAURI__.core.invoke.mockImplementation(async (cmd) => {
      if (cmd === 'git_search_code') return codeResp;
      if (cmd === 'git_search_files') return fileResp;
      return null;
    });

    const input = document.getElementById('repoSearchInput');
    input.value = 'hello';
    // Non-Enter keydown does nothing
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }));
    expect(window.__TAURI__.core.invoke).not.toHaveBeenCalled();

    // Enter keydown triggers search
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await vi.waitFor(() => {
      expect(document.getElementById('searchCodeCount').textContent).toBe('3');
    });

    expect(document.getElementById('searchFilesCount').textContent).toBe('3');
    expect(document.getElementById('searchSummaryBar').textContent).toContain('3 files (12 ms) (truncated)');
    expect(document.getElementById('searchResultsBody').innerHTML).toContain('<mark class="search-match">hello</mark>');
    expect(document.getElementById('searchResultsBody').innerHTML).toContain('Show 2 more matches');
    expect(document.getElementById('searchResultsBody').innerHTML).toContain('Show 1 more match');

    // Expand file
    const expandBtn = document.querySelector('[data-expand-file="src/main.rs"]');
    expandBtn.click();
    expect(document.getElementById('searchResultsBody').textContent).toContain('hello third');

    // Collapse and uncollapse file
    const toggleHeader = document.querySelector('[data-toggle-file="src/main.rs"]');
    toggleHeader.click();
    expect(document.querySelector('[data-toggle-file="src/main.rs"] .search-chevron').textContent).toBe('▸');
    document.querySelector('[data-toggle-file="src/main.rs"]').click();
    expect(document.querySelector('[data-toggle-file="src/main.rs"] .search-chevron').textContent).toBe('▾');

    // Filter by language
    const rustLangBtn = document.querySelector('[data-filter-lang="Rust"]');
    rustLangBtn.click();
    expect(document.getElementById('searchSummaryBar').textContent).toContain('1 file');
    expect(document.querySelector('[data-clear-lang]')).not.toBeNull();

    // Filter by path
    const srcPathBtn = document.querySelector('[data-filter-path="src/"]');
    srcPathBtn.click();
    expect(document.querySelector('[data-clear-path]')).not.toBeNull();

    // Toggle language off via filter button
    document.querySelector('[data-filter-lang="Rust"]').click();
    expect(document.querySelector('[data-clear-lang]')).toBeNull();

    // Toggle path off via filter button
    document.querySelector('[data-filter-path="src/"]').click();
    expect(document.querySelector('[data-clear-path]')).toBeNull();

    // Re-apply and clear via chips
    document.querySelector('[data-filter-lang="Rust"]').click();
    document.querySelector('[data-filter-path="src/"]').click();
    document.querySelector('[data-clear-lang]').click();
    expect(document.querySelector('[data-clear-lang]')).toBeNull();
    document.querySelector('[data-clear-path]').click();
    expect(document.querySelector('[data-clear-path]')).toBeNull();

    // Click on unrelated area in tabSearch
    document.getElementById('searchSummaryBar').click();

    // Switch to files mode
    document.querySelector('[data-search-mode="files"]').click();
    expect(document.getElementById('searchResultsBody').innerHTML).toContain('search-file-list');
    expect(document.getElementById('searchSummaryBar').textContent).toContain('3 files (0 ms)');

    // Filter files by language & path
    document.querySelector('[data-filter-lang="Rust"]').click();
    expect(document.querySelectorAll('.search-file-row').length).toBe(1);
    document.querySelector('[data-filter-path="src/"]').click();
    expect(document.querySelectorAll('.search-file-row').length).toBe(1);
    document.querySelector('[data-filter-lang="UnknownLang"]').click();
    expect(document.getElementById('searchResultsBody').textContent).toContain('No matching files found.');
  });

  it('handles caseSensitive, regex, zero-length regex, invalid regex, empty query, and button clicks', async () => {
    const { initSearchHandlers, gitState } = await loadSearchModule(true);
    gitState.repoRoot = '/repo';
    initSearchHandlers();

    // Toggle case & regex when query is empty (should not invoke)
    document.getElementById('searchCaseBtn').click();
    document.getElementById('searchRegexBtn').click();
    expect(window.__TAURI__.core.invoke).not.toHaveBeenCalled();

    // Empty query search via button
    window.__TAURI__.core.invoke.mockResolvedValueOnce({
      files: [{ path: 'a.js', language: 'JavaScript' }],
      totalCount: 1,
      durationMs: 3,
    });
    document.getElementById('repoSearchBtn').click();
    await vi.waitFor(() => {
      expect(document.getElementById('searchResultsBody').textContent).toContain('Type a query above');
    });

    // Switch to files mode with empty query
    document.querySelector('[data-search-mode="files"]').click();
    expect(document.querySelector('.search-file-row-path').textContent).toBe('a.js');
    document.querySelector('[data-search-mode="code"]').click();

    // Zero-length regex match (e.g. `a*`) with caseSensitive=true, useRegex=true
    window.__TAURI__.core.invoke.mockImplementation(async (cmd) => {
      if (cmd === 'git_search_code') {
        return {
          files: [
            {
              path: 'a.js',
              language: 'JavaScript',
              matchCount: 1,
              blocks: [{ lines: [{ lineNumber: 1, text: 'bab', isMatch: true }] }],
            },
          ],
          totalFiles: 1,
          totalMatches: 1,
          durationMs: 1,
        };
      }
      return { files: [], totalCount: 0 };
    });
    document.getElementById('repoSearchInput').value = 'a*';
    document.getElementById('repoSearchBtn').click();
    await vi.waitFor(() => {
      expect(document.getElementById('searchResultsBody').innerHTML).toContain('<mark class="search-match">a</mark>');
    });

    // Invalid regex (e.g. `[`)
    document.getElementById('repoSearchInput').value = '[';
    document.getElementById('repoSearchBtn').click();
    await vi.waitFor(() => {
      expect(document.getElementById('searchResultsBody').textContent).toContain('bab');
    });

    // Toggle case & regex when query is non-empty (triggers runRepoSearch)
    const callsBefore = window.__TAURI__.core.invoke.mock.calls.length;
    document.getElementById('searchCaseBtn').click();
    await vi.waitFor(() => {
      expect(window.__TAURI__.core.invoke.mock.calls.length).toBeGreaterThan(callsBefore);
    });
    const callsBefore2 = window.__TAURI__.core.invoke.mock.calls.length;
    document.getElementById('searchRegexBtn').click();
    await vi.waitFor(() => {
      expect(window.__TAURI__.core.invoke.mock.calls.length).toBeGreaterThan(callsBefore2);
    });
  });

  it('handles no code matches, search error, and stale request cancellation', async () => {
    const { runRepoSearch, gitState } = await loadSearchModule(true);
    gitState.repoRoot = '/repo';
    document.getElementById('repoSearchInput').value = 'nomatch';

    // No code matches
    window.__TAURI__.core.invoke.mockImplementation(async (cmd) => {
      if (cmd === 'git_search_code') return { files: [], totalFiles: 0, totalMatches: 0, durationMs: 2 };
      return { files: [], totalCount: 0, durationMs: 1 };
    });
    await runRepoSearch();
    expect(document.getElementById('searchResultsBody').textContent).toContain('No code matches found.');

    // Error
    window.__TAURI__.core.invoke.mockRejectedValueOnce(new Error('search failed'));
    await runRepoSearch();
    expect(document.getElementById('searchResultsBody').textContent).toContain('Search error: search failed');

    // Stale success & stale error
    let resolveFirst;
    let rejectSecond;
    window.__TAURI__.core.invoke
      .mockImplementationOnce(() => new Promise((r) => { resolveFirst = r; }))
      .mockImplementationOnce(() => Promise.resolve({ files: [], totalCount: 0 }))
      .mockImplementationOnce(() => new Promise((_, rej) => { rejectSecond = rej; }))
      .mockImplementationOnce(() => Promise.resolve({ files: [], totalCount: 0 }))
      .mockImplementationOnce(() => Promise.resolve({ files: [], totalFiles: 0, totalMatches: 0, durationMs: 5 }))
      .mockImplementationOnce(() => Promise.resolve({ files: [], totalCount: 0 }));

    const p1 = runRepoSearch();
    const p2 = runRepoSearch();
    const p3 = runRepoSearch();
    resolveFirst({ files: [{ path: 'stale.js', language: 'JavaScript', matchCount: 1, blocks: [] }], totalFiles: 1 });
    rejectSecond(new Error('stale error'));
    await Promise.all([p1, p2, p3]);
    expect(document.getElementById('searchResultsBody').textContent).toContain('No code matches found.');
  });

  it('opens file context menu on right-click in both file search and code search results', async () => {
    const { initSearchHandlers, runRepoSearch, gitState } = await loadSearchModule(true);
    gitState.repoRoot = '/repo';
    initSearchHandlers();
    document.getElementById('repoSearchInput').value = 'foo';

    window.__TAURI__.core.invoke.mockImplementation(async (cmd) => {
      if (cmd === 'git_search_code') {
        return {
          files: [
            {
              path: 'src/app.js',
              language: 'JavaScript',
              matchCount: 1,
              blocks: [{ lines: [{ lineNumber: 1, text: 'foo', isMatch: true }] }],
            },
          ],
          totalFiles: 1,
          totalMatches: 1,
          durationMs: 2,
          truncated: false,
        };
      }
      return {
        files: [{ path: 'src/utils.js', language: 'JavaScript' }],
        totalCount: 1,
        durationMs: 1,
        truncated: false,
      };
    });

    await runRepoSearch();

    // Right-click on code search file header
    const codeHeader = document.querySelector('.search-file-card-header[data-toggle-file]');
    expect(codeHeader).not.toBeNull();
    codeHeader.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 42, clientY: 84 }));
    expect(openFilePathContextMenuMock).toHaveBeenCalledWith(42, 84, 'src/app.js');

    // Switch to Files mode and right-click on a file row
    document.querySelector('[data-search-mode="files"]').click();
    const fileRow = document.querySelector('.search-file-row[data-path]');
    expect(fileRow).not.toBeNull();
    fileRow.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 100, clientY: 200 }));
    expect(openFilePathContextMenuMock).toHaveBeenCalledWith(100, 200, 'src/utils.js');
  });

  it('ignores context menu on search results without a file target', async () => {
    const { runRepoSearch } = await import('../js/search.js');
    const { el } = await import('../js/dom.js');
    openFilePathContextMenuMock.mockClear();
    el.searchResultsBody.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    expect(openFilePathContextMenuMock).not.toHaveBeenCalled();
    expect(runRepoSearch).toBeTypeOf('function');
  });

  it('applies syntax highlighting to code search results alongside match highlights', async () => {
    const { initSearchHandlers, runRepoSearch, gitState } = await loadSearchModule(true);
    gitState.repoRoot = '/repo';
    initSearchHandlers();
    document.getElementById('repoSearchInput').value = 'fn main';

    window.__TAURI__.core.invoke.mockImplementation(async (cmd) => {
      if (cmd === 'git_search_code') {
        return {
          files: [
            {
              path: 'src/main.rs',
              language: 'Rust',
              matchCount: 1,
              blocks: [
                {
                  lines: [
                    { lineNumber: 1, text: 'fn main() {', isMatch: true },
                    { lineNumber: 2, text: '  let x = 42;', isMatch: false },
                  ],
                },
              ],
            },
          ],
          totalFiles: 1,
          totalMatches: 1,
          durationMs: 1,
          truncated: false,
        };
      }
      return { files: [], totalCount: 0 };
    });

    await runRepoSearch();

    const html = document.getElementById('searchResultsBody').innerHTML;
    // Match spanning across keyword (`fn`), space, and function (`main`) preserves both syntax and match highlights
    expect(html).toContain('<span class="syn-keyword"><mark class="search-match">fn</mark></span>');
    expect(html).toContain('<span class="syn-function"><mark class="search-match">main</mark></span>');
    // Non-match context line also gets syntax highlighting
    expect(html).toContain('<span class="syn-keyword">let</span>');
    expect(html).toContain('<span class="syn-number">42</span>');
  });
});
