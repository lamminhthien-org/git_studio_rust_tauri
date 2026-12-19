import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const runCherryPickActionMock = vi.fn();

vi.mock('../js/stashes-sync.js', () => ({
  runCherryPickAction: (...args) => runCherryPickActionMock(...args),
}));

function createCherryPickDom() {
  document.body.innerHTML = `
    <select id="gitHistoryBranchSelect"><option value="feature">feature</option><option value="">none</option></select>
    <div id="gitCherryPickModal">
      <div id="gitCpModalTitle"></div>
      <div id="gitCpCommitPreview"></div>
      <input id="gitCpBranchFilter" />
      <div id="gitCpBranchList"></div>
      <div id="gitCpCallout"></div>
      <button id="gitCpConfirmBtn"></button>
    </div>
  `;
}

describe('cherry-pick', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.useFakeTimers();
    runCherryPickActionMock.mockReset();
    createCherryPickDom();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('ignores empty commits list and opens/closes modal for single and multiple commits', async () => {
    const { gitState } = await import('../js/state.js');
    const { el } = await import('../js/dom.js');
    const {
      openCherryPickModal,
      closeCherryPickModal,
      confirmCherryPickModal,
      renderCherryPickBranchList,
    } = await import('../js/cherry-pick.js');

    openCherryPickModal([]);
    openCherryPickModal(null);
    expect(gitState.cpModal.open).toBe(false);

    gitState.branches = {
      current: 'main',
      local: [
        { name: 'main', current: true, sha: 'abc1234', subject: 'init' },
        { name: 'feature', current: false, sha: '', subject: '' },
        { name: 'release', current: false, sha: 'def5678', subject: 'rel' },
      ],
    };

    // Single commit: sourceBranch = 'feature', currentBranch = 'main' -> defaultTarget = 'main'
    el.historyBranchSelect.value = 'feature';
    openCherryPickModal([{ sha: '1111111', shortSha: '1111', subject: 'Fix A' }]);
    vi.advanceTimersByTime(30);

    expect(el.cpModalTitle.textContent).toBe('🍒 Cherry-pick 1 commit');
    expect(gitState.cpModal.targetBranch).toBe('main');
    expect(el.cpConfirmBtn.disabled).toBe(false);
    expect(el.cpConfirmBtn.textContent).toBe('Copy 1 commit to main');
    expect(el.cpCallout.textContent).toContain('from feature to main');

    // Click disabled source branch row -> no-op
    const featureRow = el.cpBranchList.querySelector('[data-branch="feature"]');
    expect(featureRow.classList.contains('disabled')).toBe(true);
    featureRow.click();
    expect(gitState.cpModal.targetBranch).toBe('main');

    // Click non-row element -> no-op
    el.cpBranchList.querySelector('.ghd-branch-group-label').click();
    expect(gitState.cpModal.targetBranch).toBe('main');

    // Click release row -> updates targetBranch and moves selected class
    const releaseRow = el.cpBranchList.querySelector('[data-branch="release"]');
    releaseRow.click();
    expect(gitState.cpModal.targetBranch).toBe('release');
    expect(releaseRow.classList.contains('selected')).toBe(true);
    expect(el.cpBranchList.querySelector('[data-branch="main"]').classList.contains('selected')).toBe(false);

    // Click already-selected release row again -> prev === row branch
    releaseRow.click();
    expect(gitState.cpModal.targetBranch).toBe('release');

    // Target branch with empty sourceBranch -> CTA without "from ..."
    gitState.cpModal.sourceBranch = '';
    releaseRow.click();
    expect(el.cpCallout.textContent).not.toContain('from ');

    // Dblclick disabled row -> no-op
    featureRow.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    expect(runCherryPickActionMock).not.toHaveBeenCalled();

    // Dblclick release row -> confirms and runs cherry-pick
    releaseRow.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    expect(runCherryPickActionMock).toHaveBeenCalledWith({
      shas: ['1111111'],
      targetBranch: 'release',
      action: 'pick',
    });
    expect(gitState.cpModal.open).toBe(false);

    // confirmCherryPickModal when closed/empty -> no-op
    await confirmCherryPickModal();
    expect(runCherryPickActionMock).toHaveBeenCalledTimes(1);

    // Multiple commits when sourceBranch === currentBranch -> picks other local branch
    el.historyBranchSelect.value = '';
    openCherryPickModal([
      { sha: 'aaa', shortSha: 'aaa', subject: 'One' },
      { sha: 'bbb', shortSha: 'bbb', subject: 'Two' },
    ]);
    expect(el.cpModalTitle.textContent).toBe('🍒 Cherry-pick 2 commits');
    expect(gitState.cpModal.targetBranch).toBe('feature');

    // Filter with no matches
    gitState.cpModal.filter = 'nonexistent';
    renderCherryPickBranchList();
    expect(el.cpBranchList.textContent).toContain('No matching local branches.');

    closeCherryPickModal();
    expect(el.cpModal.classList.contains('open')).toBe(false);

    // No branches at all -> no target branch, CTA disabled
    gitState.branches = null;
    openCherryPickModal([{ sha: 'ccc', shortSha: 'ccc', subject: 'Three' }]);
    expect(gitState.cpModal.targetBranch).toBe('');
    expect(el.cpConfirmBtn.disabled).toBe(true);
    expect(el.cpCallout.textContent).toContain('Select a target branch');
  });
});
