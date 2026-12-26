import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const openPrDetailMock = vi.fn();
const mountPrDetailToModalMock = vi.fn();
const prUIMock = { modal: null };

vi.mock('../js/pull-requests.js', () => ({
  openPrDetail: (...args) => openPrDetailMock(...args),
  mountPrDetailToModal: (...args) => mountPrDetailToModalMock(...args),
  get prUI() {
    return prUIMock;
  },
}));

describe('ci', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.useFakeTimers();
    openPrDetailMock.mockReset();
    prUIMock.modal = document.createElement('div');
    Object.defineProperty(document, 'hidden', { value: false, configurable: true });
  });

  afterEach(() => {
    window.dispatchEvent(new Event('beforeunload'));
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('handles missing prBadge gracefully', async () => {
    document.body.innerHTML = '';
    const { updatePrBadge } = await import('../js/ci.js');
    expect(() => updatePrBadge({ pr: { number: 1 } })).not.toThrow();
  });

  it('updates PR badge, handles clicks, polls CI, notifies transitions, evicts cache, and handles visibility/unload', async () => {
    document.body.innerHTML = '<button id="gitPrBadge"></button><div id="toast"></div>';
    const badge = document.getElementById('gitPrBadge');

    const { appState, gitState } = await import('../js/state.js');
    const { pollBranchCi, updatePrBadge } = await import('../js/ci.js');

    // Badge click when no number
    badge.dataset.number = '';
    badge.onclick();
    expect(openPrDetailMock).not.toHaveBeenCalled();

    // updatePrBadge states
    updatePrBadge(null);
    expect(badge.style.display).toBe('none');
    expect(badge.dataset.number).toBe('');

    updatePrBadge({ pr: { number: 7 }, checks: { overall: 'success' } });
    expect(badge.style.display).toBe('');
    expect(badge.dataset.number).toBe('7');
    expect(badge.title).toContain('All checks passed');

    updatePrBadge({ pr: { number: 8 } });
    expect(badge.title).toContain('No checks');

    // Badge click with valid number
    badge.onclick();
    expect(prUIMock.modal.classList.contains('open')).toBe(true);
    expect(openPrDetailMock).toHaveBeenCalledWith(8, 'checks');

    // pollBranchCi early returns
    gitState.repoRoot = '';
    await pollBranchCi();
    expect(window.__TAURI__.core.invoke).not.toHaveBeenCalled();

    gitState.repoRoot = '/repo';
    gitState.branches = { current: 'main' };
    appState.repositories = [{ id: 'r1', accountId: 'acc1' }];
    appState.activeRepoId = 'r1';

    // Concurrent poll guard
    let resolveFirst;
    window.__TAURI__.core.invoke.mockImplementationOnce(
      () => new Promise((r) => { resolveFirst = r; })
    );
    const p1 = pollBranchCi();
    const p2 = pollBranchCi(); // skipped because ciPolling is true
    await p2;
    resolveFirst({
      pr: { number: 10, title: 'Fix bug', headSha: 'sha1' },
      checks: { overall: 'pending', items: [{ name: 'ci', state: 'pending' }] },
    });
    await p1;
    expect(window.__TAURI__.core.invoke).toHaveBeenCalledTimes(1);

    // Transition pending -> success
    window.__TAURI__.core.invoke.mockImplementation((cmd) => {
      if (cmd === 'pr_branch_status') {
        return Promise.resolve({
          pr: { number: 10, title: 'Fix bug', headSha: 'sha1' },
          checks: { overall: 'success', items: [{ name: 'ci', state: 'success' }] },
        });
      }
      if (cmd === 'notify_user') return Promise.reject(new Error('notify err'));
      return Promise.resolve();
    });
    await pollBranchCi();
    expect(document.getElementById('toast').textContent).toContain('All checks passed on #10 Fix bug');

    // Transition success -> failure with > 3 failed checks
    window.__TAURI__.core.invoke.mockImplementation((cmd) => {
      if (cmd === 'pr_branch_status') {
        return Promise.resolve({
          pr: { number: 10, title: 'Fix bug', headSha: 'sha1' },
          checks: {
            overall: 'failure',
            items: [
              { name: 'c1', state: 'failure' },
              { name: 'c2', state: 'failure' },
              { name: 'c3', state: 'failure' },
              { name: 'c4', state: 'failure' },
              { name: 'ok', state: 'success' },
            ],
          },
        });
      }
      return Promise.resolve();
    });
    await pollBranchCi();
    expect(document.getElementById('toast').textContent).toContain('c1, c2, c3 +1 more');

    // Transition failure -> failure with <= 3 failed checks (first change to pending, then failure)
    window.__TAURI__.core.invoke.mockResolvedValueOnce({
      pr: { number: 10, title: 'Fix bug', headSha: 'sha1' },
      checks: { overall: 'pending', items: [{ name: 'c1', state: 'pending' }] },
    });
    await pollBranchCi();
    window.__TAURI__.core.invoke.mockResolvedValueOnce({
      pr: { number: 10, title: 'Fix bug', headSha: 'sha1' },
      checks: { overall: 'failure', items: [{ name: 'c1', state: 'failure' }] },
    });
    await pollBranchCi();
    expect(document.getElementById('toast').textContent).toContain('❌ CI failed on #10 Fix bug — c1');

    // Checks with error or missing items
    window.__TAURI__.core.invoke.mockResolvedValueOnce({
      pr: { number: 10, title: 'Fix bug', headSha: 'sha1' },
      checks: { error: 'rate limited' },
    });
    await pollBranchCi();

    // Stale response when repo changes mid-flight
    let resolveStale;
    window.__TAURI__.core.invoke.mockImplementationOnce(
      () => new Promise((r) => { resolveStale = r; })
    );
    const staleP = pollBranchCi();
    gitState.repoRoot = '/other-repo';
    resolveStale({ pr: { number: 99 }, checks: { overall: 'success', items: [] } });
    await staleP;

    // Error while on same repo clears badge
    gitState.repoRoot = '/repo';
    appState.activeRepoId = null;
    window.__TAURI__.core.invoke.mockRejectedValueOnce(new Error('network'));
    await pollBranchCi();
    expect(badge.style.display).toBe('none');

    // Error while repo changed mid-flight does not clear badge
    updatePrBadge({ pr: { number: 5 }, checks: { overall: 'pending' } });
    let rejectStale;
    window.__TAURI__.core.invoke.mockImplementationOnce(
      () => new Promise((_r, rej) => { rejectStale = rej; })
    );
    const staleErrP = pollBranchCi();
    gitState.branches.current = 'other';
    rejectStale(new Error('fail'));
    await staleErrP;
    expect(badge.style.display).toBe('');

    // Eviction when ciSeen > 100
    gitState.branches.current = 'main';
    for (let i = 100; i <= 205; i++) {
      window.__TAURI__.core.invoke.mockResolvedValueOnce({
        pr: { number: i, title: `PR ${i}`, headSha: 'sha' },
        checks: { overall: 'pending', items: [] },
      });
      await pollBranchCi();
    }

    // visibilitychange when < 15000ms does not poll
    const callsBefore = window.__TAURI__.core.invoke.mock.calls.length;
    document.dispatchEvent(new Event('visibilitychange'));
    expect(window.__TAURI__.core.invoke.mock.calls.length).toBe(callsBefore);

    // visibilitychange after >= 15000ms polls
    vi.advanceTimersByTime(16000);
    window.__TAURI__.core.invoke.mockResolvedValueOnce(null);
    document.dispatchEvent(new Event('visibilitychange'));
    expect(window.__TAURI__.core.invoke.mock.calls.length).toBeGreaterThan(callsBefore);

    // beforeunload clears interval (and second call is safe when timer is null)
    window.dispatchEvent(new Event('beforeunload'));
    window.dispatchEvent(new Event('beforeunload'));
  });
});
