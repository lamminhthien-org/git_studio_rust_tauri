import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockInvoke = vi.fn();

vi.mock('../js/utils.js', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    invoke: (...args) => mockInvoke(...args),
  };
});

vi.mock('../js/diff.js', () => ({
  renderUnifiedDiff: vi.fn((container, diffText, filePath) => {
    container.innerHTML = `<pre class="mock-diff" data-file="${filePath}">${diffText}</pre>`;
  }),
}));

import { gitState } from '../js/state.js';
import { renderUnifiedDiff } from '../js/diff.js';
import { openBlameModal, closeBlameModal, initBlameModal } from '../js/blame.js';

function setupDom() {
  document.body.innerHTML = `
    <div id="toast"></div>
    <div id="blameModal" class="modal hidden">
      <div class="modal-content">
        <div class="modal-header">
          <h3 id="blameModalTitle"></h3>
          <button id="blameModeBlameBtn" type="button">Blame</button>
          <button id="blameModeHistoryBtn" type="button">History</button>
          <button id="blameModalCloseBtn" type="button">Close</button>
        </div>
        <div id="blameModalBody"></div>
      </div>
    </div>
  `;
}

describe('blame.js', () => {
  beforeEach(() => {
    setupDom();
    gitState.repoRoot = '/tmp/test-repo';
    vi.clearAllMocks();
  });

  it('opens in blame mode and renders blame lines', async () => {
    mockInvoke.mockResolvedValueOnce([
      {
        lineNumber: 1,
        sha: '1111111aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
        shortSha: '1111111',
        author: 'Alice',
        date: '2026-01-10',
        summary: 'Initial commit',
        content: 'const x = 1 < 2;',
      },
      {
        lineNumber: 2,
        sha: '2222222bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
        shortSha: '2222222',
        author: 'Bob',
        date: '2026-01-12',
        summary: 'Add y',
        content: 'const y = 3;',
      },
    ]);

    await openBlameModal('src/app.js', 'blame');

    expect(mockInvoke).toHaveBeenCalledWith('git_blame_file', {
      repoPath: '/tmp/test-repo',
      filePath: 'src/app.js',
    });

    const modal = document.getElementById('blameModal');
    expect(modal.classList.contains('hidden')).toBe(false);
    expect(document.getElementById('blameModalTitle').textContent).toBe('src/app.js');

    const rows = document.querySelectorAll('.blame-row');
    expect(rows.length).toBe(2);
    expect(rows[0].querySelector('.blame-line-num').textContent).toBe('1');
    expect(rows[0].querySelector('.blame-sha-btn').textContent).toBe('1111111');
    expect(rows[0].querySelector('.blame-author').textContent).toBe('Alice');
    expect(rows[0].querySelector('.blame-date').textContent).toBe('2026-01-10');
    expect(rows[0].querySelector('.blame-code code').textContent).toBe('const x = 1 < 2;');
  });

  it('opens in history mode, lists commits, and loads commit diff on click', async () => {
    const entries = [
      {
        sha: 'aaaa1111aaaa1111aaaa1111aaaa1111aaaa1111',
        shortSha: 'aaaa111',
        author: 'Alice',
        date: '2026-02-02',
        subject: 'Second commit',
      },
      {
        sha: 'bbbb2222bbbb2222bbbb2222bbbb2222bbbb2222',
        shortSha: 'bbbb222',
        author: 'Bob',
        date: '2026-02-01',
        subject: 'First commit',
      },
    ];

    mockInvoke
      .mockResolvedValueOnce(entries)
      .mockResolvedValueOnce('diff --git a/src/app.js b/src/app.js\n+second')
      .mockResolvedValueOnce('diff --git a/src/app.js b/src/app.js\n+first');

    await openBlameModal('src/app.js', 'history');

    expect(mockInvoke).toHaveBeenNthCalledWith(1, 'git_file_history', {
      repoPath: '/tmp/test-repo',
      filePath: 'src/app.js',
      limit: 100,
    });
    expect(mockInvoke).toHaveBeenNthCalledWith(2, 'git_commit_diff', {
      repoPath: '/tmp/test-repo',
      sha: entries[0].sha,
    });
    expect(renderUnifiedDiff).toHaveBeenCalledWith(
      expect.any(HTMLElement),
      'diff --git a/src/app.js b/src/app.js\n+second',
      'src/app.js'
    );

    const items = document.querySelectorAll('.blame-history-item');
    expect(items.length).toBe(2);
    expect(items[0].classList.contains('active')).toBe(true);

    // Click second commit to view its diff
    items[1].click();
    await new Promise((r) => setTimeout(r, 0));

    expect(mockInvoke).toHaveBeenNthCalledWith(3, 'git_commit_diff', {
      repoPath: '/tmp/test-repo',
      sha: entries[1].sha,
    });
    expect(items[1].classList.contains('active')).toBe(true);
    expect(items[0].classList.contains('active')).toBe(false);
  });

  it('switches between blame and history modes and closes modal', async () => {
    initBlameModal();

    mockInvoke
      .mockResolvedValueOnce([
        {
          lineNumber: 1,
          sha: '1111111aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
          shortSha: '1111111',
          author: 'Alice',
          date: '2026-01-10',
          summary: 'Init',
          content: 'hello',
        },
      ])
      .mockResolvedValueOnce([
        {
          sha: '1111111aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
          shortSha: '1111111',
          author: 'Alice',
          date: '2026-01-10',
          subject: 'Init',
        },
      ])
      .mockResolvedValueOnce('diff --git a/README.md b/README.md\n+hello');

    await openBlameModal('README.md', 'blame');
    expect(document.getElementById('blameModeBlameBtn').classList.contains('active')).toBe(true);

    // Click SHA in blame mode to inspect commit diff in history mode
    document.querySelector('.blame-sha-btn').click();
    await new Promise((r) => setTimeout(r, 0));

    expect(document.getElementById('blameModeHistoryBtn').classList.contains('active')).toBe(true);
    expect(mockInvoke).toHaveBeenCalledWith('git_file_history', {
      repoPath: '/tmp/test-repo',
      filePath: 'README.md',
      limit: 100,
    });

    // Close modal
    closeBlameModal();
    expect(document.getElementById('blameModal').classList.contains('hidden')).toBe(true);
  });
});
