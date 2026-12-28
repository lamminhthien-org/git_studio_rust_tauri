import { describe, it, expect, vi, beforeEach } from 'vitest';

const applyAppStateMock = vi.fn();
const hasOriginMock = vi.fn(() => true);
const openAccountsModalMock = vi.fn();
const renderUnifiedDiffMock = vi.fn();
const getMediaCategoryMock = vi.fn(() => null);
const renderMediaPreviewMock = vi.fn();
const openFilePathContextMenuMock = vi.fn();
const openSimpleContextMenuMock = vi.fn();
const joinRepoPathMock = vi.fn((rel) => '/repo/' + rel);
const copyWithToastMock = vi.fn();
const runRevertActionMock = vi.fn();
const openConflictModalMock = vi.fn();
const refreshGitStatusMock = vi.fn();
const runCherryPickActionMock = vi.fn();
const runRebaseActionMock = vi.fn();

vi.mock('../js/rail.js', () => ({ applyAppState: (...a) => applyAppStateMock(...a) }));
vi.mock('../js/repository.js', () => ({ hasOrigin: (...a) => hasOriginMock(...a) }));
vi.mock('../js/accounts.js', () => ({ openAccountsModal: (...a) => openAccountsModalMock(...a) }));
vi.mock('../js/diff.js', () => ({
  renderUnifiedDiff: (...a) => renderUnifiedDiffMock(...a),
  getMediaCategory: (...a) => getMediaCategoryMock(...a),
  renderMediaPreview: (...a) => renderMediaPreviewMock(...a),
}));
vi.mock('../js/branches-commits.js', () => ({
  openFilePathContextMenu: (...a) => openFilePathContextMenuMock(...a),
  openSimpleContextMenu: (...a) => openSimpleContextMenuMock(...a),
  joinRepoPath: (...a) => joinRepoPathMock(...a),
  copyWithToast: (...a) => copyWithToastMock(...a),
}));
vi.mock('../js/history-actions.js', () => ({ runRevertAction: (...a) => runRevertActionMock(...a) }));
vi.mock('../js/conflicts.js', () => ({ openConflictModal: (...a) => openConflictModalMock(...a) }));
vi.mock('../js/stashes-sync.js', () => ({
  refreshGitStatus: (...a) => refreshGitStatusMock(...a),
  runCherryPickAction: (...a) => runCherryPickActionMock(...a),
  runRebaseAction: (...a) => runRebaseActionMock(...a),
}));

function createDom() {
  document.body.innerHTML = `
    <div id="gitCredBar"></div>
    <div id="gitInProgressBar"></div>
    <button id="publishRepositoryBtn"></button>
    <button id="gitPushHeaderBtn"><span class="git-btn-label"></span></button>
    <button id="gitPushMenuBtn"></button>
    <button id="gitPublishBtn"></button>
    <button id="gitForcePushHeaderBtn"></button>
    <button id="gitForcePushBtn"></button>
    <button id="gitPullBtn"><span class="git-btn-label"></span></button>
    <span id="gitChangesCount"></span>
    <button id="gitChangesStashAllBtn"></button>
    <span id="filterCountIncluded"></span>
    <span id="filterCountExcluded"></span>
    <span id="filterCountAdded"></span>
    <span id="filterCountModified"></span>
    <span id="filterCountDeleted"></span>
    <button id="gitCommitBtn"></button>
    <input id="changesSelectAllCheckbox" type="checkbox" />
    <span id="changesSelectAllText"></span>
    <div id="gitChangesList"></div>
    <div id="gitChangesDiffHead"></div>
    <div id="gitChangesDiffBody"></div>
    <div id="toast"></div>
  `;
}

describe('changes', () => {
  beforeEach(() => {
    vi.resetModules();
    applyAppStateMock.mockReset();
    hasOriginMock.mockReset().mockReturnValue(true);
    openAccountsModalMock.mockReset();
    renderUnifiedDiffMock.mockReset();
    getMediaCategoryMock.mockReset().mockReturnValue(null);
    renderMediaPreviewMock.mockReset();
    openFilePathContextMenuMock.mockReset();
    runRevertActionMock.mockReset();
    openConflictModalMock.mockReset();
    refreshGitStatusMock.mockReset().mockResolvedValue(undefined);
    runCherryPickActionMock.mockReset();
    runRebaseActionMock.mockReset();
    createDom();
  });

  it('renders credentials banner, binds account, and syncs git identity', async () => {
    const { appState } = await import('../js/state.js');
    const { el } = await import('../js/dom.js');
    const { renderCredentialsBanner } = await import('../js/changes.js');

    // No active repo / no cred (called twice to hit memoized empty sig)
    renderCredentialsBanner(null);
    renderCredentialsBanner(null);
    expect(el.credBar.innerHTML).toBe('');

    appState.accounts = [{ id: 'a1', login: 'alice', host: 'github.com' }];
    appState.repositories = [{ id: 'r1', name: 'my-repo', path: '/repo', accountId: 'a1' }];
    appState.activeRepoId = 'r1';

    const credBound = {
      userName: 'Alice',
      userEmail: 'alice@example.com',
      boundAccount: { id: 'a1', login: 'alice' },
    };
    renderCredentialsBanner(credBound);
    // Same sig -> early return
    renderCredentialsBanner(credBound);
    expect(el.credBar.className).toBe('git-cred-bar ok');
    expect(document.getElementById('syncRepoIdentityBtn')).not.toBeNull();
    expect(el.credBar.textContent).toContain('git: Alice');
    expect(el.credBar.textContent).not.toContain('alice@example.com');

    // Change account binding (bind + unbind + error)
    const select = document.getElementById('repoAccountBindSelect');
    window.__TAURI__.core.invoke.mockResolvedValueOnce({ accounts: appState.accounts });
    select.value = 'a1';
    await select.onchange({ target: select });
    expect(applyAppStateMock).toHaveBeenCalledTimes(1);
    expect(refreshGitStatusMock).toHaveBeenCalledTimes(1);

    window.__TAURI__.core.invoke.mockResolvedValueOnce({ accounts: appState.accounts });
    select.value = '';
    await select.onchange({ target: select });

    window.__TAURI__.core.invoke.mockRejectedValueOnce(new Error('bind failed'));
    await select.onchange({ target: select });

    // Sync identity (success + error)
    const syncBtn = document.getElementById('syncRepoIdentityBtn');
    window.__TAURI__.core.invoke.mockResolvedValueOnce({ accounts: appState.accounts });
    await syncBtn.onclick();
    window.__TAURI__.core.invoke.mockRejectedValueOnce(new Error('sync failed'));
    await syncBtn.onclick();

    // Manage accounts button
    document.getElementById('credManageAcctsBtn').click();
    expect(openAccountsModalMock).toHaveBeenCalledTimes(1);

    // Unbound credentials with no userName/userEmail, null accounts, missing activeRepo id/accountId
    appState.accounts = null;
    appState.repositories = [{ id: '', name: 'my-repo', path: '/repo', accountId: '' }];
    appState.activeRepoId = '';
    renderCredentialsBanner({ userName: '', userEmail: '', boundAccount: {} });
    appState.accounts = [{ id: 'a1', login: 'alice', host: 'github.com' }, { id: 'a2', login: 'bob', host: 'github.com' }];
    appState.repositories = [{ id: 'r1', name: 'my-repo', path: '/repo', accountId: 'a1' }];
    appState.activeRepoId = 'r1';
    renderCredentialsBanner({ userName: '', userEmail: '', boundAccount: null });
    expect(el.credBar.className).toBe('git-cred-bar warn');
    expect(el.credBar.textContent).toContain('not configured');
  });

  it('renders in-progress banners for none, rebase, cherryPick, revert, and merge', async () => {
    const { el } = await import('../js/dom.js');
    const { renderInProgressBanner } = await import('../js/changes.js');

    renderInProgressBanner(null);
    renderInProgressBanner({ inProgress: {} }); // same sig -> early return
    expect(el.inProgressBar.classList.contains('visible')).toBe(false);

    // Rebase with conflicts
    renderInProgressBanner({ inProgress: { rebase: true }, conflicts: [{ path: 'a.js' }] });
    expect(el.inProgressBar.classList.contains('visible')).toBe(true);
    document.getElementById('gitOpenConflictPopupBtn').click();
    document.getElementById('gitRebaseContBtn').click();
    document.getElementById('gitRebaseSkipBtn').click();
    document.getElementById('gitRebaseAbortBtn').click();
    expect(openConflictModalMock).toHaveBeenCalledWith('rebase');
    expect(runRebaseActionMock).toHaveBeenCalledWith('continue');
    expect(runRebaseActionMock).toHaveBeenCalledWith('skip');
    expect(runRebaseActionMock).toHaveBeenCalledWith('abort');

    // Cherry-pick with 0 conflicts
    renderInProgressBanner({ inProgress: { cherryPick: true }, conflicts: [] });
    document.getElementById('gitOpenConflictPopupBtn').click();
    document.getElementById('gitCpContBtn').click();
    document.getElementById('gitCpAbortBtn').click();
    expect(openConflictModalMock).toHaveBeenCalledWith('cherry-pick');
    expect(runCherryPickActionMock).toHaveBeenCalledWith({ action: 'continue' });
    expect(runCherryPickActionMock).toHaveBeenCalledWith({ action: 'abort' });

    // Revert
    renderInProgressBanner({ inProgress: { revert: true }, conflicts: [] });
    document.getElementById('gitOpenConflictPopupBtn').click();
    document.getElementById('gitRevertContBtn').click();
    document.getElementById('gitRevertSkipBtn').click();
    document.getElementById('gitRevertAbortBtn').click();
    expect(openConflictModalMock).toHaveBeenCalledWith('revert');
    expect(runRevertActionMock).toHaveBeenCalledWith({ action: 'continue' });
    expect(runRevertActionMock).toHaveBeenCalledWith({ action: 'skip' });
    expect(runRevertActionMock).toHaveBeenCalledWith({ action: 'abort' });

    // Merge
    renderInProgressBanner({ inProgress: { merge: true }, conflicts: [{ path: 'm.js' }] });
    document.getElementById('gitOpenConflictPopupBtn').click();
    expect(openConflictModalMock).toHaveBeenCalledWith('merge');
  });

  it('updates push/pull buttons for origin, upstream, ahead/behind states', async () => {
    const { el } = await import('../js/dom.js');
    const { updatePushButtons } = await import('../js/changes.js');

    updatePushButtons(null); // no-op

    hasOriginMock.mockReturnValue(true);
    updatePushButtons({ upstream: 'origin/main', ahead: 2, behind: 3 });
    expect(el.pushHeaderBtn.querySelector('.git-btn-label').textContent).toBe('Push (2↑)');
    expect(el.publishBtn.textContent).toBe('Push (2↑)');
    expect(el.pullBtn.querySelector('.git-btn-label').textContent).toBe('Pull (3↓)');
    expect(el.forcePushHeaderBtn.disabled).toBe(false);

    hasOriginMock.mockReturnValue(false);
    const savedPublish = el.publishBtn;
    el.publishBtn = { style: {}, textContent: '' }; // no querySelector
    updatePushButtons({ upstream: '', ahead: 0, behind: 0 }); // pushMenuBtn present + canPush=false
    expect(document.getElementById('gitPushMenuBtn').style.display).toBe('none');
    expect(el.publishBtn.textContent).toBe('Publish Branch');

    document.getElementById('gitPushMenuBtn').remove();
    el.pullBtn = null;
    updatePushButtons({ upstream: '', ahead: 0, behind: 0 });
    el.publishBtn = savedPublish;
    expect(el.pushHeaderBtn.style.display).toBe('none');
    expect(el.forcePushHeaderBtn.disabled).toBe(true);
  });

  it('computes unified/included files, commit button state, filters, checkboxes, conflicts, diff, and discard', async () => {
    const { gitState } = await import('../js/state.js');
    const { el } = await import('../js/dom.js');
    const {
      getUnifiedChangedFiles,
      getIncludedFiles,
      updateCommitButtonState,
      renderChangesList,
    } = await import('../js/changes.js');

    gitState.repoRoot = '/repo';

    // Empty status & null getUnifiedChangedFiles
    expect(getUnifiedChangedFiles(null)).toEqual([]);
    renderChangesList({});
    expect(el.changesList.textContent).toContain('Working tree clean');
    expect(el.changesSelectAllText.textContent).toBe('0 changed files');

    // updateCommitButtonState with status object & numeric args
    updateCommitButtonState({ staged: [{ path: 'a.js', status: 'A' }], unstaged: [] });
    expect(el.changesSelectAllText.textContent).toBe('1 changed file');
    updateCommitButtonState(2); // includedCountArg omitted -> 0
    expect(el.commitBtn.disabled).toBe(true);

    const status = {
      staged: [
        { path: 'src/added.js', status: 'A' },
        { path: 'deleted.js', status: 'D' },
      ],
      unstaged: [
        { path: 'src/added.js', status: 'M' }, // duplicate of staged -> skipped
        { path: 'mod.js', status: 'M' },
        { path: 'new.png', status: '??', untracked: true },
      ],
      conflicts: [
        { path: 'conflict.js', untracked: false },
        { path: 'conflict2.js', untracked: true },
      ],
    };

    expect(getUnifiedChangedFiles(status).length).toBe(4);
    gitState.excludedPaths = new Set(['mod.js', 'stale-removed.js']);
    expect(getIncludedFiles(status).map((f) => f.path)).toEqual(['src/added.js', 'deleted.js', 'new.png']);

    gitState.selectedFile = { path: 'conflict.js', staged: false, untracked: false };
    renderChangesList(status);
    // stale-removed.js pruned
    expect(gitState.excludedPaths.has('stale-removed.js')).toBe(false);
    expect(el.changesCount.textContent).toBe('(6)');

    // Click conflict Resolve Popup & per-file Resolve
    el.changesList.querySelector('.changes-resolve-all-btn').click();
    expect(openConflictModalMock).toHaveBeenCalledWith();
    el.changesList.querySelector('.changes-resolve-btn').click();
    expect(openConflictModalMock).toHaveBeenCalledWith(null, 'conflict.js');

    // Contextmenu on file row & on non-row
    const fileRow = el.changesList.querySelector('.changes-file-row[data-path="src/added.js"]');
    fileRow.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 5, clientY: 6 }));
    expect(openFilePathContextMenuMock).toHaveBeenCalledWith(5, 6, 'src/added.js');
    el.changesList.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true }));

    // Click file row -> selectChangedFile (staged unified diff)
    window.__TAURI__.core.invoke.mockResolvedValueOnce('diff --git');
    fileRow.click();
    await new Promise((r) => setTimeout(r, 0));
    expect(el.changesDiffHead.textContent).toBe('src/added.js (staged)');
    expect(renderUnifiedDiffMock).toHaveBeenCalledWith(el.changesDiffBody, 'diff --git', 'src/added.js', {
      repoPath: '/repo',
      filePath: 'src/added.js',
      rev: ':0',
    });

    // Click same file row again -> updateActiveChangeRow early return
    window.__TAURI__.core.invoke.mockResolvedValueOnce('diff --git');
    fileRow.click();
    await new Promise((r) => setTimeout(r, 0));

    // Click media file (untracked) -> media preview success
    const pngRow = el.changesList.querySelector('.changes-file-row[data-path="new.png"]');
    getMediaCategoryMock.mockReturnValueOnce('image');
    window.__TAURI__.core.invoke.mockResolvedValueOnce({ dataUrl: 'data:image/png;base64,AA' });
    pngRow.click();
    await new Promise((r) => setTimeout(r, 0));
    expect(el.changesDiffHead.textContent).toBe('new.png (untracked)');
    expect(renderMediaPreviewMock).toHaveBeenCalled();

    // Media preview fails -> falls back to git_diff, which also fails -> error UI
    getMediaCategoryMock.mockReturnValueOnce('image');
    window.__TAURI__.core.invoke
      .mockRejectedValueOnce(new Error('too big'))
      .mockRejectedValueOnce(new Error('diff failed'));
    pngRow.click();
    await new Promise((r) => setTimeout(r, 0));
    expect(el.changesDiffBody.textContent).toContain('diff failed');

    // Checkbox change: uncheck src/added.js, then re-check it
    const cb = fileRow.querySelector('.changes-file-checkbox');
    cb.checked = false;
    cb.dispatchEvent(new Event('change', { bubbles: true }));
    expect(gitState.excludedPaths.has('src/added.js')).toBe(true);
    cb.checked = true;
    cb.dispatchEvent(new Event('change', { bubbles: true }));
    expect(gitState.excludedPaths.has('src/added.js')).toBe(false);

    // Discard file: cancel confirm, then confirm success (selectedFile matches), then confirm error
    const confirmSpy = vi.spyOn(window, 'confirm');
    confirmSpy.mockReturnValueOnce(false);
    pngRow.querySelector('.changes-discard-btn').click();
    expect(window.__TAURI__.core.invoke).not.toHaveBeenCalledWith('git_discard', expect.anything());

    confirmSpy.mockReturnValueOnce(true);
    window.__TAURI__.core.invoke.mockResolvedValueOnce(undefined);
    pngRow.querySelector('.changes-discard-btn').click();
    await new Promise((r) => setTimeout(r, 0));
    expect(gitState.selectedFile).toBeNull();
    expect(el.changesDiffHead.textContent).toBe('Select a file to view code changes');

    confirmSpy.mockReturnValueOnce(true);
    window.__TAURI__.core.invoke.mockRejectedValueOnce(new Error('discard failed'));
    fileRow.querySelector('.changes-discard-btn').click();
    await new Promise((r) => setTimeout(r, 0));
    confirmSpy.mockRestore();

    // Filtering: text, included/excluded, status filters, and empty match
    gitState.changesFilter = { text: 'nomatch', included: false, excluded: false, added: false, modified: false, deleted: false };
    renderChangesList({ staged: status.staged, unstaged: status.unstaged, conflicts: [] });
    expect(el.changesList.textContent).toContain('No files match current filter.');

    // Active file row + modified/deleted/excluded filters
    gitState.selectedFile = { path: 'mod.js', staged: false, untracked: false };
    gitState.excludedPaths = new Set(['mod.js']);
    gitState.changesFilter = { text: '', included: false, excluded: true, added: false, modified: true, deleted: true };
    renderChangesList({ staged: status.staged, unstaged: status.unstaged, conflicts: [] });
    const modRow = el.changesList.querySelector('.changes-file-row[data-path="mod.js"]');
    expect(modRow.classList.contains('active')).toBe(true);

    // Click unstaged file row + stale responses (media preview, diff success, diff error)
    window.__TAURI__.core.invoke.mockResolvedValueOnce('unstaged diff');
    modRow.click();
    await new Promise((r) => setTimeout(r, 0));
    expect(el.changesDiffHead.textContent).toBe('mod.js (unstaged)');

    // Staged media preview (rev: ':0') + stale media preview
    gitState.changesFilter = { text: '', included: false, excluded: false, added: false, modified: false, deleted: false };
    renderChangesList({ staged: [{ path: 'pic.png', status: 'A' }], unstaged: [{ path: 'other.js', status: 'M' }], conflicts: [] });
    const picRow = el.changesList.querySelector('.changes-file-row[data-path="pic.png"]');
    const otherRow = el.changesList.querySelector('.changes-file-row[data-path="other.js"]');
    getMediaCategoryMock.mockReturnValueOnce('image');
    let resMedia;
    window.__TAURI__.core.invoke.mockReturnValueOnce(new Promise((r) => { resMedia = r; }));
    picRow.click();
    let resDiff;
    window.__TAURI__.core.invoke.mockReturnValueOnce(new Promise((r) => { resDiff = r; }));
    otherRow.click();
    let rejDiff;
    window.__TAURI__.core.invoke.mockReturnValueOnce(new Promise((_, rej) => { rejDiff = rej; }));
    otherRow.click();
    window.__TAURI__.core.invoke.mockResolvedValueOnce('final diff');
    otherRow.click();
    resMedia({ dataUrl: 'x' });
    resDiff('stale diff');
    rejDiff(new Error('stale err'));
    await new Promise((r) => setTimeout(r, 0));

    // Checkbox click (ignored by click handler) & non-checkbox / orphan checkbox change
    picRow.querySelector('.changes-file-checkbox').click();
    const dummyInput = document.createElement('input');
    el.changesList.appendChild(dummyInput);
    dummyInput.dispatchEvent(new Event('change', { bubbles: true }));
    const orphanCb = document.createElement('input');
    orphanCb.type = 'checkbox';
    orphanCb.className = 'changes-file-checkbox';
    el.changesList.appendChild(orphanCb);
    orphanCb.dispatchEvent(new Event('change', { bubbles: true }));

    // Included filter rejecting excluded file + checking excluded file under excluded filter
    gitState.excludedPaths = new Set(['other.js']);
    gitState.changesFilter = { text: '', included: true, excluded: false, added: true, modified: false, deleted: false };
    renderChangesList({ staged: [{ path: 'only.js', status: 'A' }], unstaged: [{ path: 'other.js', status: 'M' }], conflicts: [] });
    const onlyCb = el.changesList.querySelector('.changes-file-checkbox');
    onlyCb.checked = false;
    onlyCb.dispatchEvent(new Event('change', { bubbles: true }));
    expect(el.changesList.textContent).toContain('No files match current filter.');

    // Status filter: deleted=true rejects modified file (line 354)
    gitState.changesFilter = { text: '', included: false, excluded: false, added: false, modified: false, deleted: true };
    renderChangesList({ staged: [], unstaged: [{ path: 'm.js', status: 'M' }], conflicts: [] });
    expect(el.changesList.textContent).toContain('No files match current filter.');

    // Excluded filter: check/uncheck with 2 items so list is not empty after removal + already-excluded/already-included change
    gitState.excludedPaths = new Set(['e1.js', 'e2.js']);
    gitState.changesFilter = { text: '', included: false, excluded: true, added: false, modified: false, deleted: false };
    renderChangesList({ staged: [], unstaged: [{ path: 'e1.js', status: 'M' }, { path: 'e2.js', status: 'M' }], conflicts: [] });
    const e1Cb = el.changesList.querySelector('.changes-file-row[data-path="e1.js"] .changes-file-checkbox');
    e1Cb.checked = false; // already excluded -> no-op branch on line 467
    e1Cb.dispatchEvent(new Event('change', { bubbles: true }));
    e1Cb.checked = true; // removed under excluded filter, e2.js still remains (line 483)
    e1Cb.dispatchEvent(new Event('change', { bubbles: true }));

    // Included + excluded both true -> stillMatches is true (line 481)
    gitState.excludedPaths = new Set();
    gitState.changesFilter = { text: '', included: true, excluded: true, added: false, modified: false, deleted: false };
    renderChangesList({ staged: [], unstaged: [{ path: 'both.js', status: 'M' }], conflicts: [] });
    const bothCb = el.changesList.querySelector('.changes-file-checkbox');
    bothCb.checked = true; // already included -> no-op branch on line 462
    bothCb.dispatchEvent(new Event('change', { bubbles: true }));
    bothCb.checked = false; // stillMatches true
    bothCb.dispatchEvent(new Event('change', { bubbles: true }));

    // Orphan resolve/discard buttons & background click on changesList (lines 438, 445, 449)
    const orphanResolve = document.createElement('button');
    orphanResolve.className = 'changes-resolve-btn';
    el.changesList.appendChild(orphanResolve);
    orphanResolve.click();
    const orphanDiscard = document.createElement('button');
    orphanDiscard.className = 'changes-discard-btn';
    el.changesList.appendChild(orphanDiscard);
    orphanDiscard.click();
    el.changesList.click();

    // Discard when selectedFile is null (line 556)
    gitState.selectedFile = null;
    const confirmSpy2 = vi.spyOn(window, 'confirm').mockReturnValueOnce(true);
    window.__TAURI__.core.invoke.mockResolvedValueOnce(undefined);
    el.changesList.querySelector('.changes-discard-btn').click();
    await new Promise((r) => setTimeout(r, 0));
    confirmSpy2.mockRestore();

    // Optional el.* null guards (commitBtn, changesSelectAll*, changesStashAllBtn, filterCount*, changesList)
    const saved = {
      commitBtn: el.commitBtn,
      cb: el.changesSelectAllCheckbox,
      txt: el.changesSelectAllText,
      stash: el.changesStashAllBtn,
      fInc: el.filterCountIncluded,
      fExc: el.filterCountExcluded,
      fAdd: el.filterCountAdded,
      fMod: el.filterCountModified,
      fDel: el.filterCountDeleted,
    };
    el.commitBtn = null;
    el.changesSelectAllCheckbox = null;
    el.changesSelectAllText = null;
    el.changesStashAllBtn = null;
    el.filterCountIncluded = null;
    el.filterCountExcluded = null;
    el.filterCountAdded = null;
    el.filterCountModified = null;
    el.filterCountDeleted = null;
    renderChangesList({ staged: [], unstaged: [{ path: 'x.js', status: 'M' }], conflicts: [] });
    const xCb = el.changesList.querySelector('.changes-file-checkbox');
    xCb.checked = false;
    xCb.dispatchEvent(new Event('change', { bubbles: true }));
    // Trigger updateActiveChangeRow with el.changesList = null
    const savedList = el.changesList;
    const xRow = savedList.querySelector('.changes-file-row[data-path="x.js"]');
    el.changesList = null;
    window.__TAURI__.core.invoke.mockResolvedValueOnce('diff');
    xRow.click();
    await new Promise((r) => setTimeout(r, 0));
    el.changesList = savedList;
    Object.assign(el, {
      commitBtn: saved.commitBtn,
      changesSelectAllCheckbox: saved.cb,
      changesSelectAllText: saved.txt,
      changesStashAllBtn: saved.stash,
      filterCountIncluded: saved.fInc,
      filterCountExcluded: saved.fExc,
      filterCountAdded: saved.fAdd,
      filterCountModified: saved.fMod,
      filterCountDeleted: saved.fDel,
    });
  });

  it('clears stale diff pane when working tree becomes clean or selected file disappears', async () => {
    const { gitState } = await import('../js/state.js');
    const { el } = await import('../js/dom.js');
    const { renderChangesList } = await import('../js/changes.js');

    gitState.repoRoot = '/repo';
    renderChangesList({
      staged: [],
      unstaged: [
        { path: 'README.md', status: 'M' },
        { path: 'other.js', status: 'M' },
      ],
      conflicts: [],
    });

    const readmeRow = el.changesList.querySelector('.changes-file-row[data-path="README.md"]');
    window.__TAURI__.core.invoke.mockResolvedValueOnce('diff --git a/README.md b/README.md');
    readmeRow.click();
    await new Promise((r) => setTimeout(r, 0));
    expect(gitState.selectedFile?.path).toBe('README.md');
    expect(el.changesDiffHead.textContent).toBe('README.md (unstaged)');

    // Selected file removed while another file remains changed -> diff pane cleared
    renderChangesList({
      staged: [],
      unstaged: [{ path: 'other.js', status: 'M' }],
      conflicts: [],
    });
    expect(gitState.selectedFile).toBeNull();
    expect(el.changesDiffHead.textContent).toBe('Select a file to view code changes');
    expect(el.changesDiffBody.textContent).toContain('Select a changed file on the left.');

    // Select remaining file, then working tree becomes clean -> diff pane cleared
    const otherRow = el.changesList.querySelector('.changes-file-row[data-path="other.js"]');
    window.__TAURI__.core.invoke.mockResolvedValueOnce('diff --git a/other.js b/other.js');
    otherRow.click();
    await new Promise((r) => setTimeout(r, 0));
    expect(gitState.selectedFile?.path).toBe('other.js');
    expect(el.changesDiffHead.textContent).toBe('other.js (unstaged)');

    renderChangesList({ staged: [], unstaged: [], conflicts: [] });
    expect(gitState.selectedFile).toBeNull();
    expect(el.changesDiffHead.textContent).toBe('Select a file to view code changes');
    expect(el.changesDiffBody.textContent).toContain('Select a changed file on the left.');
  });

  it('clears diff pane safely when diff elements are missing', async () => {
    const { gitState } = await import('../js/state.js');
    const { el } = await import('../js/dom.js');
    const { renderChangesList } = await import('../js/changes.js');
    gitState.repoRoot = '/repo';
    el.changesDiffHead = null;
    el.changesDiffBody = null;
    expect(() => renderChangesList({ staged: [], unstaged: [], conflicts: [] })).not.toThrow();
  });

  it('renders long file paths in changes list with wrapping CSS rules', async () => {
    const fs = await import('node:fs');
    const path = await import('node:path');
    const { el } = await import('../js/dom.js');
    const { renderChangesList } = await import('../js/changes.js');

    const longPath = 'src/components/very/deeply/nested/directory/structure/VeryLongComponentFileNameForTestingWrap.tsx';
    renderChangesList({
      staged: [{ path: longPath, status: 'M' }],
      unstaged: [],
      conflicts: [{ path: 'conflicts/' + longPath, untracked: false }],
    });

    const pathEl = el.changesList.querySelector('.changes-file-path');
    expect(pathEl).not.toBeNull();
    expect(pathEl.title).toBe(longPath);
    expect(pathEl.querySelector('.changes-file-dir').textContent).toBe(
      'src/components/very/deeply/nested/directory/structure/'
    );
    expect(pathEl.querySelector('.changes-file-name').textContent).toBe(
      'VeryLongComponentFileNameForTestingWrap.tsx'
    );

    const css = fs.readFileSync(path.resolve(process.cwd(), 'frontend/styles/changes.css'), 'utf8');
    expect(css).toMatch(/\.changes-file-path\s*\{[^}]*white-space:\s*normal;[^}]*word-break:\s*break-word;[^}]*overflow-wrap:\s*anywhere;/s);
    expect(css).toMatch(/#gitChangesList\s+\.git-item-name\s*\{[^}]*white-space:\s*normal;[^}]*word-break:\s*break-word;[^}]*overflow-wrap:\s*anywhere;/s);
  });

  it('supports Cmd/Ctrl+click, Shift+click multi-selection, bulk checkbox toggle, and multi-file context menu', async () => {
    const { gitState } = await import('../js/state.js');
    const { el } = await import('../js/dom.js');
    const { renderChangesList } = await import('../js/changes.js');

    gitState.repoRoot = '/repo';
    gitState.selectedFile = null;
    gitState.selectedFilePaths = [];
    gitState.fileSelectionAnchor = -1;
    gitState.excludedPaths = new Set();

    renderChangesList({
      staged: [
        { path: 'a.js', status: 'M' },
        { path: 'b.js', status: 'A' },
      ],
      unstaged: [
        { path: 'c.js', status: 'M' },
        { path: 'd.js', status: '??', untracked: true },
      ],
      conflicts: [],
    });

    const rowA = el.changesList.querySelector('.changes-file-row[data-path="a.js"]');
    const rowB = el.changesList.querySelector('.changes-file-row[data-path="b.js"]');
    const rowC = el.changesList.querySelector('.changes-file-row[data-path="c.js"]');
    const rowD = el.changesList.querySelector('.changes-file-row[data-path="d.js"]');

    // Plain click selects a.js
    window.__TAURI__.core.invoke.mockResolvedValue('diff');
    rowA.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(gitState.selectedFilePaths).toEqual(['a.js']);
    expect(rowA.classList.contains('selected')).toBe(true);

    // Shift+click on c.js selects a.js, b.js, c.js
    rowC.dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true }));
    expect(gitState.selectedFilePaths).toEqual(['a.js', 'b.js', 'c.js']);
    expect(rowA.classList.contains('selected')).toBe(true);
    expect(rowB.classList.contains('selected')).toBe(true);
    expect(rowC.classList.contains('selected')).toBe(true);
    expect(rowD.classList.contains('selected')).toBe(false);

    // Cmd/Ctrl+click on d.js adds d.js; Cmd/Ctrl+click on b.js removes b.js
    rowD.dispatchEvent(new MouseEvent('click', { bubbles: true, metaKey: true }));
    expect(gitState.selectedFilePaths).toEqual(['a.js', 'b.js', 'c.js', 'd.js']);
    rowB.dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey: true }));
    expect(gitState.selectedFilePaths).toEqual(['a.js', 'c.js', 'd.js']);
    expect(rowB.classList.contains('selected')).toBe(false);

    // Unchecking checkbox on one selected file (a.js) unchecks all selected files (a.js, c.js, d.js)
    const cbA = rowA.querySelector('.changes-file-checkbox');
    cbA.checked = false;
    cbA.dispatchEvent(new Event('change', { bubbles: true }));
    expect(gitState.excludedPaths.has('a.js')).toBe(true);
    expect(gitState.excludedPaths.has('c.js')).toBe(true);
    expect(gitState.excludedPaths.has('d.js')).toBe(true);
    expect(gitState.excludedPaths.has('b.js')).toBe(false);
    expect(rowC.querySelector('.changes-file-checkbox').checked).toBe(false);
    expect(rowD.querySelector('.changes-file-checkbox').checked).toBe(false);
    expect(rowB.querySelector('.changes-file-checkbox').checked).toBe(true);

    // Context menu on a multi-selected file opens multi-file menu
    openSimpleContextMenuMock.mockClear();
    rowC.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 10, clientY: 20 }));
    expect(openSimpleContextMenuMock).toHaveBeenCalledTimes(1);
    const [x, y, header, items] = openSimpleContextMenuMock.mock.calls[0];
    expect(x).toBe(10);
    expect(y).toBe(20);
    expect(header).toBe('3 files selected');
    const labels = items.filter((it) => !it.sep).map((it) => it.label);
    expect(labels).toContain('Include 3 Files in Commit');
    expect(labels).toContain('Discard 3 Files…');
    expect(labels).toContain('Copy 3 File Paths');
    expect(labels).toContain('Copy 3 Relative File Paths');

    // Triggering "Discard 3 Files…" calls git_discard for each selected file
    vi.spyOn(window, 'confirm').mockReturnValueOnce(true);
    window.__TAURI__.core.invoke.mockClear();
    const discardItem = items.find((it) => it.label === 'Discard 3 Files…');
    await discardItem.onClick();
    await new Promise((r) => setTimeout(r, 0));
    expect(window.__TAURI__.core.invoke).toHaveBeenCalledWith('git_discard', {
      repoPath: '/repo',
      filePath: 'a.js',
      untracked: false,
    });
    expect(window.__TAURI__.core.invoke).toHaveBeenCalledWith('git_discard', {
      repoPath: '/repo',
      filePath: 'c.js',
      untracked: false,
    });
    expect(window.__TAURI__.core.invoke).toHaveBeenCalledWith('git_discard', {
      repoPath: '/repo',
      filePath: 'd.js',
      untracked: true,
    });
  });

  it('supports macOS Ctrl+Left-Click multi-select via contextmenu and selectAllChangedFiles()', async () => {
    const { gitState } = await import('../js/state.js');
    const { el } = await import('../js/dom.js');
    const { renderChangesList, selectAllChangedFiles } = await import('../js/changes.js');

    gitState.repoRoot = '/repo';
    gitState.selectedFile = null;
    gitState.selectedFilePaths = [];
    gitState.fileSelectionAnchor = -1;
    gitState.excludedPaths = new Set();

    // Empty list returns false
    renderChangesList({ staged: [], unstaged: [], conflicts: [] });
    expect(selectAllChangedFiles()).toBe(false);

    renderChangesList({
      staged: [{ path: 'a.js', status: 'M' }],
      unstaged: [
        { path: 'b.js', status: 'M' },
        { path: 'c.js', status: '??', untracked: true },
      ],
      conflicts: [],
    });

    const rowA = el.changesList.querySelector('.changes-file-row[data-path="a.js"]');
    const rowB = el.changesList.querySelector('.changes-file-row[data-path="b.js"]');
    const rowC = el.changesList.querySelector('.changes-file-row[data-path="c.js"]');

    window.__TAURI__.core.invoke.mockResolvedValue('diff');
    rowA.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(gitState.selectedFilePaths).toEqual(['a.js']);

    // macOS Ctrl+Left-Click triggers contextmenu with ctrlKey=true, button=0 -> toggles multi-select, does NOT open menu
    openFilePathContextMenuMock.mockClear();
    openSimpleContextMenuMock.mockClear();
    rowB.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, ctrlKey: true, button: 0 }));
    expect(gitState.selectedFilePaths).toEqual(['a.js', 'b.js']);
    expect(rowA.classList.contains('selected')).toBe(true);
    expect(rowB.classList.contains('selected')).toBe(true);
    expect(openFilePathContextMenuMock).not.toHaveBeenCalled();
    expect(openSimpleContextMenuMock).not.toHaveBeenCalled();

    // Immediate duplicate click with ctrlKey within the same gesture is ignored
    rowB.dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey: true, button: 0 }));
    expect(gitState.selectedFilePaths).toEqual(['a.js', 'b.js']);

    // selectAllChangedFiles selects all visible rows and renders multi-file summary + combined diffs in right pane
    expect(selectAllChangedFiles()).toBe(true);
    expect(gitState.selectedFilePaths).toEqual(['a.js', 'b.js', 'c.js']);
    expect(rowA.classList.contains('selected')).toBe(true);
    expect(rowB.classList.contains('selected')).toBe(true);
    expect(rowC.classList.contains('selected')).toBe(true);
    await new Promise((r) => setTimeout(r, 0));
    expect(el.changesDiffHead.textContent).toBe('3 files selected');
    expect(el.changesDiffBody.querySelector('.changes-multi-summary')).not.toBeNull();
    expect(el.changesDiffBody.querySelectorAll('.changes-multi-file-section').length).toBe(3);

    // Exclude All & Include All buttons in right-pane summary update excludedPaths
    el.changesDiffBody.querySelector('.changes-multi-exclude-btn').click();
    expect(gitState.excludedPaths.has('a.js')).toBe(true);
    expect(gitState.excludedPaths.has('b.js')).toBe(true);
    expect(gitState.excludedPaths.has('c.js')).toBe(true);
    el.changesDiffBody.querySelector('.changes-multi-include-btn').click();
    expect(gitState.excludedPaths.size).toBe(0);

    // selectAllChangedFiles when no file is active yet selects first row as active and renders multi-file view
    gitState.selectedFile = null;
    gitState.selectedFilePaths = [];
    expect(selectAllChangedFiles()).toBe(true);
    expect(gitState.selectedFilePaths).toEqual(['a.js', 'b.js', 'c.js']);
    expect(gitState.selectedFile?.path).toBe('a.js');
    await new Promise((r) => setTimeout(r, 0));
    expect(el.changesDiffHead.textContent).toBe('3 files selected');
  });
});
