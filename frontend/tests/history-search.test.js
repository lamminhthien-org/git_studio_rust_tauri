import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const invokeMock = vi.fn();

vi.mock('../js/utils.js', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    invoke: (...args) => invokeMock(...args),
  };
});

import { gitState } from '../js/state.js';
import {
  clearHistorySearch,
  hasActiveHistorySearch,
  initHistorySearch,
  runHistorySearch,
} from '../js/history-search.js';

function setupDom() {
  document.body.innerHTML = `
    <div id="gitTabHistory">
      <select id="historyBranchSelect">
        <option value="main" selected>main</option>
        <option value="feature/test">feature/test</option>
      </select>
      <input id="gitHistorySearchInput" type="text" />
      <input id="gitHistoryAuthorInput" type="text" />
      <input id="gitHistoryPathInput" type="text" />
      <button id="gitHistorySearchClearBtn" type="button">Clear</button>
      <div id="gitHistorySearchStatus"></div>
    </div>
  `;
}

describe('history-search', () => {
  let onResults;
  let onClear;

  beforeEach(() => {
    vi.useFakeTimers();
    invokeMock.mockReset();
    setupDom();
    gitState.repoRoot = '/tmp/test-repo';
    gitState.branches = { current: 'main', local: [], remote: [] };
    onResults = vi.fn();
    onClear = vi.fn();
    initHistorySearch({ onResults, onClear });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('reports hasActiveHistorySearch accurately', () => {
    expect(hasActiveHistorySearch()).toBe(false);
    document.getElementById('gitHistorySearchInput').value = 'fix';
    expect(hasActiveHistorySearch()).toBe(true);
    document.getElementById('gitHistorySearchInput').value = '   ';
    expect(hasActiveHistorySearch()).toBe(false);
    document.getElementById('gitHistoryAuthorInput').value = 'Alice';
    expect(hasActiveHistorySearch()).toBe(true);
    document.getElementById('gitHistoryAuthorInput').value = '';
    document.getElementById('gitHistoryPathInput').value = 'src/main.rs';
    expect(hasActiveHistorySearch()).toBe(true);
  });

  it('invokes git_search_commits with all filters and updates status', async () => {
    const mockCommits = [
      { sha: 'abc1234', shortSha: 'abc1234', subject: 'Fix auth', author: 'Alice' },
      { sha: 'def5678', shortSha: 'def5678', subject: 'Fix auth 2', author: 'Alice' },
      { sha: '999aaaa', shortSha: '999aaaa', subject: 'Fix auth 3', author: 'Alice' },
    ];
    invokeMock.mockResolvedValueOnce(mockCommits);

    document.getElementById('gitHistorySearchInput').value = 'auth';
    document.getElementById('gitHistoryAuthorInput').value = 'Alice';
    document.getElementById('gitHistoryPathInput').value = 'src/auth.rs';

    await runHistorySearch();

    expect(invokeMock).toHaveBeenCalledWith('git_search_commits', {
      repoPath: '/tmp/test-repo',
      branch: 'main',
      query: 'auth',
      author: 'Alice',
      pathFilter: 'src/auth.rs',
      limit: 100,
    });
    expect(onResults).toHaveBeenCalledWith(mockCommits);
    expect(document.getElementById('gitHistorySearchStatus').textContent).toBe('3 matching commits');
  });

  it('formats singular and zero match status messages', async () => {
    invokeMock.mockResolvedValueOnce([{ sha: 'abc1234', subject: 'One' }]);
    document.getElementById('gitHistorySearchInput').value = 'One';
    await runHistorySearch();
    expect(document.getElementById('gitHistorySearchStatus').textContent).toBe('1 matching commit');

    invokeMock.mockResolvedValueOnce([]);
    document.getElementById('gitHistorySearchInput').value = 'Nonexistent';
    await runHistorySearch();
    expect(document.getElementById('gitHistorySearchStatus').textContent).toBe('No matching commits');
  });

  it('debounces typing by 200ms', async () => {
    invokeMock.mockResolvedValue([{ sha: '1111111', subject: 'Debounced' }]);
    const input = document.getElementById('gitHistorySearchInput');

    input.value = 'd';
    input.dispatchEvent(new Event('input'));
    vi.advanceTimersByTime(100);
    expect(invokeMock).not.toHaveBeenCalled();

    input.value = 'deb';
    input.dispatchEvent(new Event('input'));
    vi.advanceTimersByTime(199);
    expect(invokeMock).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1);
    await Promise.resolve();

    expect(invokeMock).toHaveBeenCalledTimes(1);
    expect(invokeMock).toHaveBeenCalledWith('git_search_commits', {
      repoPath: '/tmp/test-repo',
      branch: 'main',
      query: 'deb',
      author: null,
      pathFilter: null,
      limit: 100,
    });
  });

  it('runs immediately on Enter key and cancels pending debounce', async () => {
    invokeMock.mockResolvedValue([{ sha: '2222222', subject: 'Immediate' }]);
    const input = document.getElementById('gitHistorySearchInput');

    input.value = 'enter';
    input.dispatchEvent(new Event('input'));
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await Promise.resolve();

    expect(invokeMock).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(300);
    await Promise.resolve();
    expect(invokeMock).toHaveBeenCalledTimes(1);
  });

  it('clears all inputs and calls onClear when clear button is clicked', () => {
    document.getElementById('gitHistorySearchInput').value = 'fix';
    document.getElementById('gitHistoryAuthorInput').value = 'Bob';
    document.getElementById('gitHistoryPathInput').value = 'README.md';
    document.getElementById('gitHistorySearchStatus').textContent = '2 matching commits';

    document.getElementById('gitHistorySearchClearBtn').click();

    expect(document.getElementById('gitHistorySearchInput').value).toBe('');
    expect(document.getElementById('gitHistoryAuthorInput').value).toBe('');
    expect(document.getElementById('gitHistoryPathInput').value).toBe('');
    expect(document.getElementById('gitHistorySearchStatus').textContent).toBe('');
    expect(hasActiveHistorySearch()).toBe(false);
    expect(onClear).toHaveBeenCalledTimes(1);
  });

  it('resets and calls onClear when all inputs are cleared via typing or runHistorySearch', async () => {
    const input = document.getElementById('gitHistorySearchInput');
    input.value = 'fix';
    input.dispatchEvent(new Event('input'));

    input.value = '';
    input.dispatchEvent(new Event('input'));

    expect(onClear).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(300);
    expect(invokeMock).not.toHaveBeenCalled();

    await runHistorySearch();
    expect(onClear).toHaveBeenCalledTimes(2);
    expect(invokeMock).not.toHaveBeenCalled();
  });

  it('clearHistorySearch programmatically resets state', () => {
    document.getElementById('gitHistorySearchInput').value = 'query';
    clearHistorySearch();
    expect(document.getElementById('gitHistorySearchInput').value).toBe('');
    expect(onClear).toHaveBeenCalledTimes(1);
  });
});
