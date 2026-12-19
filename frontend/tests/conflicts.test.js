import { describe, it, expect, vi, beforeEach } from 'vitest';

const refreshGitStatusMock = vi.fn();
const loadSettingsMock = vi.fn(() => ({ externalEditor: 'Visual Studio Code' }));
const saveSettingsMock = vi.fn();
const getConfiguredExternalEditorMock = vi.fn(() => ({ app: 'vscode', label: 'VS Code' }));

vi.mock('../js/stashes-sync.js', () => ({
  refreshGitStatus: (...a) => refreshGitStatusMock(...a),
}));
vi.mock('../js/settings-modal.js', () => ({
  EDITOR_APP_MAP: {
    'Visual Studio Code': { app: 'vscode', label: 'VS Code' },
    Cursor: { app: 'cursor', label: 'Cursor' },
  },
  getConfiguredExternalEditor: (...a) => getConfiguredExternalEditorMock(...a),
  loadSettings: (...a) => loadSettingsMock(...a),
  saveSettings: (...a) => saveSettingsMock(...a),
}));

function createDom() {
  document.body.innerHTML = `
    <div id="gitConflictModal">
      <div id="gitConflictModalTitle"></div>
      <select id="gitConflictEditorSelect"></select>
      <div id="gitConflictSummaryBar"><span id="gitConflictSummaryText"></span></div>
      <div id="gitConflictFilesList"></div>
      <div id="gitInlineResolver">
        <span id="gitResolverFileName"></span>
        <div id="gitResolverHunks"></div>
        <textarea id="gitResolverTextarea"></textarea>
        <span id="gitResolverMarkerStatus"></span>
      </div>
      <button id="gitConflictAbortBtn"></button>
      <button id="gitConflictContinueBtn"></button>
    </div>
    <div id="toast"></div>
  `;
}

describe('conflicts', () => {
  beforeEach(() => {
    vi.resetModules();
    refreshGitStatusMock.mockReset().mockResolvedValue(undefined);
    loadSettingsMock.mockReset().mockReturnValue({ externalEditor: 'Visual Studio Code' });
    saveSettingsMock.mockReset();
    getConfiguredExternalEditorMock.mockReset().mockReturnValue({ app: 'vscode', label: 'VS Code' });
    createDom();
  });

  it('counts conflict marker lines', async () => {
    const { countConflictMarkerLines } = await import('../js/conflicts.js');
    expect(countConflictMarkerLines('')).toBe(0);
    expect(countConflictMarkerLines('clean line')).toBe(0);
    expect(countConflictMarkerLines('<<<<<<< HEAD\na\n=======\nb\n>>>>>>> x\n<<<<<<< HEAD')).toBe(2);
  });

  it('opens, refreshes, renders all conflict states, interacts with editor picker and buttons, and closes modal', async () => {
    const { gitState } = await import('../js/state.js');
    const { el } = await import('../js/dom.js');
    const {
      openConflictModal,
      closeConflictModal,
      refreshConflictModal,
      resolveConflictStrategy,
    } = await import('../js/conflicts.js');

    gitState.repoRoot = '/repo';
    loadSettingsMock.mockReturnValue({ externalEditor: 'Unknown Editor' });

    // Open modal with focusFilePath + multiple conflict types
    window.__TAURI__.core.invoke
      .mockResolvedValueOnce({
        operation: 'rebase',
        conflicts: [
          { path: 'a.js', markerCount: 1 },
          { path: 'b.js', markerCount: 2 },
          { path: 'c.js', markerCount: 0 },
          { path: 'bin.dat', binary: true, markerCount: null },
          { path: 'big.txt', large: true, markerCount: null },
          { path: 'missing.txt', missing: true, markerCount: null },
          { path: 'unchecked.txt', markerCount: null },
        ],
      })
      .mockResolvedValueOnce({
        content: '<<<<<<< HEAD\r\nours\r\n=======\r\ntheirs\r\n>>>>>>> b\r\n',
      });

    await openConflictModal('rebase', 'a.js');
    expect(gitState.conflictModal.open).toBe(true);
    expect(el.conflictModalTitle.textContent).toContain('rebasing');
    expect(el.conflictSummaryText.textContent).toContain('7 conflicted files remaining');
    expect(el.inlineResolver.classList.contains('open')).toBe(true);
    expect(el.conflictEditorSelect.value).toBe('Visual Studio Code');

    // Change editor picker to valid and invalid values + settings-changed event
    el.conflictEditorSelect.value = 'Cursor';
    el.conflictEditorSelect.dispatchEvent(new Event('change'));
    expect(saveSettingsMock).toHaveBeenCalledWith({ externalEditor: 'Cursor' });

    const invalidOpt = document.createElement('option');
    invalidOpt.value = 'Invalid';
    el.conflictEditorSelect.appendChild(invalidOpt);
    el.conflictEditorSelect.value = 'Invalid';
    el.conflictEditorSelect.dispatchEvent(new Event('change'));
    expect(saveSettingsMock).toHaveBeenCalledTimes(1);

    window.dispatchEvent(new Event('git-studio-settings-changed'));

    // Click open-editor (success and error)
    window.__TAURI__.core.invoke.mockResolvedValueOnce(undefined);
    el.conflictFilesList.querySelector('button[data-conflict-action="open-editor"]').click();
    window.__TAURI__.core.invoke.mockRejectedValueOnce(new Error('editor failed'));
    el.conflictFilesList.querySelector('button[data-conflict-action="open-editor"]').click();
    await new Promise((r) => setTimeout(r, 0));

    // Click resolve -> error path
    window.__TAURI__.core.invoke.mockRejectedValueOnce(new Error('read failed'));
    el.conflictFilesList.querySelector('.ghd-conflict-row[data-path="b.js"] button[data-conflict-action="resolve"]').click();
    await new Promise((r) => setTimeout(r, 0));

    // Click mark-resolved on c.js
    window.__TAURI__.core.invoke
      .mockResolvedValueOnce(undefined) // git_conflict_resolve
      .mockResolvedValueOnce({ operation: 'revert', conflicts: [{ path: 'b.js', markerCount: 1 }] }); // refreshConflictModal
    el.conflictFilesList.querySelector('.ghd-conflict-row[data-path="c.js"] button[data-conflict-action="mark-resolved"]').click();
    await new Promise((r) => setTimeout(r, 0));
    expect(el.conflictModalTitle.textContent).toContain('reverting');
    expect(el.conflictSummaryText.textContent).toContain('1 conflicted file remaining');

    // Click mark-resolved-unverified on big.txt (cancel then confirm)
    // First refresh with big.txt still active
    window.__TAURI__.core.invoke.mockResolvedValueOnce({
      operation: 'merge',
      conflicts: [{ path: 'big.txt', large: true, markerCount: null }],
    });
    await refreshConflictModal();
    expect(el.conflictAbortBtn.style.display).toBe('none');

    const confirmSpy = vi.spyOn(window, 'confirm');
    confirmSpy.mockReturnValueOnce(false);
    el.conflictFilesList.querySelector('.ghd-conflict-row[data-path="big.txt"] button[data-conflict-action="mark-resolved-unverified"]').click();

    confirmSpy.mockReturnValueOnce(true);
    window.__TAURI__.core.invoke
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce({ operation: '', conflicts: [] });
    el.conflictFilesList.querySelector('.ghd-conflict-row[data-path="big.txt"] button[data-conflict-action="mark-resolved-unverified"]').click();
    await new Promise((r) => setTimeout(r, 0));
    confirmSpy.mockRestore();
    expect(el.conflictContinueBtn.disabled).toBe(false);

    // Resolve editingFile ('a.js') clears editingFile; error path shows toast
    gitState.conflictModal.editingFile = 'a.js';
    window.__TAURI__.core.invoke
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce({ operation: 'cherry-pick', conflicts: [] });
    await resolveConflictStrategy('a.js', 'save', 'clean');
    expect(gitState.conflictModal.editingFile).toBeNull();

    window.__TAURI__.core.invoke.mockRejectedValueOnce(new Error('resolve failed'));
    await resolveConflictStrategy('a.js', 'save', 'clean');

    // refreshConflictModal error path
    window.__TAURI__.core.invoke.mockRejectedValueOnce(new Error('inspect failed'));
    await refreshConflictModal();

    // Non-button click & orphan button click in conflictFilesList -> ignored
    el.conflictFilesList.click();
    const orphanBtn = document.createElement('button');
    orphanBtn.dataset.conflictAction = 'resolve';
    el.conflictFilesList.appendChild(orphanBtn);
    orphanBtn.click();

    // Render with editingFile matching an active conflict & null data.conflicts fallback to cherry-pick
    gitState.conflictModal.editingFile = 'a.js';
    gitState.conflictModal.operation = '';
    window.__TAURI__.core.invoke.mockResolvedValueOnce({ operation: '', conflicts: null });
    await refreshConflictModal();
    gitState.conflictModal.trackedFiles = ['a.js'];
    gitState.conflictModal.activeConflicts = { 'a.js': { path: 'a.js', markerCount: 1 } };
    const { renderConflictFilesList } = await import('../js/conflicts.js');
    renderConflictFilesList();
    expect(el.conflictFilesList.textContent).toContain('Editing…');

    // openInlineConflictResolver with null content & null DOM element guards
    window.__TAURI__.core.invoke.mockResolvedValueOnce({ content: null });
    el.conflictFilesList.querySelector('button[data-conflict-action="resolve"]').click();
    await new Promise((r) => setTimeout(r, 0));

    // Close modal & render empty tracked files
    closeConflictModal();
    expect(gitState.conflictModal.open).toBe(false);
    renderConflictFilesList();
    expect(el.conflictFilesList.textContent).toContain('No conflicted files detected.');

    // Null DOM guards for conflictEditorSelect & conflictFilesList, plus openConflictModal without focusFilePath & known editor
    loadSettingsMock.mockReturnValue({ externalEditor: 'Visual Studio Code' });
    window.__TAURI__.core.invoke.mockResolvedValueOnce({ operation: 'rebase', conflicts: [] });
    await openConflictModal('rebase');

    // openInlineConflictResolver when conflictFilesList becomes null before resolve
    let resFile;
    window.__TAURI__.core.invoke.mockReturnValueOnce(new Promise((r) => { resFile = r; }));
    gitState.conflictModal.trackedFiles = ['a.js'];
    gitState.conflictModal.activeConflicts = { 'a.js': { path: 'a.js', markerCount: 1 } };
    renderConflictFilesList();
    el.conflictFilesList.querySelector('button[data-conflict-action="resolve"]').click();
    el.conflictEditorSelect = null;
    el.conflictFilesList = null;
    resFile({ content: 'clean' });
    await new Promise((r) => setTimeout(r, 0));
    window.dispatchEvent(new Event('git-studio-settings-changed'));
  });

  it('parses, truncates, renders, and applies conflict hunks for ours, theirs, and both', async () => {
    const { el } = await import('../js/dom.js');
    const { renderConflictHunks } = await import('../js/conflicts.js');

    // Empty text
    renderConflictHunks('');
    expect(el.resolverMarkerStatus.textContent).toContain('0 conflict markers remaining');

    // Nested <<<<<<< in state 1, 2 hunks, long lines & >2000 chars truncation, empty ours/theirs
    const longLines = Array.from({ length: 45 }, (_, i) => 'line ' + i).join('\n') + '\n';
    const longChars = 'x'.repeat(2100) + '\n';
    const content =
      '<<<<<<< ignored\n' +
      '<<<<<<< HEAD\n' +
      longLines +
      '=======\n' +
      longChars +
      '>>>>>>> branch\n' +
      'mid\n' +
      '<<<<<<< HEAD\n' +
      '=======\n' +
      '>>>>>>> branch\n';

    el.resolverTextarea.value = content;
    renderConflictHunks(content);
    expect(el.resolverMarkerStatus.textContent).toContain('2 conflict blocks remaining');
    expect(el.resolverHunks.textContent).toContain('preview truncated');
    expect(el.resolverHunks.textContent).toContain('(empty — current)');
    expect(el.resolverHunks.textContent).toContain('(empty — incoming)');

    // Click Accept Current on first hunk
    el.resolverHunks.querySelector('.ghd-hunk-card[data-hunk-idx="0"] .accept-ours').click();
    expect(el.resolverMarkerStatus.textContent).toContain('1 conflict block remaining');

    // Click Accept Incoming on remaining hunk
    el.resolverHunks.querySelector('.ghd-hunk-card[data-hunk-idx="0"] .accept-theirs').click();
    expect(el.resolverMarkerStatus.textContent).toContain('0 conflict markers remaining');

    // Accept Both (no trailing newline after >>>>>>>)
    const simple = '<<<<<<< HEAD\nA\n=======\nB\n>>>>>>> x';
    el.resolverTextarea.value = simple;
    renderConflictHunks(simple);
    el.resolverHunks.querySelector('.accept-both').click();
    expect(el.resolverTextarea.value).toBe('A\nB\n');

    // Non-button click, orphan button outside card, and card with out-of-range hunkIdx
    el.resolverHunks.click();
    const orphanChoice = document.createElement('button');
    orphanChoice.dataset.choice = 'ours';
    el.resolverHunks.appendChild(orphanChoice);
    orphanChoice.click();
    const badCard = document.createElement('div');
    badCard.className = 'ghd-hunk-card';
    badCard.dataset.hunkIdx = '99';
    const badBtn = document.createElement('button');
    badBtn.dataset.choice = 'ours';
    badCard.appendChild(badBtn);
    el.resolverHunks.appendChild(badCard);
    badBtn.click();
  });
});
