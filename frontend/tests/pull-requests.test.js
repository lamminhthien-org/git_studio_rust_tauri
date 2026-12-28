import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('../js/repository.js', () => ({
  withLoading: vi.fn((_btn, fn) => fn()),
}));
vi.mock('../js/stashes-sync.js', () => ({
  refreshAllGit: vi.fn(),
}));
vi.mock('../js/ci.js', () => ({
  pollBranchCi: vi.fn(),
}));
vi.mock('../js/feature-flags.js', () => ({
  isFeatureEnabled: vi.fn(() => true),
}));
vi.mock('../js/tabs.js', () => ({
  isPrTabActive: vi.fn(() => false),
  openPrTab: vi.fn(async () => {}),
}));
vi.mock('../js/syntax.js', () => ({
  detectLanguage: vi.fn(() => 'js'),
  highlightCodeLine: vi.fn((s) => s),
}));

function setupPrDom() {
  document.body.className = '';
  document.body.innerHTML = `
    <button id="gitPrOpenBtn"></button>
    <div id="prModal">
      <div class="ghd-dialog">
        <div id="prModalTitle"></div>
        <button id="prBackBtn"></button>
        <button id="prRefreshBtn"></button>
        <button id="prOpenWebBtn"></button>
        <button id="prAttachTabBtn"></button>
        <button id="prPopoutBtn"></button>
        <button id="prCloseBtn"></button>
        <div id="prListView">
          <input id="prFilterInput" />
          <div id="prStateSeg">
            <button data-pr-state="open" class="active">Open</button>
            <button data-pr-state="closed">Closed</button>
            <button data-pr-state="all">All</button>
          </div>
          <button id="prNewBtn"></button>
          <div id="prList"></div>
        </div>
        <div id="prDetailView"></div>
        <div id="prCreateView" style="display:none"></div>
      </div>
    </div>
    <div id="prTabTitle"></div>
    <div id="prTabBody"></div>
    <button id="prTabRefreshBtn"></button>
    <button id="prTabOpenWebBtn"></button>
  `;
}

if (!Element.prototype.scrollIntoView) {
  Element.prototype.scrollIntoView = vi.fn();
}
if (!globalThis.CSS || !globalThis.CSS.escape) {
  globalThis.CSS = { escape: (s) => String(s) };
}

let prMod;
let stateMod;
let tabsMod;
let flagsMod;

async function initFreshPrModule() {
  vi.resetModules();
  setupPrDom();
  stateMod = await import('../js/state.js');
  tabsMod = await import('../js/tabs.js');
  flagsMod = await import('../js/feature-flags.js');
  prMod = await import('../js/pull-requests.js');
  stateMod.appState.repositories = [{ id: 'r1', name: 'my-repo', path: '/repo', accountId: 'acc1' }];
  stateMod.appState.activeRepoId = 'r1';
  stateMod.gitState.repoRoot = '/repo';
  stateMod.gitState.branches = null;
  stateMod.gitState.currentBranch = 'feature';
  stateMod.gitState.status = { branch: 'feature' };
}

describe('pull-requests.js', () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    vi.useRealTimers();
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
    await initFreshPrModule();
  });

  afterEach(() => {
    prMod.closePrModal();
    vi.useRealTimers();
  });

  it('opens/closes modal, standalone, popout, web button, and tab attachment', async () => {
    // No active repo -> openPrModal / openCreatePrModal return early
    stateMod.appState.activeRepoId = null;
    prMod.openPrModal();
    prMod.openCreatePrModal();
    expect(prMod.prUI.modal.classList.contains('open')).toBe(false);

    // Popout with no repoPath returns early
    stateMod.gitState.repoRoot = null;
    await prMod.prUI.popoutBtn.onclick();
    expect(window.__TAURI__.core.invoke).not.toHaveBeenCalled();

    // Restore active repo
    stateMod.appState.activeRepoId = 'r1';
    stateMod.gitState.repoRoot = '/repo';

    // openPrModal loads list
    window.__TAURI__.core.invoke.mockResolvedValueOnce({
      pulls: [
        {
          number: 1,
          title: 'First PR',
          author: 'alice',
          headRef: 'feat',
          baseRef: 'main',
          state: 'open',
          draft: true,
          merged: false,
          createdAt: new Date(Date.now() - 30 * 1000).toISOString(),
          labels: [{ name: 'bug' }],
        },
        {
          number: 2,
          title: 'Merged PR',
          author: 'bob',
          headRef: 'fix',
          baseRef: 'main',
          state: 'closed',
          draft: false,
          merged: true,
          createdAt: new Date(Date.now() - 400 * 86400 * 1000).toISOString(),
          labels: null,
        },
        {
          number: 3,
          title: 'Closed PR',
          author: 'carol',
          headRef: 'old',
          baseRef: 'main',
          state: 'closed',
          draft: false,
          merged: false,
          createdAt: null,
        },
      ],
      webUrl: 'https://github.com/octo/repo',
    });

    prMod.openPrModal();
    await vi.waitFor(() => {
      expect(document.querySelectorAll('.pr-row').length).toBe(3);
    });

    // Web button in list mode
    prMod.prUI.webBtn.onclick();
    expect(window.__TAURI__.opener.openUrl).toHaveBeenCalledWith('https://github.com/octo/repo/pulls');

    // Refresh button in list mode
    window.__TAURI__.core.invoke.mockResolvedValueOnce({ pulls: [], webUrl: '' });
    await prMod.prUI.refreshBtn.onclick();
    expect(document.getElementById('prList').textContent).toContain('No pull requests found.');

    // Web button when no webUrl does nothing
    window.__TAURI__.opener.openUrl.mockClear();
    prMod.prUI.webBtn.onclick();
    expect(window.__TAURI__.opener.openUrl).not.toHaveBeenCalled();

    // State segmented control
    document.getElementById('prStateSeg').click(); // non-button
    window.__TAURI__.core.invoke.mockRejectedValueOnce(new Error('list err'));
    document.querySelector('[data-pr-state="closed"]').click();
    await vi.waitFor(() => {
      expect(document.getElementById('prList').textContent).toContain('list err');
    });

    // Backdrop click closes modal (unless standalone)
    document.body.classList.add('pr-standalone-window');
    prMod.prUI.modal.onclick({ target: prMod.prUI.modal });
    expect(prMod.prUI.modal.classList.contains('open')).toBe(true);
    document.body.classList.remove('pr-standalone-window');
    prMod.prUI.modal.onclick({ target: prMod.prUI.modal });
    expect(prMod.prUI.modal.classList.contains('open')).toBe(false);

    // Popout success & error
    prMod.prUI.modal.classList.add('open');
    window.__TAURI__.core.invoke.mockResolvedValueOnce(undefined);
    await prMod.prUI.popoutBtn.onclick();
    expect(prMod.prUI.modal.classList.contains('open')).toBe(false);

    window.__TAURI__.core.invoke.mockRejectedValueOnce(new Error('popout err'));
    await prMod.prUI.popoutBtn.onclick();

    // openPrStandalone without prNumber and with prNumber
    window.__TAURI__.core.invoke.mockResolvedValueOnce({ pulls: [], webUrl: '' });
    prMod.openPrStandalone();
    expect(prMod.prUI.popoutBtn.style.display).toBe('none');
    expect(prMod.prUI.closeBtn.style.display).toBe('none');

    window.__TAURI__.core.invoke.mockRejectedValueOnce(new Error('detail err'));
    prMod.openPrStandalone(42);
    await vi.waitFor(() => {
      expect(document.getElementById('prDetailView').textContent).toContain('detail err');
    });
  });

  it('filters PR list and handles stale list responses', async () => {
    vi.useFakeTimers();
    let resolveFirst;
    window.__TAURI__.core.invoke
      .mockImplementationOnce(() => new Promise((r) => { resolveFirst = r; }))
      .mockResolvedValueOnce({
        pulls: [
          {
            number: 10,
            title: 'Alpha feature',
            author: 'dev',
            headRef: 'alpha',
            baseRef: 'main',
            state: 'open',
            draft: false,
            merged: false,
            createdAt: new Date(Date.now() - 2 * 60 * 1000).toISOString(),
          },
        ],
        webUrl: 'https://github.com/octo/repo',
      });

    prMod.openPrModal();
    prMod.prUI.refreshBtn.onclick();
    resolveFirst({ pulls: [], webUrl: '' });
    await vi.waitFor(() => {
      expect(document.querySelectorAll('.pr-row').length).toBe(1);
    });

    // Filter matching & non-matching
    prMod.prUI.filter.value = 'nomatch';
    prMod.prUI.filter.oninput();
    vi.advanceTimersByTime(150);
    expect(document.getElementById('prList').textContent).toContain('No pull requests found.');

    prMod.prUI.filter.value = 'alpha';
    prMod.prUI.filter.oninput();
    vi.advanceTimersByTime(150);
    expect(document.querySelectorAll('.pr-row').length).toBe(1);

    // Click row opens detail
    window.__TAURI__.core.invoke.mockRejectedValueOnce(new Error('stop'));
    document.querySelector('.pr-row').click();
    await vi.waitFor(() => {
      expect(document.getElementById('prDetailView').textContent).toContain('stop');
    });
  });

  it('creates a pull request and handles branch formats and errors', async () => {
    // Object branches with local & remote
    window.__TAURI__.core.invoke.mockResolvedValueOnce({
      current: 'feat/x',
      local: [{ name: 'feat/x' }, { name: 'main' }],
      remote: [{ name: 'origin/HEAD' }, { name: 'origin/main' }, { name: 'origin/release' }],
    });
    prMod.openCreatePrModal();
    await vi.waitFor(() => {
      expect(document.getElementById('prCreateForm')).not.toBeNull();
    });
    expect(document.getElementById('prCreateHead').value).toBe('feat/x');
    expect(document.getElementById('prCreateBase').value).toBe('main');

    // Submit error
    document.getElementById('prCreateTitle').value = 'My PR';
    document.getElementById('prCreateBody').value = 'Body';
    document.getElementById('prCreateDraft').checked = true;
    window.__TAURI__.core.invoke.mockRejectedValueOnce(new Error('create failed'));
    document.getElementById('prCreateForm').onsubmit({ preventDefault: vi.fn() });
    await vi.waitFor(() => {
      expect(document.getElementById('prCreateError').textContent).toBe('create failed');
    });

    // Submit success
    window.__TAURI__.core.invoke
      .mockResolvedValueOnce({ number: 77 })
      .mockRejectedValueOnce(new Error('detail stop'));
    document.getElementById('prCreateForm').onsubmit({ preventDefault: vi.fn() });
    await vi.waitFor(() => {
      expect(prMod.prUI.title.textContent).toBe('🔃 Pull Request #77');
    });

    // Array branches (strings + objects) & master fallback
    stateMod.gitState.currentBranch = 'custom-not-in-list';
    window.__TAURI__.core.invoke.mockResolvedValueOnce(['master', { name: 'dev' }]);
    prMod.openCreatePrModal();
    await vi.waitFor(() => {
      expect(document.getElementById('prCreateBase').value).toBe('master');
    });
    expect(document.getElementById('prCreateHead').value).toBe('custom-not-in-list');

    // git_branches fails -> empty branches fallback
    stateMod.gitState.branches = null;
    stateMod.gitState.currentBranch = null;
    stateMod.gitState.status = null;
    window.__TAURI__.core.invoke.mockRejectedValueOnce(new Error('git err'));
    prMod.openCreatePrModal();
    await vi.waitFor(() => {
      expect(document.getElementById('prCreateHead').innerHTML).toContain('Select branch...');
    });

    // Cancel button returns to list
    window.__TAURI__.core.invoke.mockResolvedValueOnce({ pulls: [], webUrl: '' });
    document.getElementById('prCreateCancelBtn').click();
    expect(prMod.prUI.listView.style.display).toBe('');

    // Abort if createView hidden while awaiting git_branches
    let resolveBranches;
    window.__TAURI__.core.invoke.mockImplementationOnce(() => new Promise((r) => { resolveBranches = r; }));
    prMod.openCreatePrModal();
    prMod.prUI.createView.style.display = 'none';
    resolveBranches([]);
    await Promise.resolve();
  });

  it('renders PR detail, markdown, comments, merge boxes, and close/reopen actions', async () => {
    const mdBody = [
      '# Heading 1',
      '## Heading 2',
      '',
      '---',
      '',
      '> Quoted text',
      '',
      '```js',
      'const x = 1;',
      '```',
      '',
      '| Col A | Col B |',
      '| --- | --- |',
      '| val1 |',
      '',
      '- [x] Done task',
      '- [ ] Todo task',
      '- Plain item',
      '',
      '1. First',
      '2. Second',
      '',
      'Line 1 with `code` **bold** __bold2__ ~~strike~~ *em* _em2_',
      'Safe img <img src="https://example.com/a.png" alt="pic" /> <img src="https://example.com/b.png" /> unsafe <img src="javascript:alert(1)" />',
      'Md img ![alt](https://example.com/c.png) ![bad](javascript:alert(1))',
      'Md link [click](https://example.com) [bad](javascript:alert(1))',
      'Bare https://example.com/bare',
      '```',
      'unclosed code',
    ].join('\n');

    const detail = {
      number: 5,
      title: 'Big PR',
      author: 'alice',
      state: 'open',
      draft: false,
      merged: false,
      mergeable: true,
      mergeableState: 'clean',
      commits: 1,
      headRef: 'feat',
      baseRef: 'main',
      headSha: 'abc123',
      additions: 10,
      deletions: 2,
      changedFiles: 2,
      createdAt: new Date().toISOString(),
      htmlUrl: 'https://github.com/octo/repo/pull/5',
      body: mdBody,
      labels: [{ name: 'enhancement' }],
    };

    const comments = [
      { kind: 'review', state: 'APPROVED', author: 'bob', avatar: 'https://a/1.png', createdAt: new Date().toISOString(), body: 'LGTM', htmlUrl: 'https://github.com/c/1' },
      { kind: 'review', state: 'CUSTOM_STATE', author: 'bob', createdAt: new Date().toISOString(), body: '' },
      {
        kind: 'inline',
        author: 'carol',
        path: 'src/a.js',
        line: 12,
        diffHunk: '@@ -1,3 +1,3 @@\n context\n-old\n+new\n\\ No newline',
        createdAt: new Date().toISOString(),
        body: 'Nice',
      },
      { kind: 'inline', author: 'carol', path: 'src/b.js', diffHunk: '', createdAt: new Date().toISOString(), body: 'No hunk' },
      { kind: 'issue', author: 'dave', createdAt: new Date().toISOString(), body: 'Comment' },
    ];

    window.__TAURI__.core.invoke.mockImplementation(async (cmd) => {
      if (cmd === 'pr_detail') return detail;
      if (cmd === 'pr_comments') return comments;
      if (cmd === 'pr_checks') return { overall: 'success', items: [{ name: 'build', state: 'success', durationSecs: 65 }] };
      if (cmd === 'pr_files') return [];
      if (cmd === 'pr_set_state') return {};
      return null;
    });

    prMod.prUI.modal.classList.add('open');
    await prMod.openPrDetail(5);

    const dv = prMod.prUI.detailView;
    expect(dv.innerHTML).toContain('<h1 class="pr-md-h">Heading 1</h1>');
    expect(dv.innerHTML).toContain('<table class="pr-md-table">');
    expect(dv.innerHTML).toContain('pr-md-task');
    expect(dv.innerHTML).toContain('pr-hunk');
    expect(dv.innerHTML).toContain('approved');
    expect(dv.innerHTML).toContain('custom_state');

    // Click data-open-url inside detailView
    dv.querySelector('[data-open-url]').click();
    expect(window.__TAURI__.opener.openUrl).toHaveBeenCalled();

    // Close PR action success
    dv.querySelector('[data-pr-act="close"]').click();
    await vi.waitFor(() => {
      expect(window.__TAURI__.core.invoke).toHaveBeenCalledWith('pr_set_state', expect.objectContaining({ number: 5, state: 'closed' }));
    });
    // Wait for reloadPrDetail to finish re-rendering
    await new Promise((r) => setTimeout(r, 10));

    // Close PR action error (with #prMergeError)
    window.__TAURI__.core.invoke.mockRejectedValueOnce(new Error('cannot close'));
    dv.querySelector('[data-pr-act="close"]').click();
    await vi.waitFor(() => {
      expect(document.getElementById('prMergeError').textContent).toBe('cannot close');
    });

    // Test all merge box states & reopen error without #prMergeError
    const states = [
      { ...detail, merged: true, mergedBy: 'alice', mergedAt: new Date().toISOString(), body: '', htmlUrl: '' },
      { ...detail, merged: true, mergedBy: null, mergedAt: new Date().toISOString() },
      { ...detail, state: 'closed', merged: false },
      { ...detail, draft: true },
      { ...detail, mergeable: false },
      { ...detail, mergeableState: 'blocked' },
      { ...detail, mergeable: null },
      { ...detail, mergeableState: 'behind' },
    ];
    for (const st of states) {
      window.__TAURI__.core.invoke.mockImplementation(async (cmd) => {
        if (cmd === 'pr_detail') return st;
        if (cmd === 'pr_comments') throw new Error('comments err');
        if (cmd === 'pr_checks') throw new Error('checks err');
        if (cmd === 'pr_files') throw new Error('files err');
        if (cmd === 'pr_set_state') throw new Error('reopen err');
        return null;
      });
      await prMod.openPrDetail(5);
      if (st.state === 'closed') {
        dv.querySelector('[data-pr-act="reopen"]').click();
        await vi.waitFor(() => {
          expect(window.__TAURI__.core.invoke).toHaveBeenCalledWith('pr_set_state', expect.objectContaining({ state: 'open' }));
        });
      }
    }
  });

  it('renders Checks tab, expands checks, and polls pending checks with visibilitychange', async () => {
    vi.useFakeTimers();
    const detail = {
      number: 9,
      title: 'CI PR',
      author: 'alice',
      state: 'open',
      draft: false,
      merged: false,
      mergeable: true,
      mergeableState: 'clean',
      commits: 2,
      headRef: 'ci',
      baseRef: 'main',
      headSha: 'sha9',
      additions: 1,
      deletions: 1,
      changedFiles: 0,
      createdAt: new Date().toISOString(),
      htmlUrl: 'https://github.com/octo/repo/pull/9',
    };

    const pendingChecks = {
      overall: 'pending',
      items: [
        { name: 'lint', state: 'success', durationSecs: 15, group: 'CI', detail: 'ok', summary: 'all good', url: 'https://gh/1' },
        { name: 'test', state: 'failure', conclusion: 'cancelled', durationSecs: 125, group: 'CI' },
        { name: 'timeout', state: 'failure', conclusion: 'timed_out', durationSecs: null, group: 'Other' },
        { name: 'fail', state: 'failure', conclusion: 'failure', durationSecs: 5 },
        { name: 'run', state: 'pending' },
        { name: 'skip1', state: 'skipped', conclusion: 'neutral' },
        { name: 'skip2', state: 'skipped', conclusion: 'skipped' },
        { name: 'weird', state: 'unknown' },
      ],
    };

    let checksCall = 0;
    window.__TAURI__.core.invoke.mockImplementation(async (cmd) => {
      if (cmd === 'pr_detail') return detail;
      if (cmd === 'pr_comments') return [];
      if (cmd === 'pr_files') return [];
      if (cmd === 'pr_checks') {
        checksCall++;
        if (checksCall === 1) return pendingChecks;
        if (checksCall === 2) throw new Error('transient');
        return { overall: 'failure', items: [{ name: 'fail', state: 'failure' }] };
      }
      return null;
    });

    prMod.prUI.modal.classList.add('open');
    await prMod.openPrDetail(9, 'checks');

    const dv = prMod.prUI.detailView;
    expect(dv.textContent).toContain("Some checks haven't completed yet");
    expect(dv.textContent).toContain('In progress');
    expect(dv.textContent).toContain('Neutral');
    expect(dv.textContent).toContain('Skipped');
    expect(dv.textContent).toContain('Cancelled in 2m 5s');
    expect(dv.textContent).toContain('Timed out');

    // Expand and collapse a check
    dv.querySelector('[data-pr-check="0"]').click();
    expect(dv.textContent).toContain('View details on GitHub');
    dv.querySelector('[data-pr-check="0"]').click();
    expect(dv.textContent).not.toContain('View details on GitHub');

    // Timer fires -> call #2 throws -> reschedules
    await vi.advanceTimersByTimeAsync(15000);
    expect(checksCall).toBe(2);

    // Document hidden when timer fires -> sets prChecksPendingVisible
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
    await vi.advanceTimersByTimeAsync(15000);
    expect(checksCall).toBe(2);

    // Visibility returns -> fires refreshPrChecks -> call #3 returns failure -> stops polling
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
    document.dispatchEvent(new Event('visibilitychange'));
    await vi.waitFor(() => {
      expect(checksCall).toBe(3);
    });

    // Empty checks & error checks
    window.__TAURI__.core.invoke.mockImplementation(async (cmd) => {
      if (cmd === 'pr_detail') return { ...detail, htmlUrl: '' };
      if (cmd === 'pr_comments') return [];
      if (cmd === 'pr_files') return [];
      if (cmd === 'pr_checks') return { overall: 'none', items: [] };
      return null;
    });
    await prMod.openPrDetail(9, 'checks');
    expect(dv.textContent).toContain('No CI checks reported');

    window.__TAURI__.core.invoke.mockImplementation(async (cmd) => {
      if (cmd === 'pr_detail') return detail;
      if (cmd === 'pr_comments') return [];
      if (cmd === 'pr_files') return [];
      if (cmd === 'pr_checks') throw new Error('checks fail');
      return null;
    });
    await prMod.openPrDetail(9, 'checks');
    expect(dv.textContent).toContain('checks fail');
  });

  it('renders Files tab, tree, filter, expand/collapse, and handles openPrInTab', async () => {
    const detail = {
      number: 12,
      title: 'Files PR',
      author: 'alice',
      state: 'open',
      draft: false,
      merged: false,
      mergeable: true,
      mergeableState: 'clean',
      commits: 1,
      headRef: 'f',
      baseRef: 'main',
      headSha: 'sha12',
      additions: 5,
      deletions: 3,
      changedFiles: 3,
      createdAt: new Date().toISOString(),
      htmlUrl: 'https://github.com/octo/repo/pull/12',
    };

    const files = [
      {
        filename: 'src/app.js',
        status: 'modified',
        additions: 2,
        deletions: 1,
        patch: '@@ -1,2 +1,3 @@\n const a = 1;\n-const b = 2;\n+const b = 3;\nno-prefix',
      },
      {
        filename: 'src/new.js',
        previousFilename: 'src/old.js',
        status: 'renamed',
        additions: 0,
        deletions: 0,
        patch: '',
      },
      {
        filename: 'README.md',
        status: 'added',
        additions: 3,
        deletions: 0,
        patch: '@@ invalid @@\n+hi',
      },
    ];

    window.__TAURI__.core.invoke.mockImplementation(async (cmd) => {
      if (cmd === 'pr_detail') return detail;
      if (cmd === 'pr_comments') return [];
      if (cmd === 'pr_checks') return { overall: 'none', items: [] };
      if (cmd === 'pr_files') return files;
      return null;
    });

    // openPrInTab
    tabsMod.isPrTabActive.mockReturnValue(true);
    await prMod.openPrInTab(12);
    expect(document.getElementById('prTabTitle').textContent).toBe('#12 Files PR');

    // prTabRefreshBtn & prTabOpenWebBtn
    await document.getElementById('prTabRefreshBtn').onclick();
    document.getElementById('prTabOpenWebBtn').onclick();
    expect(window.__TAURI__.opener.openUrl).toHaveBeenCalledWith('https://github.com/octo/repo/pull/12');

    // Switch to files tab
    const dv = prMod.prUI.detailView;
    dv.querySelector('[data-pr-tab="files"]').click();
    expect(dv.textContent).toContain('3 files changed');
    expect(dv.textContent).toContain('src/old.js → src/new.js');

    // Toggle file collapse
    dv.querySelector('[data-pr-toggle-file="src/app.js"]').click();
    dv.querySelector('[data-pr-toggle-file="src/app.js"]').click();

    // Click file in tree
    dv.querySelector('[data-pr-file="src/new.js"]').click();
    expect(dv.textContent).toContain('Binary file or diff too large');

    // Expand all / Collapse all / Toggle tree
    dv.querySelector('[data-pr-act="expand-all-files"]').click();
    dv.querySelector('[data-pr-act="collapse-all-files"]').click();
    dv.querySelector('[data-pr-act="toggle-tree"]').click();
    expect(dv.querySelector('.pr-files-tree')).toBeNull();
    dv.querySelector('[data-pr-act="toggle-tree"]').click();

    // Filter files
    const filterInp = document.getElementById('prFileFilter');
    filterInp.value = 'README';
    filterInp.setSelectionRange(6, 6);
    filterInp.dispatchEvent(new Event('input', { bubbles: true }));
    expect(dv.querySelectorAll('.pr-file-card').length).toBe(1);

    const filterInp2 = document.getElementById('prFileFilter');
    filterInp2.value = 'zzzzzz';
    filterInp2.dispatchEvent(new Event('input', { bubbles: true }));
    expect(dv.textContent).toContain('No matching files');

    // Attach to tab button
    tabsMod.isPrTabActive.mockReturnValue(false);
    prMod.openPrModal();
    await prMod.openPrDetail(12);
    await prMod.prUI.attachTabBtn.onclick();
    expect(tabsMod.openPrTab).toHaveBeenCalledWith(expect.objectContaining({ id: 'r1' }), 12, 'Files PR');
  });

  it('supports Find Bar (Cmd+F, Cmd+G, Enter, Shift+Enter, Escape, buttons)', async () => {
    vi.useFakeTimers();
    const detail = {
      number: 20,
      title: 'Searchable Title Alpha',
      author: 'alice',
      state: 'open',
      draft: false,
      merged: false,
      mergeable: true,
      mergeableState: 'clean',
      commits: 1,
      headRef: 'alpha',
      baseRef: 'main',
      headSha: 'sha20',
      additions: 1,
      deletions: 0,
      changedFiles: 0,
      createdAt: new Date().toISOString(),
      htmlUrl: 'https://github.com/octo/repo/pull/20',
      body: 'Alpha beta alpha gamma',
    };

    window.__TAURI__.core.invoke.mockImplementation(async (cmd) => {
      if (cmd === 'pr_detail') return detail;
      if (cmd === 'pr_comments') return [];
      if (cmd === 'pr_checks') return { overall: 'none', items: [] };
      if (cmd === 'pr_files') return [];
      return null;
    });

    // Cmd+F when detail is NOT visible does nothing
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', metaKey: true, bubbles: true }));
    expect(document.getElementById('prFindBar')).toBeNull();

    // Open detail
    prMod.prUI.modal.classList.add('open');
    await prMod.openPrDetail(20);

    // Mock selection for pre-fill
    vi.spyOn(window, 'getSelection').mockReturnValue({ toString: () => 'alpha' });

    // Open Find Bar via Cmd+F
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', metaKey: true, bubbles: true }));
    const bar = document.getElementById('prFindBar');
    expect(bar.classList.contains('open')).toBe(true);
    const input = bar.querySelector('.pr-find-input');
    const count = bar.querySelector('.pr-find-count');
    expect(input.value).toBe('alpha');
    expect(count.textContent).toMatch(/^1 \/ \d+$/);

    // Navigate with Cmd+G and Shift+Cmd+G
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'g', metaKey: true, bubbles: true }));
    expect(count.textContent).toMatch(/^2 \/ \d+$/);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'g', metaKey: true, shiftKey: true, bubbles: true }));
    expect(count.textContent).toMatch(/^1 \/ \d+$/);

    // Buttons: next, prev, unrelated click
    bar.click();
    bar.querySelector('[data-pr-find="next"]').click();
    bar.querySelector('[data-pr-find="prev"]').click();

    // Input Enter & Shift+Enter
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', shiftKey: true, bubbles: true }));

    // Re-render detail while find bar is open preserves find marks
    prMod.prUI.detailView.querySelector('[data-pr-tab="conversation"]').click();

    // Search with no matches
    input.value = 'zzznomatch';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    vi.advanceTimersByTime(100);
    expect(count.textContent).toBe('0 / 0');
    // Enter when matches.length === 0 && input.value
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    // Next button when 0 matches
    bar.querySelector('[data-pr-find="next"]').click();

    // Empty search
    input.value = '';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    vi.advanceTimersByTime(100);
    expect(count.textContent).toBe('');

    // Close via Escape in input
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(bar.classList.contains('open')).toBe(false);
    expect(prMod.closePrFindBar()).toBe(false);

    // Re-open and close via document Escape
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', ctrlKey: true, bubbles: true }));
    expect(bar.classList.contains('open')).toBe(true);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(bar.classList.contains('open')).toBe(false);

    // Re-open and close via close button
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', metaKey: true, bubbles: true }));
    bar.querySelector('[data-pr-find="close"]').click();
    expect(bar.classList.contains('open')).toBe(false);

    // Input keydown with non-Enter/non-Escape, and Escape reaching input listener when modal hidden
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', metaKey: true, bubbles: true }));
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }));
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'x', bubbles: true }));
    prMod.prUI.modal.classList.remove('open');
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(bar.classList.contains('open')).toBe(false);

    // Unknown data-pr-find button
    const dummyBtn = document.createElement('button');
    dummyBtn.setAttribute('data-pr-find', 'other');
    bar.appendChild(dummyBtn);
    dummyBtn.click();

    // Text inside <style> inside detailView is rejected by TreeWalker
    prMod.prUI.modal.classList.add('open');
    const styleEl = document.createElement('style');
    styleEl.textContent = 'alpha { color: red; }';
    prMod.prUI.detailView.appendChild(styleEl);
    input.value = 'alpha';
    const origGetSelDesc = Object.getOwnPropertyDescriptor(window, 'getSelection');
    Object.defineProperty(window, 'getSelection', { value: undefined, configurable: true });
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', metaKey: true, bubbles: true }));
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'G', metaKey: true, bubbles: true }));
    if (origGetSelDesc) Object.defineProperty(window, 'getSelection', origGetSelDesc);
    bar.querySelector('[data-pr-find="close"]').click();
  });

  it('covers remaining edge cases: polling, stale detail, files/checks states, and minimal DOM', async () => {
    vi.useFakeTimers();
    const detail = {
      number: 30,
      title: '',
      author: 'alice',
      state: 'open',
      draft: false,
      merged: false,
      mergeable: true,
      mergeableState: 'clean',
      commits: 1,
      headRef: 'f',
      baseRef: 'main',
      headSha: 'sha30',
      additions: 1,
      deletions: 0,
      changedFiles: 1,
      createdAt: new Date().toISOString(),
      htmlUrl: '',
    };

    // 1. Pending checks when document.hidden === true -> schedules pending visible
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
    window.__TAURI__.core.invoke.mockImplementation(async (cmd) => {
      if (cmd === 'pr_detail') return detail;
      if (cmd === 'pr_comments') return [];
      if (cmd === 'pr_files') return [{ filename: 'only.js', additions: 1, deletions: 0, patch: '+a' }];
      if (cmd === 'pr_checks') {
        return {
          overall: 'pending',
          items: [
            { name: 'a', state: 'pending', group: 'Alpha' },
            { name: 'b', state: 'success', group: 'Beta' },
          ],
        };
      }
      return null;
    });
    prMod.prUI.modal.classList.add('open');
    await prMod.openPrDetail(30, 'checks');
    // Expand check without detail/summary/url
    prMod.prUI.detailView.querySelector('[data-pr-check="0"]').click();

    // visibilitychange when modal closed does not refresh
    prMod.prUI.modal.classList.remove('open');
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
    document.dispatchEvent(new Event('visibilitychange'));

    // Re-open and test timer firing -> returns pending again (reschedules), then closePrModal clears timer
    prMod.prUI.modal.classList.add('open');
    await prMod.openPrDetail(30, 'files');
    expect(prMod.prUI.detailView.textContent).toContain('1 file changed');

    // Focus an element inside detailView while refreshPrChecks fires
    const filterEl = document.getElementById('prFileFilter');
    filterEl.focus();
    await vi.advanceTimersByTimeAsync(15000);

    // Close modal while checksTimer is active (hits clearTimeout)
    prMod.closePrModal();

    // 2. reloadPrDetail when number == null
    await document.getElementById('prTabRefreshBtn').onclick();

    // 3. prTabOpenWebBtn with no dataset.url and with/without prState.webUrl
    prMod.prUI.webBtn.dataset.url = '';
    document.getElementById('prTabOpenWebBtn').onclick();

    // 4. Stale reloadPrDetail (modal closed during pr_detail, during Promise.all, and during rejection)
    let resDetail;
    let resComments;
    let rejDetail;
    prMod.prUI.modal.classList.add('open');
    window.__TAURI__.core.invoke.mockImplementationOnce(() => new Promise((r) => { resDetail = r; }));
    const p1 = prMod.openPrDetail(31);
    prMod.prUI.modal.classList.remove('open');
    resDetail(detail);
    await p1;

    prMod.prUI.modal.classList.add('open');
    window.__TAURI__.core.invoke
      .mockResolvedValueOnce(detail)
      .mockImplementationOnce(() => new Promise((r) => { resComments = r; }))
      .mockResolvedValueOnce({ overall: 'none', items: [] })
      .mockResolvedValueOnce([]);
    const p2 = prMod.openPrDetail(32);
    await Promise.resolve();
    prMod.prUI.modal.classList.remove('open');
    resComments([]);
    await p2;

    prMod.prUI.modal.classList.add('open');
    window.__TAURI__.core.invoke.mockImplementationOnce(() => new Promise((_, rej) => { rejDetail = rej; }));
    const p3 = prMod.openPrDetail(33);
    prMod.prUI.modal.classList.remove('open');
    rejDetail(new Error('stale'));
    await p3;

    // 5. Files tab: loading, error, empty, and unknown data-pr-act / non-matching input/click
    prMod.prUI.modal.classList.add('open');
    window.__TAURI__.core.invoke.mockImplementation(async (cmd) => {
      if (cmd === 'pr_detail') return { ...detail, state: 'closed', htmlUrl: 'https://gh/30' };
      if (cmd === 'pr_comments') return [];
      if (cmd === 'pr_checks') return { overall: 'weird', items: [{ name: 'x', state: 'success' }] };
      if (cmd === 'pr_files') throw new Error('files boom');
      if (cmd === 'pr_set_state') return {};
      return null;
    });
    await prMod.openPrDetail(30, 'files');
    expect(prMod.prUI.detailView.textContent).toContain('files boom');

    // Reopen success
    prMod.prUI.detailView.querySelector('[data-pr-act="reopen"]').click();
    await vi.waitFor(() => {
      expect(window.__TAURI__.core.invoke).toHaveBeenCalledWith('pr_set_state', expect.objectContaining({ state: 'open' }));
    });

    // Empty files on files tab
    window.__TAURI__.core.invoke.mockImplementation(async (cmd) => {
      if (cmd === 'pr_detail') return detail;
      if (cmd === 'pr_comments') return [];
      if (cmd === 'pr_checks') return { overall: 'weird', items: [{ name: 'x', state: 'success' }] };
      if (cmd === 'pr_files') return [];
      return null;
    });
    await prMod.openPrDetail(30, 'files');
    expect(prMod.prUI.detailView.textContent).toContain('No changed files.');

    // Switch to checks tab to hit unknown overall title ('Checks')
    prMod.prUI.detailView.querySelector('[data-pr-tab="checks"]').click();
    expect(prMod.prUI.detailView.textContent).toContain('Checks');

    // Detail refresh & webBtn in detail mode
    await prMod.prUI.refreshBtn.onclick();
    prMod.prUI.webBtn.dataset.url = 'https://gh/30';
    prMod.prUI.webBtn.onclick();

    // Non-matching click & input in detailView, plus unknown data-pr-act
    prMod.prUI.detailView.click();
    const otherInp = document.createElement('input');
    prMod.prUI.detailView.appendChild(otherInp);
    otherInp.dispatchEvent(new Event('input', { bubbles: true }));
    const unkAct = document.createElement('button');
    unkAct.setAttribute('data-pr-act', 'noop');
    prMod.prUI.detailView.appendChild(unkAct);
    unkAct.click();

    // attachTabBtn when no active repo
    stateMod.appState.activeRepoId = null;
    await prMod.prUI.attachTabBtn.onclick();
    stateMod.appState.activeRepoId = 'r1';

    // Create PR with repoRoot=null (uses active.path), gb = {}, and feature flag disabled
    flagsMod.isFeatureEnabled.mockReturnValue(false);
    stateMod.gitState.repoRoot = null;
    stateMod.gitState.branches = {};
    window.__TAURI__.core.invoke.mockResolvedValueOnce(null);
    prMod.openCreatePrModal();
    await vi.waitFor(() => {
      expect(document.getElementById('prCreateForm')).not.toBeNull();
    });

    // Minimal DOM import (missing optional buttons/views)
    vi.resetModules();
    document.body.innerHTML = `
      <button id="gitPrOpenBtn"></button>
      <div id="prModal">
        <div class="ghd-dialog">
          <div id="prModalTitle"></div>
          <button id="prBackBtn"></button>
          <button id="prRefreshBtn"></button>
          <button id="prOpenWebBtn"></button>
          <button id="prCloseBtn"></button>
          <div id="prListView">
            <input id="prFilterInput" />
            <div id="prStateSeg"></div>
            <div id="prList"></div>
          </div>
          <div id="prDetailView"></div>
        </div>
      </div>
    `;
    const minPr = await import('../js/pull-requests.js');
    const minState = await import('../js/state.js');
    minState.appState.repositories = [{ id: 'r1', name: '', path: '', accountId: null }];
    minState.appState.activeRepoId = 'r1';
    minState.gitState.repoRoot = null;
    // Move detailView outside dialog first so mountPrDetailToModal inserts before null (no createView)
    document.body.appendChild(minPr.prUI.detailView);
    minPr.mountPrDetailToModal();
    window.__TAURI__.core.invoke.mockResolvedValueOnce({ pulls: null, webUrl: 'https://gh' });
    minPr.openPrModal();
    await Promise.resolve();
    minPr.prUI.closeBtn = null;
    minPr.openPrStandalone();
    await minPr.openPrInTab(1);
    minPr.prUI.detailView = null;
    minPr.closePrModal();
  });

  it('covers stale checks polling, list stale error, create PR without repoPath, and extra branches', async () => {
    vi.useFakeTimers();
    const detail = {
      number: 40,
      title: '',
      author: 'alice',
      state: 'open',
      draft: false,
      merged: false,
      mergeable: true,
      mergeableState: 'clean',
      commits: 1,
      headRef: 'f',
      baseRef: 'main',
      headSha: 'sha40',
      additions: 1,
      deletions: 0,
      changedFiles: 0,
      createdAt: new Date().toISOString(),
      htmlUrl: '',
    };

    // Stale error in loadPrList
    let rejList;
    window.__TAURI__.core.invoke.mockImplementationOnce(() => new Promise((_, rej) => { rejList = rej; }));
    prMod.openPrModal();
    prMod.prUI.modal.classList.remove('open');
    rejList(new Error('stale list err'));
    await Promise.resolve();

    // Load list to set prState.webUrl, then test prTabOpenWebBtn fallback
    window.__TAURI__.core.invoke.mockResolvedValueOnce({ pulls: [], webUrl: 'https://gh/repo' });
    prMod.openPrModal();
    await vi.waitFor(() => {
      expect(document.getElementById('prList').textContent).toContain('No pull requests found.');
    });

    // refreshPrChecks when modal closed before timer fires (lines 354-356)
    window.__TAURI__.core.invoke.mockImplementation(async (cmd) => {
      if (cmd === 'pr_detail') return detail;
      if (cmd === 'pr_comments') return [];
      if (cmd === 'pr_files') return [];
      if (cmd === 'pr_checks') return { overall: 'pending', items: [{ name: 'a', state: 'pending' }] };
      return null;
    });
    await prMod.openPrDetail(40);
    // prTabOpenWebBtn with empty dataset.url uses prState.webUrl + '/pull/' + number
    prMod.prUI.webBtn.dataset.url = '';
    document.getElementById('prTabOpenWebBtn').onclick();
    expect(window.__TAURI__.opener.openUrl).toHaveBeenCalledWith('https://gh/repo/pull/40');

    // attachTabBtn with empty detail.title
    await prMod.prUI.attachTabBtn.onclick();

    // Close modal without closePrModal so timer fires while !isPrViewOpen()
    prMod.prUI.modal.classList.add('open');
    await prMod.openPrDetail(40);
    prMod.prUI.modal.classList.remove('open');
    await vi.advanceTimersByTimeAsync(15000);

    // Stale resolve and stale reject in refreshPrChecks (lines 364, 373)
    let resChk;
    let rejChk;
    prMod.prUI.modal.classList.add('open');
    await prMod.openPrDetail(40);
    window.__TAURI__.core.invoke.mockImplementationOnce(() => new Promise((r) => { resChk = r; }));
    await vi.advanceTimersByTimeAsync(15000);
    prMod.prUI.modal.classList.remove('open');
    resChk({ overall: 'success', items: [] });
    await Promise.resolve();

    prMod.prUI.modal.classList.add('open');
    await prMod.openPrDetail(40);
    window.__TAURI__.core.invoke.mockImplementationOnce(() => new Promise((_, rej) => { rejChk = rej; }));
    await vi.advanceTimersByTimeAsync(15000);
    prMod.prUI.modal.classList.remove('open');
    rejChk(new Error('stale chk err'));
    await Promise.resolve();

    // Non-existent file in tree click (line 879) and collapse-all-files when files is null (line 890)
    prMod.prUI.modal.classList.add('open');
    const fakeTreeBtn = document.createElement('button');
    fakeTreeBtn.setAttribute('data-pr-file', 'missing.js');
    prMod.prUI.detailView.appendChild(fakeTreeBtn);
    fakeTreeBtn.click();

    // Popout with empty active.name
    stateMod.appState.repositories = [{ id: 'r1', name: '', path: '', accountId: null }];
    stateMod.gitState.repoRoot = '/repo';
    window.__TAURI__.core.invoke.mockResolvedValueOnce(undefined);
    await prMod.prUI.popoutBtn.onclick();

    // Create PR without repoPath (active.path = '', repoRoot = null) and gitState.status.branch fallback
    stateMod.gitState.repoRoot = null;
    stateMod.gitState.currentBranch = null;
    stateMod.gitState.status = { branch: 'from-status' };
    stateMod.gitState.branches = ['only-branch'];
    prMod.prUI.attachTabBtn = null;
    prMod.openCreatePrModal();
    await vi.waitFor(() => {
      expect(document.getElementById('prCreateHead').value).toBe('from-status');
    });

    // Hit renderPrDetail when prState.detail is null (line 795) and collapse-all-files when files is null (line 889)
    prMod.closePrModal();
    prMod.prUI.modal.classList.add('open');
    let resPendingDetail;
    window.__TAURI__.core.invoke.mockImplementationOnce(() => new Promise((r) => { resPendingDetail = r; }));
    const pendingP = prMod.openPrDetail(41);
    const fakeTabBtn = document.createElement('button');
    fakeTabBtn.setAttribute('data-pr-tab', 'files');
    prMod.prUI.detailView.appendChild(fakeTabBtn);
    fakeTabBtn.click();

    const fakeCollapseBtn = document.createElement('button');
    fakeCollapseBtn.setAttribute('data-pr-act', 'collapse-all-files');
    prMod.prUI.detailView.appendChild(fakeCollapseBtn);
    fakeCollapseBtn.click();

    prMod.prUI.modal.classList.remove('open');
    resPendingDetail(detail);
    await pendingP;

    // clearPrFindMarks when prUI.detailView is null (line 989) & prFileFilter input when inp is not re-rendered (line 902)
    prMod.prUI.modal.classList.add('open');
    window.__TAURI__.core.invoke.mockImplementation(async (cmd) => {
      if (cmd === 'pr_detail') return detail;
      if (cmd === 'pr_comments') return [];
      if (cmd === 'pr_files') return [];
      if (cmd === 'pr_checks') return { overall: 'none', items: [] };
      return null;
    });
    await prMod.openPrDetail(40);
    const fakeFilterInp = document.createElement('input');
    fakeFilterInp.id = 'prFileFilter';
    fakeFilterInp.value = 'x';
    prMod.prUI.detailView.appendChild(fakeFilterInp);
    fakeFilterInp.dispatchEvent(new Event('input', { bubbles: true }));
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', metaKey: true, bubbles: true }));
    const savedDv = prMod.prUI.detailView;
    prMod.prUI.detailView = null;
    prMod.closePrFindBar();
    prMod.prUI.detailView = savedDv;
  });

  it('covers pull request file rendering and expansion branches directly', async () => {
    const filesMod = await import('../js/pull-requests/files.js');
    const { prState } = await import('../js/pull-requests/state.js');

    expect(filesMod.renderPrExpandButtonsHtml(0, true)).toBe('');
    expect(filesMod.renderPrExpandButtonsHtml(5, true)).toContain('Expand up');
    expect(filesMod.renderPrExpandButtonsHtml(3, false)).toContain('Expand all');
    expect(filesMod.renderPrExpandButtonsHtml(30, false)).toContain('Expand down');
    expect(filesMod.renderPrExpandButtonsHtml(30, false)).toContain('Expand up');

    prState.files = null;
    expect(filesMod.renderPrFiles()).toContain('Loading changed files');
    prState.files = { error: 'boom' };
    expect(filesMod.renderPrFiles()).toContain('boom');
    prState.files = [];
    expect(filesMod.renderPrFiles()).toContain('No changed files');

    prState.files = [
      { filename: 'src/a.js', status: 'added', additions: 2, deletions: 0, patch: '+const a = 1;\n context' },
      { filename: 'old.js', previousFilename: 'old.js', status: 'renamed', additions: 1, deletions: 1, patch: '' },
      { filename: 'gone.js', status: 'removed', additions: 0, deletions: 3 },
    ];
    prState.fileFilter = '';
    prState.showFileTree = true;
    prState.selectedFile = 'src/a.js';
    prState.collapsedFiles = new Set(['gone.js']);
    const html = filesMod.renderPrFiles();
    expect(html).toContain('src/a.js');
    expect(html).toContain('old.js');
    expect(html).toContain('gone.js');
    expect(html).toContain('Binary file or diff too large');

    prState.fileFilter = 'missing';
    expect(filesMod.renderPrFiles()).toContain('No matching files');

    prState.fileFilter = '';
    prState.collapsedFiles = new Set();
    prState.files = [{
      filename: 'src/a.js',
      status: 'modified',
      additions: 3,
      deletions: 2,
      patch: '@@ -1,2 +1,3 @@\n context\n-old\n+new\n+more',
    }];
    const patched = filesMod.renderPrFiles();
    expect(patched).toContain('pr-diff-row hunk');
    expect(patched).toContain('git-diff-prefix');
    expect(patched).toContain('pr-diff-expand-bottom');

    prState.detail = { baseSha: 'base', headSha: 'head' };
    const table = document.createElement('table');
    table.innerHTML = '<tbody><tr class="hunk" data-filename="src/a.js" data-file-status="modified" data-old-start="10" data-new-start="10" data-prev-old-end="2" data-prev-new-end="2" data-first-hunk="0"><td colspan="2"><button data-pr-expand="up"></button></td><td></td></tr></tbody>';
    document.body.appendChild(table);
    const tr = table.querySelector('tr');
    const expandBtn = tr.querySelector('button');
    window.__TAURI__.core.invoke.mockResolvedValue({ lines: ['expanded'], startLine: 3, endLine: 3, totalLines: 20 });
    await filesMod.expandPrDiffLines(expandBtn);
    expect(tr.dataset.oldStart).toBeDefined();
    table.remove();
  });
});
