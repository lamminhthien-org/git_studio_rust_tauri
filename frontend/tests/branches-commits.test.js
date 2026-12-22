import { describe, it, expect, vi, beforeEach } from 'vitest';

const historyActionsMock = {
  handleCheckoutCommit: vi.fn(),
  handleCommitRowClick: vi.fn(),
  handleRevertSelectedCommits: vi.fn(),
  handleUndoCommit: vi.fn(),
  openAmendCommitModal: vi.fn(),
  openCreateBranchFromCommitModal: vi.fn(),
  openCreateTagModal: vi.fn(),
  openResetToCommitModal: vi.fn(),
  openSquashSelectedModal: vi.fn(),
  selectCommit: vi.fn(),
};
const openCherryPickModalMock = vi.fn();
const getConfiguredExternalEditorMock = vi.fn(() => ({ app: 'vscode', label: 'VS Code' }));

vi.mock('../js/history-actions.js', () => historyActionsMock);
vi.mock('../js/cherry-pick.js', () => ({
  openCherryPickModal: (...args) => openCherryPickModalMock(...args),
}));
vi.mock('../js/settings-modal.js', () => ({
  getConfiguredExternalEditor: (...args) => getConfiguredExternalEditorMock(...args),
}));

function createDom() {
  document.body.innerHTML = `
    <select id="gitBranchSelect"></select>
    <select id="gitNewBranchBase"></select>
    <select id="gitRebaseTargetSelect"></select>
    <select id="gitHistoryBranchSelect"></select>
    <button id="gitRenameBranchBtn"></button>
    <button id="gitDeleteBranchBtn"></button>
    <div id="gitCommitSelectionBar">
      <span id="gitCommitSelectionLabel"></span>
      <button id="gitSelectionCherryPickBtn"></button>
    </div>
    <div id="gitCommitsList"></div>
    <div id="gitCommitContextMenu"></div>
    <div id="toast"></div>
  `;
}

describe('branches-commits', () => {
  beforeEach(() => {
    vi.resetModules();
    Object.values(historyActionsMock).forEach((fn) => fn.mockReset());
    openCherryPickModalMock.mockReset();
    getConfiguredExternalEditorMock.mockReset().mockReturnValue({ app: 'vscode', label: 'VS Code' });
    createDom();
  });

  it('refreshes git branches for normal, single-branch, and detached HEAD states', async () => {
    const { gitState } = await import('../js/state.js');
    const { el } = await import('../js/dom.js');
    const { refreshGitBranches } = await import('../js/branches-commits.js');

    gitState.repoRoot = '/repo';

    // Multiple local branches + remote branches
    window.__TAURI__.core.invoke.mockResolvedValueOnce({
      current: 'main',
      local: [
        { name: 'main', current: true },
        { name: 'dev', current: false },
      ],
      remote: [{ name: 'origin/main' }],
    });
    await refreshGitBranches();
    expect(el.branchSelect.querySelectorAll('option').length).toBe(3);
    expect(el.branchSelect.querySelector('optgroup')?.label).toBe('Remote');
    expect(el.renameBranchBtn.disabled).toBe(false);
    expect(el.deleteBranchBtn.disabled).toBe(false);
    expect(el.deleteBranchBtn.title).toContain('Delete current branch "main"');

    // Single local branch, no remote
    window.__TAURI__.core.invoke.mockResolvedValueOnce({
      current: 'main',
      local: [{ name: 'main', current: true }],
      remote: [],
    });
    await refreshGitBranches();
    expect(el.deleteBranchBtn.disabled).toBe(true);
    expect(el.deleteBranchBtn.title).toContain('only local branch');

    // Detached HEAD, missing local/remote arrays
    window.__TAURI__.core.invoke.mockResolvedValueOnce({
      current: '',
    });
    await refreshGitBranches();
    expect(el.renameBranchBtn.disabled).toBe(true);
    expect(el.renameBranchBtn.title).toContain('detached HEAD');
    expect(el.deleteBranchBtn.disabled).toBe(true);
    expect(el.deleteBranchBtn.title).toContain('detached HEAD');
  });

  it('builds GitHub URLs for commits, branches, and files across remote formats', async () => {
    const { gitState } = await import('../js/state.js');
    const {
      buildGitHubCommitUrl,
      buildGitHubBranchUrl,
      buildGitHubFileUrl,
      isBranchPublished,
      joinRepoPath,
    } = await import('../js/branches-commits.js');

    // Empty / missing remotes
    expect(buildGitHubCommitUrl('', [])).toBeNull();
    expect(buildGitHubCommitUrl('abc', [])).toBeNull();
    expect(buildGitHubCommitUrl('abc')).toBeNull();
    expect(buildGitHubCommitUrl('abc', [{ name: 'origin', url: '' }])).toBeNull();
    expect(buildGitHubCommitUrl('abc', [{ name: 'origin', url: 'file:///local/path' }])).toBeNull();
    expect(buildGitHubCommitUrl('abc', [{ name: 'origin', url: 'https://github.com/noslash' }])).toBeNull();

    // SSH, ssh://, https://, and fallback to first remote when no origin
    expect(buildGitHubCommitUrl('abc', [{ name: 'origin', url: 'git@github.com:org/repo.git' }]))
      .toBe('https://github.com/org/repo/commit/abc');
    expect(buildGitHubCommitUrl('abc', [{ name: 'upstream', url: 'ssh://git@github.com/org/repo.git' }]))
      .toBe('https://github.com/org/repo/commit/abc');
    expect(buildGitHubCommitUrl('abc', [{ name: '', url: 'https://user@github.com/org/repo' }]))
      .toBe('https://github.com/org/repo/commit/abc');

    // Uses gitState.credentials.remotes when remotes arg omitted
    gitState.credentials = { remotes: [{ name: 'origin', url: 'https://github.com/org/repo.git' }] };
    expect(buildGitHubBranchUrl('')).toBeNull();
    expect(buildGitHubBranchUrl('main', [])).toBeNull();
    expect(buildGitHubBranchUrl('origin/feat/a b')).toBe('https://github.com/org/repo/tree/feat/a%20b');
    expect(buildGitHubBranchUrl('origin/')).toBeNull();
    expect(buildGitHubBranchUrl('dev')).toBe('https://github.com/org/repo/tree/dev');

    // File URLs
    expect(buildGitHubFileUrl('')).toBeNull();
    expect(buildGitHubFileUrl('src/a.js', 'main', [])).toBeNull();
    expect(buildGitHubFileUrl('/src/a b.js', '///')).toBeNull();
    expect(buildGitHubFileUrl('src/a.js')).toBe('https://github.com/org/repo/blob/HEAD/src/a.js');
    gitState.branches = { current: 'main' };
    expect(buildGitHubFileUrl('src/a.js')).toBe('https://github.com/org/repo/blob/main/src/a.js');

    // joinRepoPath
    gitState.repoRoot = '';
    expect(joinRepoPath('a.txt')).toBe('/a.txt');

    // isBranchPublished
    expect(isBranchPublished('')).toBe(false);
    expect(
      isBranchPublished(
        'feat/local-only',
        { local: [{ name: 'feat/local-only', upstream: '' }], remote: [] },
        { branch: 'feat/local-only', upstream: '' }
      )
    ).toBe(false);
    expect(
      isBranchPublished(
        'main',
        { local: [{ name: 'main', upstream: 'origin/main' }], remote: [] },
        null
      )
    ).toBe(true);
    expect(
      isBranchPublished(
        'feat/status-upstream',
        { local: [{ name: 'feat/status-upstream', upstream: '' }], remote: [] },
        { branch: 'feat/status-upstream', upstream: 'origin/feat/status-upstream' }
      )
    ).toBe(true);
    expect(
      isBranchPublished(
        'origin/release',
        { local: [], remote: [{ name: 'origin/release' }] },
        null
      )
    ).toBe(true);
    gitState.repoRoot = '/repo///';
    expect(joinRepoPath('a.txt')).toBe('/repo/a.txt');
  });

  it('copies text with clipboard API and falls back to execCommand', async () => {
    const { copyWithToast } = await import('../js/branches-commits.js');

    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    await copyWithToast('hello', 'Copied!');
    expect(writeText).toHaveBeenCalledWith('hello');

    // Clipboard rejects -> fallback
    writeText.mockRejectedValueOnce(new Error('denied'));
    document.execCommand = vi.fn(() => true);
    await copyWithToast('fallback', 'Copied fallback');
    expect(document.execCommand).toHaveBeenCalledWith('copy');

    // No clipboard API -> fallback
    Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true });
    await copyWithToast('fallback2', 'Copied fallback2');
    expect(document.execCommand).toHaveBeenCalledTimes(2);
  });

  it('renders commits, updates selection, and handles row clicks and cherry-pick button', async () => {
    const { gitState } = await import('../js/state.js');
    const { el } = await import('../js/dom.js');
    const {
      renderCommitRows,
      updateCommitRowSelection,
      getSelectedCommitsChronological,
    } = await import('../js/branches-commits.js');

    // Empty commits
    gitState.commits = null;
    renderCommitRows();
    expect(el.commitsList.textContent).toContain('No commits found.');
    expect(el.commitSelectionBar.classList.contains('visible')).toBe(false);

    const commits = [
      { sha: 'aaa', shortSha: 'aaa', subject: 'First', author: 'Alice', relativeDate: '1m', refs: 'HEAD -> main, tag: v1.0, tag: v1.1', unpushed: true },
      { sha: 'bbb', shortSha: 'bbb', subject: 'Second', author: 'Bob', relativeDate: '2m', refs: 'tag: v0.9', unpushed: false },
      { sha: 'ccc', shortSha: 'ccc', subject: 'Third', author: 'Cara', relativeDate: '3m', refs: '', unpushed: false },
    ];
    gitState.commits = commits;
    gitState.selectedCommitSha = 'aaa';
    gitState.selectedCommitShas = ['aaa'];
    renderCommitRows();

    expect(el.commitSelectionBar.classList.contains('visible')).toBe(true);
    expect(el.commitSelectionLabel.textContent).toBe('1 commit selected');
    expect(el.selectionCherryPickBtn.textContent).toBe('🍒 Cherry-pick…');
    expect(el.commitsList.querySelectorAll('.git-commit-tag-pill').length).toBe(3);
    expect(el.commitsList.querySelectorAll('.git-commit-unpushed').length).toBe(1);

    // Extra child without data-sha is skipped in updateCommitRowSelection
    const spacer = document.createElement('div');
    el.commitsList.appendChild(spacer);
    gitState.selectedCommitShas = ['aaa', 'bbb'];
    updateCommitRowSelection();
    expect(el.commitSelectionLabel.textContent).toBe('2 commits selected');
    expect(el.selectionCherryPickBtn.textContent).toBe('🍒 Cherry-pick 2…');
    expect(getSelectedCommitsChronological().map((c) => c.sha)).toEqual(['bbb', 'aaa']);

    // Click non-row -> ignored
    spacer.click();
    expect(historyActionsMock.handleCommitRowClick).not.toHaveBeenCalled();

    // Click row with out-of-range idx -> ignored
    const ghostRow = document.createElement('div');
    ghostRow.className = 'git-item';
    ghostRow.dataset.commitIdx = '99';
    el.commitsList.appendChild(ghostRow);
    ghostRow.click();
    expect(historyActionsMock.handleCommitRowClick).not.toHaveBeenCalled();

    // Click normal row -> handleCommitRowClick
    const rows = el.commitsList.querySelectorAll('.git-item[data-commit-idx]');
    rows[1].click();
    expect(historyActionsMock.handleCommitRowClick).toHaveBeenCalledWith(commits[1], 1, expect.any(MouseEvent));

    // Click cherry-pick button on already-selected multi-commit row
    rows[0].querySelector('.cp-btn').click();
    expect(openCherryPickModalMock).toHaveBeenCalledWith([commits[1], commits[0]]);

    // Click cherry-pick button on unselected row -> selects single commit
    rows[2].querySelector('.cp-btn').click();
    expect(gitState.selectedCommitShas).toEqual(['ccc']);
    expect(openCherryPickModalMock).toHaveBeenLastCalledWith([commits[2]]);

    // Contextmenu on non-row and out-of-range row -> ignored
    spacer.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true }));
    ghostRow.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true }));
    expect(el.commitContextMenu.classList.contains('open')).toBe(false);
  });

  it('opens file path context menu and simple context menu actions', async () => {
    const { gitState } = await import('../js/state.js');
    const { el } = await import('../js/dom.js');
    const {
      openFilePathContextMenu,
      openSimpleContextMenu,
      closeCommitContextMenu,
    } = await import('../js/branches-commits.js');

    gitState.repoRoot = '/repo';
    gitState.credentials = { remotes: [{ name: 'origin', url: 'https://github.com/org/repo.git' }] };
    window.__TAURI__.core.invoke.mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: vi.fn().mockResolvedValue(undefined) },
      configurable: true,
    });

    openFilePathContextMenu(10, 20, 'old.js → src/new.js');
    expect(el.commitContextMenu.classList.contains('open')).toBe(true);
    const buttons = () => Array.from(el.commitContextMenu.querySelectorAll('button'));

    // Track File History in gitk
    buttons()[0].click();
    expect(window.__TAURI__.core.invoke).toHaveBeenCalledWith('open_in_gitk', { repoPath: '/repo', filePath: 'src/new.js' });

    // gitk guard: empty repoRoot is a no-op
    const gitkCalls = window.__TAURI__.core.invoke.mock.calls.length;
    openFilePathContextMenu(10, 20, 'src/new.js');
    gitState.repoRoot = '';
    buttons()[0].click();
    gitState.repoRoot = '/repo';
    expect(window.__TAURI__.core.invoke.mock.calls.length).toBe(gitkCalls);

    // gitk failure -> toast
    window.__TAURI__.core.invoke.mockRejectedValueOnce(new Error('no gitk'));
    openFilePathContextMenu(10, 20, 'src/new.js');
    buttons()[0].click();
    await new Promise((r) => setTimeout(r, 0));

    // Reveal in Finder (success)
    openFilePathContextMenu(10, 20, 'old.js → src/new.js');
    buttons()[1].click();
    expect(window.__TAURI__.core.invoke).toHaveBeenCalledWith('reveal_in_finder', { path: '/repo/src/new.js' });

    // Reveal in Finder (fallback to open_external, which also fails -> toast)
    window.__TAURI__.core.invoke
      .mockRejectedValueOnce(new Error('no finder'))
      .mockRejectedValueOnce(new Error('open failed'));
    openFilePathContextMenu(10, 20, 'src/new.js');
    buttons()[1].click();
    await new Promise((r) => setTimeout(r, 0));

    // Open in External Editor & Default Program & Copy & View on GitHub
    openFilePathContextMenu(10, 20, 'src/new.js');
    buttons()[2].click();
    expect(window.__TAURI__.core.invoke).toHaveBeenCalledWith('open_external', { app: 'vscode', repoPath: '/repo/src/new.js' });

    openFilePathContextMenu(10, 20, 'src/new.js');
    buttons()[3].click();
    expect(window.__TAURI__.core.invoke).toHaveBeenCalledWith('open_external', { app: 'default', repoPath: '/repo/src/new.js' });

    openFilePathContextMenu(10, 20, 'src/new.js');
    buttons()[4].click();
    openFilePathContextMenu(10, 20, 'src/new.js');
    buttons()[5].click();
    openFilePathContextMenu(10, 20, 'src/new.js');
    buttons()[6].click();
    expect(window.__TAURI__.opener.openUrl).toHaveBeenCalledWith('https://github.com/org/repo/blob/HEAD/src/new.js');

    // No GitHub remote & empty path -> disabled gitk & View on GitHub
    gitState.credentials = { remotes: [] };
    openFilePathContextMenu(10, 20, '');
    expect(buttons()[0].disabled).toBe(true);
    expect(buttons()[6].disabled).toBe(true);

    // Simple context menu without header, with danger & disabled items
    const onClick = vi.fn();
    openSimpleContextMenu(10, 20, '', [
      { label: 'Danger', danger: true, title: 'Careful', onClick },
      { sep: true },
      { label: 'Disabled', disabled: true, onClick },
    ]);
    expect(el.commitContextMenu.querySelector('.git-context-menu-header')).toBeNull();
    buttons()[0].click();
    expect(onClick).toHaveBeenCalledTimes(1);

    openSimpleContextMenu(10, 20, '', [{ label: 'Disabled', disabled: true, onClick }]);
    buttons()[0].onclick({ stopPropagation() {} });
    expect(onClick).toHaveBeenCalledTimes(1);

    closeCommitContextMenu();
    expect(el.commitContextMenu.classList.contains('open')).toBe(false);
  });

  it('opens commit context menu for single HEAD, non-HEAD, multi-contiguous, non-contiguous, and other-branch states', async () => {
    const { gitState } = await import('../js/state.js');
    const { el } = await import('../js/dom.js');
    const { renderCommitRows } = await import('../js/branches-commits.js');

    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: vi.fn().mockResolvedValue(undefined) },
      configurable: true,
    });

    const commits = [
      { sha: 'aaa', shortSha: 'aaa', subject: 'First', author: 'A', relativeDate: '1m', refs: 'tag: v1.0', unpushed: false },
      { sha: 'bbb', shortSha: 'bbb', subject: 'Second', author: 'B', relativeDate: '2m', refs: 'tag: v0.9, tag: v0.8', unpushed: false },
      { sha: 'ccc', shortSha: 'ccc', subject: 'Third', author: 'C', relativeDate: '3m', refs: '', unpushed: false },
    ];
    gitState.commits = commits;
    gitState.status = { oid: 'aaa', branch: 'main' };
    gitState.branches = { current: 'main' };
    gitState.credentials = { remotes: [{ name: 'origin', url: 'https://github.com/org/repo.git' }] };
    el.historyBranchSelect.innerHTML = '<option value="main" selected>main</option><option value="other">other</option>';
    renderCommitRows();

    const rows = () => el.commitsList.querySelectorAll('.git-item[data-commit-idx]');
    const menuButtons = () => Array.from(el.commitContextMenu.querySelectorAll('button'));
    const clickByText = (text) => {
      const btn = menuButtons().find((b) => b.textContent.includes(text));
      expect(btn).toBeTruthy();
      btn.click();
    };

    // 1. Right-click unselected HEAD commit (1 tag, GitHub remote present)
    rows()[0].dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 50, clientY: 60 }));
    expect(historyActionsMock.selectCommit).toHaveBeenCalledWith(commits[0]);
    clickByText('Amend Commit');
    expect(historyActionsMock.openAmendCommitModal).toHaveBeenCalledWith(commits[0]);

    rows()[0].dispatchEvent(new MouseEvent('contextmenu', { bubbles: true }));
    clickByText('Undo Commit');
    expect(historyActionsMock.handleUndoCommit).toHaveBeenCalledWith(commits[0]);

    rows()[0].dispatchEvent(new MouseEvent('contextmenu', { bubbles: true }));
    clickByText('Revert Changes');
    expect(historyActionsMock.handleRevertSelectedCommits).toHaveBeenCalledWith([commits[0]]);

    rows()[0].dispatchEvent(new MouseEvent('contextmenu', { bubbles: true }));
    clickByText('Cherry-pick');
    expect(openCherryPickModalMock).toHaveBeenCalledWith([commits[0]]);

    rows()[0].dispatchEvent(new MouseEvent('contextmenu', { bubbles: true }));
    clickByText('Create Branch');
    expect(historyActionsMock.openCreateBranchFromCommitModal).toHaveBeenCalledWith(commits[0]);

    rows()[0].dispatchEvent(new MouseEvent('contextmenu', { bubbles: true }));
    clickByText('Create Tag');
    expect(historyActionsMock.openCreateTagModal).toHaveBeenCalledWith(commits[0]);

    rows()[0].dispatchEvent(new MouseEvent('contextmenu', { bubbles: true }));
    clickByText('Checkout Commit');
    expect(historyActionsMock.handleCheckoutCommit).toHaveBeenCalledWith(commits[0]);

    rows()[0].dispatchEvent(new MouseEvent('contextmenu', { bubbles: true }));
    clickByText('Reset to Commit');
    expect(historyActionsMock.openResetToCommitModal).toHaveBeenCalledWith(commits[0]);

    rows()[0].dispatchEvent(new MouseEvent('contextmenu', { bubbles: true }));
    clickByText('Copy SHA');

    rows()[0].dispatchEvent(new MouseEvent('contextmenu', { bubbles: true }));
    clickByText('Copy Tag (v1.0)');

    rows()[0].dispatchEvent(new MouseEvent('contextmenu', { bubbles: true }));
    clickByText('View on GitHub');
    expect(window.__TAURI__.opener.openUrl).toHaveBeenCalledWith('https://github.com/org/repo/commit/aaa');

    // 2. Single commit with 2 tags & no GitHub remote
    gitState.credentials = { remotes: [] };
    rows()[1].dispatchEvent(new MouseEvent('contextmenu', { bubbles: true }));
    clickByText('Copy Tags (2)');

    // 3. Single commit with 0 tags, viewing another branch
    el.historyBranchSelect.value = 'other';
    rows()[2].dispatchEvent(new MouseEvent('contextmenu', { bubbles: true }));
    expect(menuButtons().find((b) => b.textContent.includes('Squash')).disabled).toBe(true);
    expect(menuButtons().find((b) => b.textContent.includes('Reset')).disabled).toBe(true);

    // 4. Multi contiguous commits on current branch
    el.historyBranchSelect.value = 'main';
    gitState.selectedCommitShas = ['aaa', 'bbb'];
    rows()[0].dispatchEvent(new MouseEvent('contextmenu', { bubbles: true }));
    clickByText('Squash 2 Commits');
    expect(historyActionsMock.openSquashSelectedModal).toHaveBeenCalledWith([commits[1], commits[0]]);

    rows()[0].dispatchEvent(new MouseEvent('contextmenu', { bubbles: true }));
    clickByText('Copy 2 SHAs');

    // 5. Multi non-contiguous commits
    gitState.selectedCommitShas = ['aaa', 'ccc'];
    rows()[0].dispatchEvent(new MouseEvent('contextmenu', { bubbles: true }));
    expect(menuButtons().find((b) => b.textContent.includes('Squash')).title).toContain('contiguous');

    // 6. Selected SHAs contain unknown SHA (indices.length < 2)
    gitState.selectedCommitShas = ['aaa', 'unknown'];
    rows()[0].dispatchEvent(new MouseEvent('contextmenu', { bubbles: true }));
    const squashBtn = menuButtons().find((b) => b.textContent.includes('Squash'));
    expect(squashBtn.disabled).toBe(true);
    squashBtn.onclick({ stopPropagation() {} }); // disabled branch on line 443

    // 7. isViewingCurrentBranch fallbacks: empty select value, missing branches -> status.branch, and both missing
    el.historyBranchSelect.innerHTML = '<option value="" selected></option><option value="main">main</option>';
    rows()[0].dispatchEvent(new MouseEvent('contextmenu', { bubbles: true }));
    el.historyBranchSelect.value = 'main';
    gitState.branches = null;
    rows()[0].dispatchEvent(new MouseEvent('contextmenu', { bubbles: true }));
    gitState.status = null;
    rows()[0].dispatchEvent(new MouseEvent('contextmenu', { bubbles: true }));

    // 8. openCommitContextMenu early return when count === 0 (selectCommit clears selection)
    gitState.selectedCommitShas = [];
    historyActionsMock.selectCommit.mockImplementationOnce(() => {
      gitState.selectedCommitShas = [];
    });
    rows()[0].dispatchEvent(new MouseEvent('contextmenu', { bubbles: true }));
  });
});
