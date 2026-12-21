import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const renderHistoryCommitDiffMock = vi.fn();
const getSelectedCommitsChronologicalMock = vi.fn(() => []);
const renderCommitRowsMock = vi.fn();
const updateCommitRowSelectionMock = vi.fn();
const openCherryPickModalMock = vi.fn();
const closeConflictModalMock = vi.fn();
const openConflictModalMock = vi.fn();
const refreshConflictModalMock = vi.fn();
const refreshAllGitMock = vi.fn();
const refreshGitStatusMock = vi.fn();

vi.mock('../js/diff.js', () => ({ renderHistoryCommitDiff: (...a) => renderHistoryCommitDiffMock(...a) }));
vi.mock('../js/branches-commits.js', () => ({
  getSelectedCommitsChronological: (...a) => getSelectedCommitsChronologicalMock(...a),
  renderCommitRows: (...a) => renderCommitRowsMock(...a),
  updateCommitRowSelection: (...a) => updateCommitRowSelectionMock(...a),
}));
vi.mock('../js/cherry-pick.js', () => ({ openCherryPickModal: (...a) => openCherryPickModalMock(...a) }));
vi.mock('../js/conflicts.js', () => ({
  closeConflictModal: (...a) => closeConflictModalMock(...a),
  openConflictModal: (...a) => openConflictModalMock(...a),
  refreshConflictModal: (...a) => refreshConflictModalMock(...a),
}));
vi.mock('../js/stashes-sync.js', () => ({
  refreshAllGit: (...a) => refreshAllGitMock(...a),
  refreshGitStatus: (...a) => refreshGitStatusMock(...a),
}));

function createDom() {
  document.body.innerHTML = `
    <div id="gitHistoryActionModal">
      <div id="gitHistActionTitle"></div>
      <div id="gitHistActionCommitPreview"></div>
      <div id="gitHistActionFields"></div>
      <button id="gitHistActionConfirmBtn"></button>
    </div>
    <input id="gitSkipHuskyCheck" type="checkbox" />
    <input id="gitCommitSummary" />
    <textarea id="gitCommitDesc"></textarea>
    <select id="gitHistoryBranchSelect"><option value="main">main</option><option value="feat">feat</option></select>
    <div id="gitHistoryDiffHead"></div>
    <div id="gitHistoryDiffBody"></div>
    <div id="toast"></div>
  `;
}

describe('history-actions', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.useFakeTimers();
    renderHistoryCommitDiffMock.mockReset();
    getSelectedCommitsChronologicalMock.mockReset().mockReturnValue([]);
    renderCommitRowsMock.mockReset();
    updateCommitRowSelectionMock.mockReset();
    openCherryPickModalMock.mockReset();
    closeConflictModalMock.mockReset();
    openConflictModalMock.mockReset().mockResolvedValue(undefined);
    refreshConflictModalMock.mockReset().mockResolvedValue(undefined);
    refreshAllGitMock.mockReset().mockResolvedValue(undefined);
    refreshGitStatusMock.mockReset().mockResolvedValue(undefined);
    createDom();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('handles create branch, create tag, amend, squash, and reset modals', async () => {
    const { gitState } = await import('../js/state.js');
    const { el } = await import('../js/dom.js');
    const {
      openCreateBranchFromCommitModal,
      openCreateTagModal,
      openAmendCommitModal,
      openSquashSelectedModal,
      openResetToCommitModal,
    } = await import('../js/history-actions.js');

    gitState.repoRoot = '/repo';
    const c1 = { sha: '1111', shortSha: '1111', subject: 'First' };
    const c2 = { sha: '2222', shortSha: '2222', subject: 'Second' };

    // Null guards
    openCreateBranchFromCommitModal(null);
    openCreateTagModal(null);
    await openAmendCommitModal(null);
    openSquashSelectedModal([]);
    openResetToCommitModal(null);
    expect(gitState.historyActionModal.open).toBe(false);

    // 1. Create Branch
    openCreateBranchFromCommitModal(c1);
    vi.advanceTimersByTime(25);
    await gitState.historyActionModal.onConfirm(); // empty name
    document.getElementById('histBranchNameInput').value = 'feat/x';
    window.__TAURI__.core.invoke.mockResolvedValueOnce(undefined);
    await gitState.historyActionModal.onConfirm();
    expect(window.__TAURI__.core.invoke).toHaveBeenCalledWith('git_create_branch', expect.objectContaining({ name: 'feat/x', checkout: true }));

    openCreateBranchFromCommitModal(c1);
    document.getElementById('histBranchNameInput').value = 'feat/y';
    document.getElementById('histBranchCheckoutCheck').checked = false;
    window.__TAURI__.core.invoke.mockResolvedValueOnce(undefined);
    await gitState.historyActionModal.onConfirm();

    // 2. Create Tag
    openCreateTagModal(c1);
    vi.advanceTimersByTime(25);
    await gitState.historyActionModal.onConfirm(); // empty name
    document.getElementById('histTagNameInput').value = 'v1.0.0';
    document.getElementById('histTagMessageInput').value = 'Release';
    window.__TAURI__.core.invoke.mockResolvedValueOnce(undefined);
    await gitState.historyActionModal.onConfirm();
    expect(window.__TAURI__.core.invoke).toHaveBeenCalledWith('git_create_tag', expect.objectContaining({ name: 'v1.0.0', message: 'Release' }));

    // 3. Amend Commit (with staged files + invoke returns info, then invoke throws)
    gitState.status = { staged: [{ path: 'a.js' }] };
    el.skipHuskyCheck.checked = true;
    window.__TAURI__.core.invoke.mockResolvedValueOnce({ subject: 'Loaded', body: 'Body' });
    await openAmendCommitModal(c1);
    vi.advanceTimersByTime(25);
    expect(document.getElementById('histAmendSummaryInput').value).toBe('Loaded');
    document.getElementById('histAmendSummaryInput').value = '';
    await gitState.historyActionModal.onConfirm(); // empty summary
    document.getElementById('histAmendSummaryInput').value = 'Amended';
    window.__TAURI__.core.invoke.mockResolvedValueOnce(undefined);
    await gitState.historyActionModal.onConfirm();

    gitState.status = null;
    el.skipHuskyCheck.checked = false;
    window.__TAURI__.core.invoke.mockResolvedValueOnce(null);
    await openAmendCommitModal({ sha: '1111', shortSha: '1111', subject: '' });
    expect(document.getElementById('histAmendSummaryInput').value).toBe('');
    document.getElementById('histAmendSummaryInput').value = 'OK';
    document.getElementById('histAmendDescInput').value = '';
    window.__TAURI__.core.invoke.mockResolvedValueOnce(undefined);
    await gitState.historyActionModal.onConfirm();

    window.__TAURI__.core.invoke.mockResolvedValueOnce({ subject: '', body: '' });
    await openAmendCommitModal({ sha: '1111', shortSha: '1111', subject: '' });

    gitState.status = { staged: [{ path: 'a.js' }, { path: 'b.js' }] };
    window.__TAURI__.core.invoke.mockRejectedValueOnce(new Error('no msg'));
    await openAmendCommitModal(c1);
    expect(document.getElementById('histAmendSummaryInput').value).toBe('First');

    // 4. Squash Selected
    el.skipHuskyCheck.checked = true;
    openSquashSelectedModal([{ sha: '1111', shortSha: '1111', subject: '' }, c2]);
    vi.advanceTimersByTime(25);
    document.getElementById('histSquashSummaryInput').value = '';
    await gitState.historyActionModal.onConfirm(); // empty summary
    document.getElementById('histSquashSummaryInput').value = 'Combined';
    window.__TAURI__.core.invoke.mockResolvedValueOnce('OK. Inspect or remove it at: /tmp/rec');
    await gitState.historyActionModal.onConfirm();

    // Squash normal result (skipHusky unchecked, empty desc) & error paths
    el.skipHuskyCheck.checked = false;
    openSquashSelectedModal([c1, c2]);
    document.getElementById('histSquashDescInput').value = '';
    window.__TAURI__.core.invoke.mockResolvedValueOnce('OK');
    await gitState.historyActionModal.onConfirm();

    openSquashSelectedModal([c1, c2]);
    window.__TAURI__.core.invoke.mockRejectedValueOnce(new Error('squash fail'));
    await expect(gitState.historyActionModal.onConfirm()).rejects.toThrow('squash fail');

    openSquashSelectedModal([c1, c2]);
    window.__TAURI__.core.invoke.mockRejectedValueOnce(new Error('squash fail 2'));
    refreshAllGitMock.mockRejectedValueOnce(new Error('refresh fail'));
    await expect(gitState.historyActionModal.onConfirm()).rejects.toThrow('squash fail 2');

    // 5. Reset to Commit
    openResetToCommitModal(c1);
    const radios = document.querySelectorAll('input[name="histResetMode"]');
    radios[0].checked = true;
    radios[0].onchange();
    expect(el.histActionConfirmBtn.textContent).toBe('Reset (Soft)');

    radios[0].value = 'custom';
    radios[0].onchange();
    expect(el.histActionConfirmBtn.textContent).toBe('Reset');

    radios[0].checked = false;
    radios[1].checked = false;
    radios[2].checked = false;
    window.__TAURI__.core.invoke.mockResolvedValueOnce(undefined);
    await gitState.historyActionModal.onConfirm(); // fallback to 'mixed'

    openResetToCommitModal(c1);
    const radios2 = document.querySelectorAll('input[name="histResetMode"]');
    radios2[2].checked = true;
    radios2[2].onchange();
    expect(el.histActionConfirmBtn.className).toContain('ghd-btn-danger');

    const confirmSpy = vi.spyOn(window, 'confirm');
    confirmSpy.mockReturnValueOnce(false);
    await gitState.historyActionModal.onConfirm(); // cancelled hard reset

    confirmSpy.mockReturnValueOnce(true);
    window.__TAURI__.core.invoke.mockResolvedValueOnce(undefined);
    await gitState.historyActionModal.onConfirm();
    expect(window.__TAURI__.core.invoke).toHaveBeenCalledWith('git_reset_to_commit', expect.objectContaining({ mode: 'hard' }));
    confirmSpy.mockRestore();
  });

  it('handles undo, checkout, and revert actions', async () => {
    const { gitState } = await import('../js/state.js');
    const { el } = await import('../js/dom.js');
    const {
      handleUndoCommit,
      handleCheckoutCommit,
      handleRevertSelectedCommits,
      runRevertAction,
    } = await import('../js/history-actions.js');

    gitState.repoRoot = '/repo';
    const c1 = { sha: '1111', shortSha: '1111', subject: 'First' };
    const c2 = { sha: '2222', shortSha: '2222', subject: 'Second' };

    // Undo commit (populates empty fields, then preserves already-filled fields)
    await handleUndoCommit(null);
    window.__TAURI__.core.invoke.mockResolvedValueOnce({ subject: 'Subj', body: 'Body' });
    await handleUndoCommit(c1);
    expect(el.commitSummary.value).toBe('Subj');
    expect(el.commitDesc.value).toBe('Body');

    window.__TAURI__.core.invoke.mockResolvedValueOnce({ subject: 'Other', body: 'OtherBody' });
    await handleUndoCommit(c1);
    expect(el.commitSummary.value).toBe('Subj');

    window.__TAURI__.core.invoke.mockRejectedValueOnce(new Error('undo fail'));
    await handleUndoCommit(c1);

    // Checkout commit
    await handleCheckoutCommit(null);
    const confirmSpy = vi.spyOn(window, 'confirm');
    confirmSpy.mockReturnValueOnce(false);
    await handleCheckoutCommit(c1);

    confirmSpy.mockReturnValueOnce(true);
    window.__TAURI__.core.invoke.mockResolvedValueOnce(undefined);
    await handleCheckoutCommit(c1);

    confirmSpy.mockReturnValueOnce(true);
    window.__TAURI__.core.invoke.mockRejectedValueOnce(new Error('checkout fail'));
    await handleCheckoutCommit(c1);

    // Revert selected commits
    await handleRevertSelectedCommits([]);
    confirmSpy.mockReturnValueOnce(false);
    await handleRevertSelectedCommits([c1]);

    confirmSpy.mockReturnValueOnce(true);
    window.__TAURI__.core.invoke.mockResolvedValueOnce(undefined);
    await handleRevertSelectedCommits([c1, c2]);

    window.__TAURI__.core.invoke.mockResolvedValueOnce(undefined);
    await runRevertAction({ shas: ['1111'], action: 'revert' });

    // runRevertAction abort, skip, conflicts (modal closed & open), non-conflict error
    gitState.conflictModal.open = true;
    window.__TAURI__.core.invoke.mockResolvedValueOnce(undefined);
    await runRevertAction({ action: 'abort' });
    expect(closeConflictModalMock).toHaveBeenCalledTimes(1);

    gitState.conflictModal.open = false;
    window.__TAURI__.core.invoke.mockResolvedValueOnce(undefined);
    await runRevertAction({ action: 'skip' });

    window.__TAURI__.core.invoke.mockRejectedValueOnce(JSON.stringify({ message: 'conflict', hasConflicts: true }));
    await runRevertAction({ shas: ['1111'], action: 'revert' });
    expect(openConflictModalMock).toHaveBeenCalledWith('revert');

    gitState.conflictModal.open = true;
    window.__TAURI__.core.invoke.mockRejectedValueOnce(JSON.stringify({ message: 'conflict', hasConflicts: true }));
    await runRevertAction({ shas: ['1111'], action: 'revert' });
    expect(refreshConflictModalMock).toHaveBeenCalledWith('revert');

    window.__TAURI__.core.invoke.mockRejectedValueOnce(new Error('other error'));
    await runRevertAction({ shas: ['1111'], action: 'revert' });
    confirmSpy.mockRestore();
  });

  it('handles commit row clicks, refreshGitCommits, and selectCommit (single, multi, stale, error)', async () => {
    const { gitState } = await import('../js/state.js');
    const { el } = await import('../js/dom.js');
    const {
      handleCommitRowClick,
      refreshGitCommits,
      selectCommit,
    } = await import('../js/history-actions.js');

    gitState.repoRoot = '/repo';
    const c1 = { sha: '1111', shortSha: '1111', subject: 'First' };
    const c2 = { sha: '2222', shortSha: '2222', subject: 'Second' };
    const c3 = { sha: '3333', shortSha: '3333', subject: 'Third' };
    gitState.commits = [c1, c2, c3];
    gitState.branches = { current: 'main' };

    // Normal click, shift+click, ctrl/meta+click add & toggle off
    window.__TAURI__.core.invoke.mockResolvedValue('diff');
    handleCommitRowClick(c1, 0, {});
    expect(gitState.selectedCommitShas).toEqual(['1111']);

    handleCommitRowClick(c3, 2, { shiftKey: true });
    expect(gitState.selectedCommitShas).toEqual(['1111', '2222', '3333']);

    // shift+click with window.getSelection returning null, and without getSelection
    const origGetSel = window.getSelection;
    window.getSelection = () => null;
    handleCommitRowClick(c3, 2, { shiftKey: true });
    window.getSelection = undefined;
    handleCommitRowClick(c3, 2, { shiftKey: true });
    window.getSelection = origGetSel;

    handleCommitRowClick(c2, 1, { ctrlKey: true });
    expect(gitState.selectedCommitShas).toEqual(['1111', '3333']);

    handleCommitRowClick(c2, 1, { metaKey: true });
    expect(gitState.selectedCommitShas).toEqual(['1111', '3333', '2222']);

    // refreshGitCommits on same branch & empty branch / fallback branches
    el.historyBranchSelect.value = 'main';
    gitState.selectedCommitSha = '1111';
    window.__TAURI__.core.invoke.mockResolvedValueOnce([c1, c2]);
    await refreshGitCommits();
    expect(gitState.selectedCommitSha).toBe('1111');

    gitState.selectedCommitSha = 'missing';
    window.__TAURI__.core.invoke.mockResolvedValueOnce([c1, c2]);
    await refreshGitCommits();
    expect(gitState.selectedCommitSha).toBeNull();
    expect(el.historyDiffHead.textContent).toContain('Select a commit');

    el.historyBranchSelect.innerHTML = '<option value="" selected></option><option value="feat">feat</option>';
    gitState.branches = null;
    gitState.status = { branch: 'main' };
    window.__TAURI__.core.invoke.mockResolvedValueOnce([c1]);
    await refreshGitCommits();
    gitState.status = null;
    window.__TAURI__.core.invoke.mockResolvedValueOnce([c1]);
    await refreshGitCommits();
    gitState.branches = { current: 'main' };

    // refreshGitCommits on different branch (diff success & error)
    el.historyBranchSelect.value = 'feat';
    window.__TAURI__.core.invoke
      .mockResolvedValueOnce([c1])
      .mockResolvedValueOnce('branch diff');
    await refreshGitCommits();
    expect(renderHistoryCommitDiffMock).toHaveBeenCalled();

    window.__TAURI__.core.invoke
      .mockResolvedValueOnce(null)
      .mockRejectedValueOnce(new Error('branch diff err'));
    await refreshGitCommits();
    expect(el.historyDiffBody.textContent).toContain('branch diff err');

    // selectCommit: multi-commit diff + cherry-pick button
    getSelectedCommitsChronologicalMock.mockReturnValue([c2, c1]);
    window.__TAURI__.core.invoke.mockResolvedValueOnce('multi diff');
    await selectCommit(c1);
    document.getElementById('gitMultiDiffCpBtn').click();
    expect(openCherryPickModalMock).toHaveBeenCalledWith([c2, c1]);

    // Verify loadMediaPreview callback passed to renderHistoryCommitDiff
    const lastCallOpts = renderHistoryCommitDiffMock.mock.calls.at(-1)[4];
    expect(typeof lastCallOpts.loadMediaPreview).toBe('function');
    window.__TAURI__.core.invoke.mockResolvedValueOnce({ mediaType: 'image', dataUrl: 'data:image/png;base64,AA' });
    await lastCallOpts.loadMediaPreview({ path: 'docs/a.png', status: 'A' });
    expect(window.__TAURI__.core.invoke).toHaveBeenLastCalledWith('git_read_media_preview', {
      repoPath: '/repo',
      filePath: 'docs/a.png',
      rev: c1.sha,
    });
    window.__TAURI__.core.invoke.mockResolvedValueOnce({ mediaType: 'image', dataUrl: 'data:image/png;base64,BB' });
    await lastCallOpts.loadMediaPreview({ path: 'docs/old.png', status: 'D' });
    expect(window.__TAURI__.core.invoke).toHaveBeenLastCalledWith('git_read_media_preview', {
      repoPath: '/repo',
      filePath: 'docs/old.png',
      rev: c2.sha + '^',
    });

    // selectCommit: error path
    getSelectedCommitsChronologicalMock.mockReturnValue([c1]);
    window.__TAURI__.core.invoke.mockRejectedValueOnce(new Error('diff err'));
    await selectCommit(c1);
    expect(el.historyDiffBody.textContent).toContain('diff err');

    // selectCommit: stale success & stale error responses ignored
    let resolveFirst;
    let rejectSecond;
    window.__TAURI__.core.invoke.mockReturnValueOnce(new Promise((r) => { resolveFirst = r; }));
    const p1 = selectCommit(c1);
    window.__TAURI__.core.invoke.mockReturnValueOnce(new Promise((_, rej) => { rejectSecond = rej; }));
    const p2 = selectCommit(c1);
    window.__TAURI__.core.invoke.mockResolvedValueOnce('third diff');
    await selectCommit(c2);
    resolveFirst('first diff');
    rejectSecond(new Error('stale err'));
    await Promise.all([p1, p2]);
  });

  it('preserves rendered commit diff view across refreshGitCommits (e.g. after push or commit)', async () => {
    const { gitState } = await import('../js/state.js');
    const { el } = await import('../js/dom.js');
    const { refreshGitCommits, selectCommit } = await import('../js/history-actions.js');

    gitState.repoRoot = '/repo';
    const c1 = { sha: 'aaaa', shortSha: 'aaaa', subject: 'Keep me open' };
    const c2 = { sha: 'bbbb', shortSha: 'bbbb', subject: 'New commit after push' };
    gitState.commits = [c1];
    gitState.branches = { current: 'main' };
    el.historyBranchSelect.value = 'main';
    gitState.selectedCommitSha = 'aaaa';
    gitState.selectedCommitShas = ['aaaa'];
    getSelectedCommitsChronologicalMock.mockReturnValue([c1]);

    window.__TAURI__.core.invoke.mockResolvedValueOnce('commit diff content');
    await selectCommit(c1);
    el.historyDiffBody.innerHTML = '<div class="rendered-diff">existing diff</div>';
    el.historyDiffHead.textContent = 'aaaa — Keep me open';

    // Simulate refresh after push/commit where c1 is still in history alongside a new commit c2
    window.__TAURI__.core.invoke.mockClear();
    window.__TAURI__.core.invoke.mockResolvedValueOnce([c2, c1]);
    await refreshGitCommits();

    expect(gitState.selectedCommitSha).toBe('aaaa');
    expect(el.historyDiffHead.textContent).toBe('aaaa — Keep me open');
    expect(el.historyDiffBody.innerHTML).toBe('<div class="rendered-diff">existing diff</div>');
    // Should only have fetched git_commits, not re-fetched git_commit_diff
    expect(window.__TAURI__.core.invoke).toHaveBeenCalledTimes(1);
    expect(window.__TAURI__.core.invoke).toHaveBeenCalledWith('git_commits', expect.any(Object));
  });
});
