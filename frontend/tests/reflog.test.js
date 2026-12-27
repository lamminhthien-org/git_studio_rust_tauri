import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../js/diff.js', () => ({
  renderUnifiedDiff: vi.fn((container, diffText) => {
    container.textContent = diffText;
  }),
}));

const SAMPLE_ENTRIES = [
  {
    selector: 'HEAD@{0}',
    sha: 'aaaa1111bbbb2222cccc3333dddd4444eeee5555',
    shortSha: 'aaaa111',
    action: 'commit',
    message: 'Add reflog viewer',
    date: '2026-12-27T10:00:00Z',
    author: 'Alice',
  },
  {
    selector: 'HEAD@{1}',
    sha: '1111aaaa2222bbbb3333cccc4444dddd5555eeee',
    shortSha: '1111aaa',
    action: 'reset',
    message: 'moving to HEAD~1',
    date: '2026-12-26T09:00:00Z',
    author: 'Bob',
  },
];

function createReflogDom() {
  document.body.innerHTML = `
    <div id="reflogModal" class="hidden">
      <button id="reflogModalCloseBtn"></button>
      <input id="reflogFilterInput" />
      <button id="reflogRefreshBtn"></button>
      <div id="reflogList"></div>
      <div id="reflogDiffHead"></div>
      <div id="reflogDiffBody"></div>
    </div>
    <div id="toast"></div>
  `;
}

describe('reflog', () => {
  beforeEach(() => {
    vi.resetModules();
    createReflogDom();
  });

  it('opens and closes the reflog modal and loads entries', async () => {
    window.__TAURI__.core.invoke.mockResolvedValueOnce(SAMPLE_ENTRIES);
    const { gitState } = await import('../js/state.js');
    gitState.repoRoot = '/repo/test';

    const { openReflogModal, closeReflogModal } = await import('../js/reflog.js');
    await openReflogModal();

    const modal = document.getElementById('reflogModal');
    expect(modal.classList.contains('hidden')).toBe(false);
    expect(window.__TAURI__.core.invoke).toHaveBeenCalledWith('git_list_reflog', {
      repoPath: '/repo/test',
      limit: 200,
    });

    const items = document.querySelectorAll('.reflog-item');
    expect(items.length).toBe(2);
    expect(items[0].textContent).toContain('HEAD@{0}');
    expect(items[0].textContent).toContain('commit');
    expect(items[0].textContent).toContain('Add reflog viewer');
    expect(items[0].textContent).toContain('aaaa111');

    closeReflogModal();
    expect(modal.classList.contains('hidden')).toBe(true);
  });

  it('handles empty repoRoot gracefully in loadReflog', async () => {
    const { gitState } = await import('../js/state.js');
    gitState.repoRoot = '';

    const { loadReflog } = await import('../js/reflog.js');
    const result = await loadReflog();
    expect(result).toEqual([]);
    expect(document.getElementById('reflogList').textContent).toContain('No repository open.');
  });

  it('filters reflog entries by selector, action, message, or SHA', async () => {
    window.__TAURI__.core.invoke.mockResolvedValueOnce(SAMPLE_ENTRIES);
    const { gitState } = await import('../js/state.js');
    gitState.repoRoot = '/repo/test';

    const { initReflogModal, openReflogModal } = await import('../js/reflog.js');
    initReflogModal({});
    await openReflogModal();

    const filterInput = document.getElementById('reflogFilterInput');

    filterInput.value = 'reset';
    filterInput.dispatchEvent(new Event('input'));
    expect(document.querySelectorAll('.reflog-item').length).toBe(1);
    expect(document.querySelector('.reflog-item').textContent).toContain('HEAD@{1}');

    filterInput.value = 'aaaa111';
    filterInput.dispatchEvent(new Event('input'));
    expect(document.querySelectorAll('.reflog-item').length).toBe(1);
    expect(document.querySelector('.reflog-item').textContent).toContain('HEAD@{0}');

    filterInput.value = 'nonexistent-query';
    filterInput.dispatchEvent(new Event('input'));
    expect(document.querySelectorAll('.reflog-item').length).toBe(0);
    expect(document.getElementById('reflogList').textContent).toContain('No reflog entries found.');
  });

  it('previews commit diff when clicking an entry', async () => {
    window.__TAURI__.core.invoke
      .mockResolvedValueOnce(SAMPLE_ENTRIES)
      .mockResolvedValueOnce('diff --git a/a.txt b/a.txt\n@@ -1 +1 @@\n-old\n+new\n');

    const { gitState } = await import('../js/state.js');
    gitState.repoRoot = '/repo/test';

    const { openReflogModal } = await import('../js/reflog.js');
    await openReflogModal();

    const firstItem = document.querySelectorAll('.reflog-item')[0];
    firstItem.click();

    await vi.waitFor(() => {
      expect(window.__TAURI__.core.invoke).toHaveBeenCalledWith('git_commit_diff', {
        repoPath: '/repo/test',
        sha: SAMPLE_ENTRIES[0].sha,
      });
    });

    expect(firstItem.classList.contains('active')).toBe(true);
    expect(document.getElementById('reflogDiffHead').textContent).toContain('HEAD@{0}');
    expect(document.getElementById('reflogDiffBody').textContent).toContain('new');
  });

  it('performs checkout recovery and triggers onRecovered callback', async () => {
    window.__TAURI__.core.invoke
      .mockResolvedValueOnce(SAMPLE_ENTRIES)
      .mockResolvedValueOnce(undefined);

    const { gitState } = await import('../js/state.js');
    gitState.repoRoot = '/repo/test';

    const onRecovered = vi.fn();
    const { initReflogModal, openReflogModal } = await import('../js/reflog.js');
    initReflogModal({ onRecovered });
    await openReflogModal();

    document.querySelector('.reflog-checkout-btn').click();

    await vi.waitFor(() => {
      expect(window.__TAURI__.core.invoke).toHaveBeenCalledWith('git_checkout_commit', {
        repoPath: '/repo/test',
        sha: SAMPLE_ENTRIES[0].sha,
      });
      expect(onRecovered).toHaveBeenCalledTimes(1);
    });
  });

  it('performs mixed reset recovery and triggers onRecovered callback', async () => {
    window.__TAURI__.core.invoke
      .mockResolvedValueOnce(SAMPLE_ENTRIES)
      .mockResolvedValueOnce(undefined);

    const { gitState } = await import('../js/state.js');
    gitState.repoRoot = '/repo/test';

    const onRecovered = vi.fn();
    const { initReflogModal, openReflogModal } = await import('../js/reflog.js');
    initReflogModal({ onRecovered });
    await openReflogModal();

    document.querySelector('.reflog-reset-btn').click();

    await vi.waitFor(() => {
      expect(window.__TAURI__.core.invoke).toHaveBeenCalledWith('git_reset_to_commit', {
        repoPath: '/repo/test',
        sha: SAMPLE_ENTRIES[0].sha,
        mode: 'mixed',
      });
      expect(onRecovered).toHaveBeenCalledTimes(1);
    });
  });

  it('performs branch recovery via prompt and triggers onRecovered callback', async () => {
    window.__TAURI__.core.invoke
      .mockResolvedValueOnce(SAMPLE_ENTRIES)
      .mockResolvedValueOnce('Created branch');

    const promptSpy = vi.spyOn(window, 'prompt').mockReturnValueOnce('recovery-fix');

    const { gitState } = await import('../js/state.js');
    gitState.repoRoot = '/repo/test';

    const onRecovered = vi.fn();
    const { initReflogModal, openReflogModal } = await import('../js/reflog.js');
    initReflogModal({ onRecovered });
    await openReflogModal();

    document.querySelector('.reflog-branch-btn').click();

    await vi.waitFor(() => {
      expect(window.__TAURI__.core.invoke).toHaveBeenCalledWith('git_recover_reflog_branch', {
        repoPath: '/repo/test',
        branchName: 'recovery-fix',
        targetSha: SAMPLE_ENTRIES[0].sha,
      });
      expect(onRecovered).toHaveBeenCalledTimes(1);
    });

    promptSpy.mockRestore();
  });

  it('cancels branch recovery when prompt returns null', async () => {
    window.__TAURI__.core.invoke.mockResolvedValueOnce(SAMPLE_ENTRIES);
    const promptSpy = vi.spyOn(window, 'prompt').mockReturnValueOnce(null);

    const { gitState } = await import('../js/state.js');
    gitState.repoRoot = '/repo/test';

    const onRecovered = vi.fn();
    const { initReflogModal, openReflogModal } = await import('../js/reflog.js');
    initReflogModal({ onRecovered });
    await openReflogModal();

    document.querySelector('.reflog-branch-btn').click();
    expect(window.__TAURI__.core.invoke).toHaveBeenCalledTimes(1);
    expect(onRecovered).not.toHaveBeenCalled();

    promptSpy.mockRestore();
  });
});
