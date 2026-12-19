import { describe, it, expect, vi, beforeEach } from 'vitest';

function createCloneDom() {
  document.body.innerHTML = `
    <div id="cloneModal">
      <button data-clone-tab="github">GitHub</button>
      <button data-clone-tab="url">URL</button>
      <select id="cloneAccountSelect"></select>
      <div id="cloneTabGithub"></div>
      <div id="cloneTabUrl"></div>
      <input id="cloneRepoSearch" />
      <div id="cloneGithubRepoList"></div>
      <input id="cloneUrlInput" />
      <input id="cloneParentDirInput" />
      <input id="cloneFolderNameInput" />
      <div id="cloneStatusText"></div>
    </div>
  `;
}

describe('clone', () => {
  beforeEach(() => {
    vi.resetModules();
    createCloneDom();
  });

  it('opens modal without accounts in URL mode and handles get_default_clone_dir error', async () => {
    window.__TAURI__.core.invoke.mockRejectedValueOnce(new Error('no dir'));
    const { appState, gitState } = await import('../js/state.js');
    const { el } = await import('../js/dom.js');
    const { openCloneModal, closeCloneModal } = await import('../js/clone.js');

    appState.accounts = [];
    await openCloneModal();

    expect(gitState.cloneModal.open).toBe(true);
    expect(gitState.cloneModal.mode).toBe('url');
    expect(el.cloneModal.classList.contains('open')).toBe(true);
    expect(el.cloneTabUrl.style.display).toBe('flex');
    expect(el.cloneTabGithub.style.display).toBe('none');
    expect(el.cloneAccountSelect.options.length).toBe(1);

    closeCloneModal();
    expect(gitState.cloneModal.open).toBe(false);
    expect(el.cloneModal.classList.contains('open')).toBe(false);
  });

  it('opens modal with accounts, loads repos, filters, selects, and handles errors/stale loads', async () => {
    const { appState, gitState } = await import('../js/state.js');
    const { el } = await import('../js/dom.js');
    const {
      openCloneModal,
      closeCloneModal,
      loadCloneGithubRepos,
      renderCloneGithubRepoList,
    } = await import('../js/clone.js');

    appState.accounts = [
      { id: 'a1', login: 'alice', host: 'github.com' },
      { id: 'a2', login: 'bob', host: 'ghe.local' },
    ];
    appState.defaultAccountId = 'a2';

    const repos = [
      {
        id: 1,
        name: 'alpha',
        fullName: 'bob/alpha',
        description: 'Alpha desc',
        defaultBranch: 'main',
        private: true,
        language: 'Rust',
        cloneUrl: 'https://ghe.local/bob/alpha.git',
      },
      {
        id: 2,
        name: 'beta',
        fullName: 'bob/beta',
        description: '',
        defaultBranch: 'develop',
        private: false,
        language: '',
        cloneUrl: 'https://ghe.local/bob/beta.git',
      },
    ];

    window.__TAURI__.core.invoke
      .mockResolvedValueOnce('/Users/test/Code')
      .mockResolvedValueOnce(repos);

    await openCloneModal();
    expect(el.cloneParentDirInput.value).toBe('/Users/test/Code');
    expect(el.cloneAccountSelect.value).toBe('a2');
    expect(gitState.cloneModal.mode).toBe('github');

    const rows = el.cloneGithubRepoList.querySelectorAll('.ghd-branch-row');
    expect(rows.length).toBe(2);
    expect(rows[0].textContent).toContain('🔒');
    expect(rows[0].textContent).toContain('Rust');
    expect(rows[1].textContent).toContain('📘');
    expect(rows[1].querySelector('.ghd-branch-meta').textContent).toBe('develop');

    // Click first row then second row
    rows[0].click();
    expect(gitState.cloneModal.selectedRepo.id).toBe(1);
    expect(el.cloneUrlInput.value).toBe('https://ghe.local/bob/alpha.git');
    expect(el.cloneFolderNameInput.value).toBe('alpha');
    expect(rows[0].classList.contains('selected')).toBe(true);

    rows[1].click();
    expect(rows[0].classList.contains('selected')).toBe(false);
    expect(rows[1].classList.contains('selected')).toBe(true);

    // Re-render with empty search preserves selected class on row 1
    el.cloneRepoSearch.value = '';
    renderCloneGithubRepoList();
    expect(el.cloneGithubRepoList.querySelectorAll('.ghd-branch-row')[1].classList.contains('selected')).toBe(true);

    // Re-render filters by query
    el.cloneRepoSearch.value = 'alpha desc';
    renderCloneGithubRepoList();
    expect(el.cloneGithubRepoList.querySelectorAll('.ghd-branch-row').length).toBe(1);

    el.cloneRepoSearch.value = 'no-match-xyz';
    renderCloneGithubRepoList();
    expect(el.cloneGithubRepoList.textContent).toContain('No matching repositories found.');

    // Null remoteRepos fallback
    gitState.cloneModal.remoteRepos = null;
    renderCloneGithubRepoList();
    expect(el.cloneGithubRepoList.textContent).toContain('No matching repositories found.');

    // Re-open modal when cloneParentDirInput already has a value (skips get_default_clone_dir)
    window.__TAURI__.core.invoke.mockResolvedValueOnce(repos);
    await openCloneModal();
    expect(el.cloneParentDirInput.value).toBe('/Users/test/Code');

    // No account selected
    el.cloneAccountSelect.value = '';
    await loadCloneGithubRepos();
    expect(el.cloneGithubRepoList.textContent).toContain('Select or sign in to a GitHub account');

    // Null repos response
    el.cloneAccountSelect.value = 'a1';
    window.__TAURI__.core.invoke.mockResolvedValueOnce(null);
    await loadCloneGithubRepos();
    expect(gitState.cloneModal.remoteRepos).toEqual([]);

    // Error response
    window.__TAURI__.core.invoke.mockRejectedValueOnce(new Error('API rate limit'));
    await loadCloneGithubRepos();
    expect(el.cloneGithubRepoList.textContent).toContain('API rate limit');

    // Stale success & stale error when modal closes mid-flight
    let resStale;
    window.__TAURI__.core.invoke.mockImplementationOnce(() => new Promise((r) => { resStale = r; }));
    const pStale = loadCloneGithubRepos();
    closeCloneModal();
    resStale(repos);
    await pStale;
    expect(gitState.cloneModal.remoteRepos).toEqual([]);

    gitState.cloneModal.open = true;
    let rejStale;
    window.__TAURI__.core.invoke.mockImplementationOnce(() => new Promise((_r, rej) => { rejStale = rej; }));
    const pStaleErr = loadCloneGithubRepos();
    closeCloneModal();
    rejStale(new Error('late error'));
    await pStaleErr;
  });
});
