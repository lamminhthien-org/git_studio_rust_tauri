import { describe, it, expect, vi, beforeEach } from 'vitest';

function createWorktreesDom() {
  document.body.innerHTML = `
    <span id="gitWorktreesCount"></span>
    <div id="worktreeList"></div>
    <div id="gitWorktreeDetailHead"></div>
    <div id="gitWorktreeDetailBody"></div>
    <div id="toast"></div>
  `;
}

describe('worktrees', () => {
  beforeEach(() => {
    vi.resetModules();
    createWorktreesDom();
  });

  it('handles missing DOM elements cleanly', async () => {
    document.body.innerHTML = '';
    const { renderWorktreesList } = await import('../js/worktrees.js');
    expect(() => renderWorktreesList([])).not.toThrow();

    vi.resetModules();
    document.body.innerHTML = '<div id="worktreeList"></div>';
    const { renderWorktreesList: renderWithListOnly } = await import('../js/worktrees.js');
    expect(() => renderWithListOnly([])).not.toThrow();
  });

  it('renders empty and populated worktrees, labels, flags, and item selection', async () => {
    const { el } = await import('../js/dom.js');
    const { renderWorktreesList } = await import('../js/worktrees.js');

    // Non-array input treated as empty
    renderWorktreesList(null);
    expect(el.worktreesCount.textContent).toBe('');
    expect(el.worktreeList.textContent).toContain('No worktrees found.');
    expect(el.worktreeDetailHead.textContent).toBe('Select a worktree to inspect');

    const worktrees = [
      {
        path: '/repo/bare',
        isBare: true,
        isMain: true,
        head: 'abc123',
      },
      {
        path: '/repo/main',
        branch: 'main',
        isCurrent: true,
        isLocked: true,
        lockReason: 'in use',
        isPrunable: true,
        prunableReason: 'gone',
        head: 'def456',
      },
      {
        path: '/repo/detached',
        isDetached: true,
        head: '',
      },
      {
        path: '/repo/unknown',
      },
    ];

    renderWorktreesList(worktrees);
    expect(el.worktreesCount.textContent).toBe('(4)');
    const items = el.worktreeList.querySelectorAll('.worktree-item');
    expect(items.length).toBe(4);
    // isCurrent is auto-selected
    expect(items[1].classList.contains('active')).toBe(true);
    expect(el.worktreeDetailHead.textContent).toBe('main');
    expect(el.worktreeDetailBody.textContent).toContain('in use');
    expect(el.worktreeDetailBody.textContent).toContain('gone');

    // Click bare item
    items[0].click();
    expect(el.worktreeDetailHead.textContent).toBe('(bare)');

    // Click detached item (missing head -> N/A)
    el.worktreeList.querySelectorAll('.worktree-item')[2].click();
    expect(el.worktreeDetailHead.textContent).toBe('HEAD detached');
    expect(el.worktreeDetailBody.textContent).toContain('N/A');

    // Click unknown item (no flags)
    el.worktreeList.querySelectorAll('.worktree-item')[3].click();
    expect(el.worktreeDetailHead.textContent).toBe('(unknown)');
    expect(el.worktreeDetailBody.textContent).not.toContain('Flags:');

    // Falls back to first item when neither selected nor isCurrent matches
    renderWorktreesList([{ path: '/repo/only', branch: 'dev' }]);
    expect(el.worktreeDetailHead.textContent).toBe('dev');
  });

  it('refreshes worktrees via invoke and handles empty repoRoot, stale responses, and errors', async () => {
    const { gitState } = await import('../js/state.js');
    const { el } = await import('../js/dom.js');
    const { refreshGitWorktrees } = await import('../js/worktrees.js');

    // No repoRoot
    gitState.repoRoot = '';
    await refreshGitWorktrees();
    expect(el.worktreeList.textContent).toContain('No worktrees found.');

    // Success
    gitState.repoRoot = '/repo';
    window.__TAURI__.core.invoke.mockResolvedValueOnce([{ path: '/repo', branch: 'main', isCurrent: true }]);
    await refreshGitWorktrees();
    expect(window.__TAURI__.core.invoke).toHaveBeenCalledWith('git_worktrees', { repoPath: '/repo' });
    expect(el.worktreesCount.textContent).toBe('(1)');

    // Stale response when repoRoot changes mid-flight
    let resStale;
    window.__TAURI__.core.invoke.mockImplementationOnce(() => new Promise((r) => { resStale = r; }));
    const p = refreshGitWorktrees();
    gitState.repoRoot = '/other';
    resStale([{ path: '/repo', branch: 'old' }, { path: '/repo2', branch: 'old2' }]);
    await p;
    expect(el.worktreesCount.textContent).toBe('(1)');

    // Error
    window.__TAURI__.core.invoke.mockRejectedValueOnce(new Error('git failed'));
    await refreshGitWorktrees();
    expect(document.getElementById('toast').textContent).toBe('Worktrees error: git failed');
  });

  it('worktree actions and forms', async () => {
    document.body.innerHTML += '<div id="gitWorktreeActions"></div><div id="gitWorktreeForm"></div><button id="gitWorktreeAddBtn"></button>';
    const { gitState } = await import('../js/state.js');
    const { renderWorktreesList } = await import('../js/worktrees.js');
    const inv = window.__TAURI__.core.invoke;
    const form = () => document.getElementById('gitWorktreeForm');
    const act = () => document.getElementById('gitWorktreeActions');
    const btn = (root, t) => [...root.querySelectorAll('button')].find((b) => b.textContent === t);
    gitState.repoRoot = '/repo';
    inv.mockResolvedValue([]);

    // Add form: submit and cancel
    document.getElementById('gitWorktreeAddBtn').onclick();
    form().querySelectorAll('input')[0].value = '/p';
    form().querySelectorAll('input')[1].value = 'b';
    btn(form(), 'Create').onclick();
    await new Promise((r) => setTimeout(r, 0));
    expect(inv).toHaveBeenCalledWith('git_worktree_add', { repoPath: '/repo', path: '/p', branch: 'b', createBranch: true });
    expect(form().innerHTML).toBe('');
    document.getElementById('gitWorktreeAddBtn').onclick();
    btn(form(), 'Cancel').onclick();
    expect(form().innerHTML).toBe('');
    gitState.repoRoot = '';
    document.getElementById('gitWorktreeAddBtn').onclick();
    expect(form().innerHTML).toBe('');
    gitState.repoRoot = '/repo';

    const run = async (wt, label, setup) => {
      renderWorktreesList([wt]);
      btn(act(), label).onclick();
      if (setup) setup(form());
      const f = form();
      const okBtn = [...f.querySelectorAll('button')][0];
      okBtn.onclick();
      await new Promise((r) => setTimeout(r, 0));
    };
    const wt = { path: '/w', branch: 'feat' };
    await run(wt, 'Rename', (f) => { f.querySelector('input').value = 'new'; });
    expect(inv).toHaveBeenCalledWith('git_worktree_rename_branch', { repoPath: '/repo', oldBranch: 'feat', newBranch: 'new' });
    await run(wt, 'Move', (f) => { f.querySelector('input').value = '/n'; });
    expect(inv).toHaveBeenCalledWith('git_worktree_move', { repoPath: '/repo', path: '/w', newPath: '/n' });
    await run(wt, 'Lock', (f) => { f.querySelector('input').value = 'why'; });
    expect(inv).toHaveBeenCalledWith('git_worktree_lock', { repoPath: '/repo', path: '/w', lock: true, reason: 'why' });
    await run(wt, 'Delete', (f) => { f.querySelector('input').checked = true; });
    expect(inv).toHaveBeenCalledWith('git_worktree_remove', { repoPath: '/repo', path: '/w', force: true });

    // Locked -> Unlock, no branch -> no Rename
    renderWorktreesList([{ path: '/l', isLocked: true }]);
    expect(btn(act(), 'Rename')).toBeUndefined();
    btn(act(), 'Unlock').onclick();
    await new Promise((r) => setTimeout(r, 0));
    expect(inv).toHaveBeenCalledWith('git_worktree_lock', { repoPath: '/repo', path: '/l', lock: false, reason: '' });

    // Main and bare: no actions
    renderWorktreesList([{ path: '/m', isMain: true, branch: 'main' }]);
    expect(act().children.length).toBe(0);
    renderWorktreesList([{ path: '/b', isBare: true }]);
    expect(act().children.length).toBe(0);

    // Error path
    inv.mockRejectedValueOnce(new Error('boom'));
    renderWorktreesList([{ path: '/l', isLocked: true }]);
    btn(act(), 'Unlock').onclick();
    await new Promise((r) => setTimeout(r, 0));
    expect(document.getElementById('toast').textContent).toBe('Worktree error: boom');

    // Missing form container
    form().remove();
    document.getElementById('gitWorktreeAddBtn').onclick();
    renderWorktreesList([{ path: '/l', isLocked: true }]);
    btn(act(), 'Unlock').onclick();
    await new Promise((r) => setTimeout(r, 0));
  });
});
