import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../js/clone.js', () => ({
  openCloneModal: vi.fn(async () => {}),
  setCloneMode: vi.fn(),
}));

function setupExploreDom() {
  document.body.className = '';
  document.body.innerHTML = `
    <div id="repoAddMenu" style="display:block"></div>
    <button id="openGhExploreBtn"></button>
    <button id="openGhExploreMenuBtn"></button>
    <div id="ghExploreModal">
      <div class="inner">
        <button id="ghExploreCloseBtn"></button>
        <form id="ghExploreForm">
          <input id="ghExploreQuery" value="" />
          <input id="ghExploreAuthor" value="" />
          <input id="ghExploreTopic" value="" />
          <input id="ghExploreLanguage" value="" />
          <input id="ghExploreFilename" value="" />
          <input id="ghExploreMinStars" value="" />
          <select id="ghExploreSort"><option value="stars">Stars</option><option value="updated">Updated</option></select>
          <input id="ghExploreHasReleases" type="checkbox" />
          <select id="ghExploreInstallerExt" disabled><option value="any">Any</option><option value=".dmg">DMG</option></select>
          <select id="ghExplorePerPage"><option value="10">10</option><option value="25">25</option></select>
          <button id="ghExploreSearchBtn" type="submit">Search</button>
        </form>
        <div id="ghExploreStatus"></div>
        <div id="ghExploreResults"></div>
        <div id="ghExploreReleasePanel" style="display:none"></div>
        <div id="ghExplorePagination" style="display:none">
          <button id="ghExplorePrevBtn">Prev</button>
          <span id="ghExplorePageInfo"></span>
          <button id="ghExploreNextBtn">Next</button>
        </div>
      </div>
    </div>
    <input id="cloneUrlInput" />
  `;
}

async function loadExploreModule(domMode = 'full') {
  vi.resetModules();
  if (domMode === 'full') {
    setupExploreDom();
  } else if (domMode === 'minimal') {
    document.body.className = '';
    document.body.innerHTML = `
      <div id="ghExploreModal"></div>
      <input id="ghExploreHasReleases" type="checkbox" />
      <button id="ghExploreSearchBtn"></button>
      <div id="ghExploreResults"></div>
    `;
  } else {
    document.body.className = '';
    document.body.innerHTML = '';
  }
  const stateMod = await import('../js/state.js');
  const cloneMod = await import('../js/clone.js');
  const exploreMod = await import('../js/gh-explore.js');
  return { ...exploreMod, appState: stateMod.appState, cloneMod };
}

describe('gh-explore.js', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('handles missing DOM elements gracefully', async () => {
    const { openGhExploreModal, openExploreStandalone, closeGhExploreModal } = await loadExploreModule('empty');
    window.__TAURI__.core.invoke.mockRejectedValueOnce(new Error('no window'));
    await openGhExploreModal();
    openExploreStandalone();
    closeGhExploreModal();

    // Minimal DOM: modal + searchBtn + results, missing optional elements
    const mod2 = await loadExploreModule('minimal');
    document.getElementById('ghExploreHasReleases').checked = true;
    document.getElementById('ghExploreHasReleases').dispatchEvent(new Event('change'));
    window.__TAURI__.core.invoke
      .mockRejectedValueOnce(new Error('no window'))
      .mockResolvedValueOnce({ items: [], total_count: 0 });
    await mod2.openGhExploreModal();
    await vi.waitFor(() => {
      expect(document.getElementById('ghExploreResults').textContent).toContain('No repositories matched');
    });
    // Second call to openExploreStandalone skips initial load
    mod2.openExploreStandalone();

    // Error path without statusEl/paginationEl
    const mod3 = await loadExploreModule('minimal');
    window.__TAURI__.core.invoke.mockRejectedValueOnce(new Error('search fail'));
    mod3.openExploreStandalone();
    await vi.waitFor(() => {
      expect(document.getElementById('ghExploreResults').textContent).toContain('search fail');
    });

    // Missing searchBtn/resultsEl in runSearch
    vi.resetModules();
    document.body.innerHTML = `<div id="ghExploreModal"></div>`;
    const mod4 = await import('../js/gh-explore.js');
    mod4.openExploreStandalone();
  });

  it('opens explore window or falls back to modal, and closes modal', async () => {
    const { openGhExploreModal, openExploreStandalone, closeGhExploreModal } = await loadExploreModule('full');

    // Success opening standalone window
    window.__TAURI__.core.invoke.mockResolvedValueOnce(undefined);
    await openGhExploreModal();
    expect(document.getElementById('repoAddMenu').style.display).toBe('none');
    expect(document.getElementById('ghExploreModal').classList.contains('open')).toBe(false);

    // Fallback to modal when open_explore_window fails
    window.__TAURI__.core.invoke
      .mockRejectedValueOnce(new Error('cannot open'))
      .mockResolvedValueOnce({ items: [], total_count: 0 });
    await openGhExploreModal();
    expect(document.getElementById('ghExploreModal').classList.contains('open')).toBe(true);
    await vi.waitFor(() => {
      expect(document.getElementById('ghExploreStatus').textContent).toBe('0 of 0 results');
    });

    // Second fallback call does not re-run initial load
    window.__TAURI__.core.invoke.mockRejectedValueOnce(new Error('cannot open'));
    await openGhExploreModal();

    // Backdrop click closes modal; inner click does not
    document.querySelector('#ghExploreModal .inner').click();
    expect(document.getElementById('ghExploreModal').classList.contains('open')).toBe(true);
    document.getElementById('ghExploreModal').click();
    expect(document.getElementById('ghExploreModal').classList.contains('open')).toBe(false);

    // openExploreStandalone hides closeBtn
    openExploreStandalone();
    expect(document.getElementById('ghExploreCloseBtn').style.display).toBe('none');
    closeGhExploreModal();
    expect(document.getElementById('ghExploreModal').classList.contains('open')).toBe(false);
  });

  it('runs search with filters, formats stars/bytes, handles releases, clone, open URL, and pagination', async () => {
    const { appState, cloneMod } = await loadExploreModule('full');
    appState.defaultAccountId = 'acc-1';

    const repo1 = {
      full_name: 'octo/hello',
      owner: 'octo',
      name: 'hello',
      html_url: 'https://github.com/octo/hello',
      clone_url: 'https://github.com/octo/hello.git',
      stargazers_count: 1500,
      forks_count: 42,
      language: 'Rust',
      description: 'A cool repo',
      topics: ['rust', 'git'],
      latest_release: {
        name: 'v1.0',
        tag_name: 'v1.0.0',
        assets: [
          { name: 'app.dmg', size: 1536, browser_download_url: 'https://example.com/app.dmg' },
          { name: 'tiny.bin', size: 500, browser_download_url: 'https://example.com/tiny.bin' },
          { name: 'big.tar', size: 20 * 1024 * 1024, browser_download_url: '' },
          { name: 'empty.txt', size: 0, browser_download_url: 'https://example.com/empty.txt' },
        ],
      },
    };
    const repo2 = {
      full_name: 'octo/plain',
      owner: 'octo',
      name: 'plain',
      html_url: '',
      clone_url: '',
      stargazers_count: NaN,
      forks_count: 0,
      language: null,
      description: null,
      topics: null,
      latest_release: null,
    };

    // Set form filters
    document.getElementById('ghExploreQuery').value = 'hello';
    document.getElementById('ghExploreAuthor').value = 'octo';
    document.getElementById('ghExploreTopic').value = 'rust';
    document.getElementById('ghExploreLanguage').value = 'Rust';
    document.getElementById('ghExploreFilename').value = 'Cargo.toml';
    document.getElementById('ghExploreMinStars').value = '10';
    const hasRel = document.getElementById('ghExploreHasReleases');
    hasRel.checked = true;
    hasRel.dispatchEvent(new Event('change'));
    expect(document.getElementById('ghExploreInstallerExt').disabled).toBe(false);
    document.getElementById('ghExploreInstallerExt').value = '.dmg';

    window.__TAURI__.core.invoke.mockResolvedValueOnce({
      items: [repo1, repo2],
      total_count: 25,
    });

    document.getElementById('ghExploreForm').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await vi.waitFor(() => {
      expect(document.getElementById('ghExploreStatus').textContent).toBe('Showing 1–2 of 25 results');
    });

    expect(document.getElementById('ghExploreResults').textContent).toContain('★ 1.5k');
    expect(document.getElementById('ghExploreResults').textContent).toContain('★ 0');
    expect(document.getElementById('ghExploreResults').textContent).toContain('⑂ 42');

    // Open URL success and error, plus empty URL
    window.__TAURI__.opener.openUrl.mockResolvedValueOnce(undefined);
    document.querySelector('[data-open-url="https://github.com/octo/hello"]').click();
    await vi.waitFor(() => {
      expect(window.__TAURI__.opener.openUrl).toHaveBeenCalledWith('https://github.com/octo/hello');
    });
    window.__TAURI__.opener.openUrl.mockRejectedValueOnce(new Error('open err'));
    document.querySelector('[data-open-url="https://github.com/octo/hello"]').click();
    await vi.waitFor(() => {
      expect(window.__TAURI__.opener.openUrl).toHaveBeenCalledTimes(2);
    });
    // Empty data-open-url button
    document.querySelector('[data-open-url=""]').click();

    // Clone URL: non-standalone closes modal and sets cloneUrlInput
    document.getElementById('ghExploreModal').classList.add('open');
    document.querySelector('[data-clone-url="https://github.com/octo/hello.git"]').click();
    await vi.waitFor(() => {
      expect(cloneMod.openCloneModal).toHaveBeenCalled();
    });
    expect(cloneMod.setCloneMode).toHaveBeenCalledWith('url');
    expect(document.getElementById('cloneUrlInput').value).toBe('https://github.com/octo/hello.git');
    expect(document.getElementById('ghExploreModal').classList.contains('open')).toBe(false);

    // Clone URL: standalone window does NOT close modal, and missing cloneUrlInput is handled
    document.body.classList.add('explore-standalone-window');
    document.getElementById('ghExploreModal').classList.add('open');
    document.getElementById('cloneUrlInput').remove();
    document.querySelector('[data-clone-url="https://github.com/octo/hello.git"]').click();
    await vi.waitFor(() => {
      expect(cloneMod.openCloneModal).toHaveBeenCalledTimes(2);
    });
    expect(document.getElementById('ghExploreModal').classList.contains('open')).toBe(true);
    // Empty clone URL does nothing
    document.querySelector('[data-clone-url=""]').click();

    // Releases for repo1 (has latest_release with assets)
    window.__TAURI__.core.invoke.mockResolvedValueOnce([
      repo1.latest_release,
      { name: '', tag_name: 'v0.9.0', assets: [] },
    ]);
    document.querySelector('[data-releases-repo="octo/hello"]').click();
    await vi.waitFor(() => {
      expect(document.getElementById('ghExploreReleasePanel').textContent).toContain('No binary assets');
    });
    expect(document.getElementById('ghExploreReleasePanel').textContent).toContain('1.5 KB');
    expect(document.getElementById('ghExploreReleasePanel').textContent).toContain('500 B');
    expect(document.getElementById('ghExploreReleasePanel').textContent).toContain('20 MB');
    expect(document.getElementById('ghExploreReleasePanel').textContent).toContain('0 B');

    // Download asset success, error, and empty url
    window.__TAURI__.opener.openUrl.mockResolvedValueOnce(undefined);
    document.querySelector('[data-download-url="https://example.com/app.dmg"]').click();
    await vi.waitFor(() => {
      expect(window.__TAURI__.opener.openUrl).toHaveBeenCalledWith('https://example.com/app.dmg');
    });
    window.__TAURI__.opener.openUrl.mockRejectedValueOnce(new Error('dl err'));
    document.querySelector('[data-download-url="https://example.com/tiny.bin"]').click();
    await vi.waitFor(() => {
      expect(window.__TAURI__.opener.openUrl).toHaveBeenCalledWith('https://example.com/tiny.bin');
    });
    document.querySelector('[data-download-url=""]').click();

    // Close releases panel
    document.getElementById('ghExploreCloseReleasesBtn').click();
    expect(document.getElementById('ghExploreReleasePanel').style.display).toBe('none');

    // Releases for repo2 (no latest_release -> loading state -> empty releases)
    window.__TAURI__.core.invoke.mockResolvedValueOnce([]);
    document.querySelector('[data-releases-repo="octo/plain"]').click();
    await vi.waitFor(() => {
      expect(document.getElementById('ghExploreReleasePanel').textContent).toContain('No releases found');
    });

    // Releases error
    window.__TAURI__.core.invoke.mockRejectedValueOnce(new Error('rate limit'));
    document.querySelector('[data-releases-repo="octo/plain"]').click();
    await vi.waitFor(() => {
      expect(document.getElementById('ghExploreReleasePanel').textContent).toContain('rate limit');
    });

    // Stale release resolution & rejection (selectedFullName changes before resolve/reject)
    let resolveRel;
    let rejectRel;
    window.__TAURI__.core.invoke
      .mockImplementationOnce(() => new Promise((r) => { resolveRel = r; }))
      .mockImplementationOnce(() => new Promise((_, rej) => { rejectRel = rej; }))
      .mockResolvedValueOnce([]);
    document.querySelector('[data-releases-repo="octo/plain"]').click();
    document.querySelector('[data-releases-repo="octo/hello"]').click();
    resolveRel([]);
    await Promise.resolve();
    document.querySelector('[data-releases-repo="octo/plain"]').click();
    rejectRel(new Error('stale'));
    await Promise.resolve();
    await vi.waitFor(() => {
      expect(document.getElementById('ghExploreReleasePanel').textContent).toContain('No releases found');
    });

    // Missing repo in data-releases-repo
    const relBtn = document.querySelector('[data-releases-repo="octo/plain"]');
    relBtn.setAttribute('data-releases-repo', 'missing/repo');
    relBtn.click();

    // Pagination: prevBtn on page 1 does nothing; nextBtn goes to page 2; prevBtn goes back to page 1
    document.getElementById('ghExplorePrevBtn').disabled = false;
    document.getElementById('ghExplorePrevBtn').click();

    window.__TAURI__.core.invoke.mockResolvedValueOnce({ items: [repo1], total_count: 25 });
    document.getElementById('ghExploreNextBtn').disabled = false;
    document.getElementById('ghExploreNextBtn').click();
    await vi.waitFor(() => {
      expect(document.getElementById('ghExplorePageInfo').textContent).toContain('Page 2');
    });

    window.__TAURI__.core.invoke.mockResolvedValueOnce({ items: [repo1], total_count: 25 });
    document.getElementById('ghExplorePrevBtn').click();
    await vi.waitFor(() => {
      expect(document.getElementById('ghExplorePageInfo').textContent).toContain('Page 1');
    });

    // perPageSelect change with invalid numeric value (falls back to 10)
    window.__TAURI__.core.invoke.mockResolvedValueOnce({ items: null, total_count: null });
    const perPageSel = document.getElementById('ghExplorePerPage');
    const badOpt = document.createElement('option');
    badOpt.value = 'abc';
    perPageSel.appendChild(badOpt);
    perPageSel.value = 'abc';
    perPageSel.dispatchEvent(new Event('change'));
    await vi.waitFor(() => {
      expect(document.getElementById('ghExplorePagination').style.display).toBe('none');
    });

    // Search error with statusEl & paginationEl
    window.__TAURI__.core.invoke.mockRejectedValueOnce(new Error('network error'));
    document.getElementById('ghExploreForm').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await vi.waitFor(() => {
      expect(document.getElementById('ghExploreStatus').textContent).toBe('Search failed');
    });
  });

  it('handles renderReleasePanel when releasePanelEl is missing', async () => {
    vi.resetModules();
    document.body.innerHTML = `
      <div id="ghExploreModal"></div>
      <button id="ghExploreSearchBtn"></button>
      <div id="ghExploreResults"></div>
    `;
    const exploreMod = await import('../js/gh-explore.js');
    window.__TAURI__.core.invoke
      .mockResolvedValueOnce({
        items: [{ full_name: 'a/b', owner: 'a', name: 'b', html_url: '', clone_url: '', stargazers_count: 1, forks_count: 1 }],
        total_count: 1,
      })
      .mockResolvedValueOnce([]);
    exploreMod.openExploreStandalone();
    await vi.waitFor(() => {
      expect(document.querySelector('[data-releases-repo="a/b"]')).not.toBeNull();
    });
    document.querySelector('[data-releases-repo="a/b"]').click();
    await vi.waitFor(() => {
      expect(window.__TAURI__.core.invoke).toHaveBeenCalledWith('github_get_repo_releases', expect.any(Object));
    });
  });
});
