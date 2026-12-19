import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';

const mockOpenFilePathContextMenu = vi.fn();
const mockInvoke = vi.fn();
const mockEl = {
  changesDiffBody: null,
  historyDiffBody: null,
  stashDiffBody: null,
};

vi.mock('../js/utils.js', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    invoke: (...args) => mockInvoke(...args),
  };
});

vi.mock('../js/branches-commits.js', () => ({
  openFilePathContextMenu: (...args) => mockOpenFilePathContextMenu(...args),
}));

vi.mock('../js/dom.js', () => ({
  el: mockEl,
}));

let renderHistoryCommitDiff;
let renderUnifiedDiff;
let getMediaCategory;
let renderMediaPreview;
let parseSplitDiffRows;
let parseUnifiedDiffLines;
let parseDiffFileSection;

let changesWrapBtn;
let stashWrapBtn;
let changesSplitBtn;
let stashSplitBtn;

beforeAll(async () => {
  // Create toolbar buttons before importing diff.js so top-level wiring runs
  changesWrapBtn = document.createElement('button');
  changesWrapBtn.id = 'gitChangesWrapBtn';
  changesWrapBtn.className = 'git-diff-wrap-btn';
  document.body.appendChild(changesWrapBtn);

  stashWrapBtn = document.createElement('button');
  stashWrapBtn.id = 'gitStashWrapBtn';
  stashWrapBtn.className = 'git-diff-wrap-btn';
  document.body.appendChild(stashWrapBtn);

  changesSplitBtn = document.createElement('button');
  changesSplitBtn.id = 'gitChangesSplitBtn';
  changesSplitBtn.className = 'git-diff-split-btn';
  document.body.appendChild(changesSplitBtn);

  stashSplitBtn = document.createElement('button');
  stashSplitBtn.id = 'gitStashSplitBtn';
  stashSplitBtn.className = 'git-diff-split-btn';
  document.body.appendChild(stashSplitBtn);

  const mod = await import('../js/diff.js');
  renderHistoryCommitDiff = mod.renderHistoryCommitDiff;
  renderUnifiedDiff = mod.renderUnifiedDiff;
  getMediaCategory = mod.getMediaCategory;
  renderMediaPreview = mod.renderMediaPreview;
  parseSplitDiffRows = mod.parseSplitDiffRows;
  parseUnifiedDiffLines = mod.parseUnifiedDiffLines;
  parseDiffFileSection = mod.parseDiffFileSection;
});

beforeEach(() => {
  vi.clearAllMocks();
  mockEl.changesDiffBody = document.createElement('div');
  mockEl.historyDiffBody = document.createElement('div');
  mockEl.stashDiffBody = document.createElement('div');
  document.body.appendChild(mockEl.changesDiffBody);
  document.body.appendChild(mockEl.historyDiffBody);
  document.body.appendChild(mockEl.stashDiffBody);
});

afterEach(() => {
  mockEl.changesDiffBody?.remove();
  mockEl.historyDiffBody?.remove();
  mockEl.stashDiffBody?.remove();
  document.getElementById('gitDiffOptionsMenu')?.remove();
  vi.useRealTimers();
});

describe('getMediaCategory', () => {
  it('identifies image, video, audio, and unknown extensions', () => {
    expect(getMediaCategory('photo.PNG')).toBe('image');
    expect(getMediaCategory('clip.mp4')).toBe('video');
    expect(getMediaCategory('song.mp3')).toBe('audio');
    expect(getMediaCategory('code.js')).toBeNull();
    expect(getMediaCategory('README')).toBeNull();
    expect(getMediaCategory('')).toBeNull();
    expect(getMediaCategory(null)).toBeNull();
  });
});

describe('parseUnifiedDiffLines', () => {
  it('parses meta, hunk, add, del, ctx, plain, and no-newline lines', () => {
    const lines = [
      'diff --git a/foo.js b/foo.js',
      'index 123..456 100644',
      '--- a/foo.js',
      '+++ b/foo.js',
      '@@ -10,3 +10,4 @@',
      ' ctx',
      '-old1',
      '+new1',
      '+new2',
      '\\ No newline at end of file',
      'plain in hunk',
      '@@ malformed',
      '',
    ];
    const rows = parseUnifiedDiffLines(lines);
    expect(rows[0]).toEqual({ type: 'meta', text: 'diff --git a/foo.js b/foo.js', oldNum: null, newNum: null });
    expect(rows[4]).toEqual({ type: 'hunk', text: '@@ -10,3 +10,4 @@', oldNum: null, newNum: null });
    expect(rows[5]).toEqual({ type: 'ctx', text: 'ctx', oldNum: 10, newNum: 10 });
    expect(rows[6]).toEqual({ type: 'del', text: 'old1', oldNum: 11, newNum: null });
    expect(rows[7]).toEqual({ type: 'add', text: 'new1', oldNum: null, newNum: 11 });
    expect(rows[8]).toEqual({ type: 'add', text: 'new2', oldNum: null, newNum: 12 });
    expect(rows[9]).toEqual({ type: 'meta', text: '\\ No newline at end of file', oldNum: null, newNum: null });
    expect(rows[10]).toEqual({ type: 'plain', text: 'plain in hunk', oldNum: null, newNum: null });
    expect(rows[11]).toEqual({ type: 'hunk', text: '@@ malformed', oldNum: null, newNum: null });
    expect(rows.length).toBe(12);
  });

  it('handles lines outside of a hunk', () => {
    const rows = parseUnifiedDiffLines(['+added', '-removed', ' context', 'plain']);
    expect(rows).toEqual([
      { type: 'add', text: 'added', oldNum: null, newNum: null },
      { type: 'del', text: 'removed', oldNum: null, newNum: null },
      { type: 'ctx', text: 'context', oldNum: null, newNum: null },
      { type: 'plain', text: 'plain', oldNum: null, newNum: null },
    ]);
  });
});

describe('parseSplitDiffRows', () => {
  it('pairs deletions and additions and handles all meta headers', () => {
    const lines = [
      'diff --git a/a.txt b/a.txt',
      'old mode 100644',
      'new mode 100755',
      'new file mode 100644',
      'deleted file mode 100644',
      'rename from a.txt',
      'rename to b.txt',
      'copy from a.txt',
      'copy to c.txt',
      'similarity index 90%',
      'dissimilarity index 10%',
      'Binary files a/a.txt and b/a.txt differ',
      'GIT binary patch',
      'index 111..222 100644',
      '--- a/a.txt',
      '+++ b/a.txt',
      'extra preamble line',
      '@@ -10,3 +10,4 @@',
      ' ctx',
      '-old1',
      '-old2',
      '+new1',
      '+new2',
      '+new3',
      '\\ No newline at end of file',
      'unprefixed context',
      '@@ bad hunk',
      '',
    ];
    const rows = parseSplitDiffRows(lines);
    expect(rows.some((r) => r.type === 'meta' && r.text === 'extra preamble line')).toBe(true);
    expect(rows.some((r) => r.type === 'change' && r.left?.text === 'old1' && r.right?.text === 'new1')).toBe(true);
    expect(rows.some((r) => r.type === 'change' && r.left === null && r.right?.text === 'new3')).toBe(true);
    expect(rows.some((r) => r.type === 'context' && r.left?.text === 'unprefixed context')).toBe(true);
  });

  it('skips trailing empty line outside hunk and handles more dels than adds', () => {
    const rows = parseSplitDiffRows(['header', '']);
    expect(rows).toEqual([{ type: 'meta', text: 'header' }]);

    const rows2 = parseSplitDiffRows(['@@ -1,2 +1,1 @@', '-a', '-b', '+c']);
    const changes = rows2.filter((r) => r.type === 'change');
    expect(changes).toHaveLength(2);
    expect(changes[1].left.text).toBe('b');
    expect(changes[1].right).toBeNull();
  });
});

describe('renderMediaPreview', () => {
  it('renders image preview, formats bytes, and updates dimensions on load', () => {
    const container = mockEl.changesDiffBody;
    container.dataset.diffRendered = '1';
    renderMediaPreview(container, {
      mediaType: 'image',
      dataUrl: 'data:image/png;base64,AAA',
      mimeType: 'image/png',
      sizeBytes: 512,
    });
    expect(container.dataset.diffRendered).toBeUndefined();
    const img = container.querySelector('img.media-preview-img');
    expect(img).toBeTruthy();
    expect(img.alt).toBe('Image preview');
    expect(container.querySelector('.media-preview-meta').textContent).toBe('image/png • 512 B');

    // Load event with 0 dimensions does not update dimensions
    img.dispatchEvent(new Event('load'));
    expect(container.querySelector('.media-preview-meta').textContent).toBe('image/png • 512 B');

    Object.defineProperty(img, 'naturalWidth', { value: 800, configurable: true });
    Object.defineProperty(img, 'naturalHeight', { value: 600, configurable: true });
    img.dispatchEvent(new Event('load'));
    expect(container.querySelector('.media-preview-meta').textContent).toBe('image/png • 800 × 600 • 512 B');
  });

  it('renders video, audio, and unknown media types with KB, MB, and invalid byte sizes', () => {
    const container = mockEl.changesDiffBody;
    renderMediaPreview(container, {
      mediaType: 'video',
      dataUrl: 'data:video/mp4;base64,AAA',
      mimeType: 'video/mp4',
      sizeBytes: 2048,
    }, 'demo.mp4');
    expect(container.querySelector('video.media-preview-video')).toBeTruthy();
    expect(container.querySelector('.media-preview-meta').textContent).toBe('video/mp4 • 2.0 KB');

    renderMediaPreview(container, {
      mediaType: 'audio',
      dataUrl: 'data:audio/mpeg;base64,AAA',
      mimeType: 'audio/mpeg',
      sizeBytes: 2 * 1024 * 1024,
    }, 'song.mp3');
    expect(container.querySelector('audio.media-preview-audio')).toBeTruthy();
    expect(container.querySelector('.media-preview-meta').textContent).toBe('audio/mpeg • 2.00 MB');

    renderMediaPreview(container, {
      mediaType: 'other',
      dataUrl: '',
      mimeType: 'application/octet-stream',
      sizeBytes: -1,
    });
    expect(container.querySelector('.media-preview-meta').textContent).toBe('application/octet-stream');
  });
});

describe('renderUnifiedDiff, chunking, wrap & split toggles', () => {
  it('shows empty state for blank diffText', () => {
    const container = mockEl.changesDiffBody;
    container.dataset.diffRendered = '1';
    renderUnifiedDiff(container, '   ');
    expect(container.dataset.diffRendered).toBeUndefined();
    expect(container.textContent).toContain('No diff output to display.');
  });

  it('renders unified diff, toggles wrap and split views, and handles chunked rendering', () => {
    vi.useFakeTimers();
    const rafCallbacks = [];
    vi.stubGlobal('requestAnimationFrame', (cb) => {
      rafCallbacks.push(cb);
      return rafCallbacks.length;
    });

    const container = mockEl.changesDiffBody;
    const manyLines = ['diff --git a/big.js b/big.js', '@@ -1,6500 +1,6500 @@'];
    for (let i = 0; i < 6500; i++) {
      manyLines.push('+const x' + i + ' = ' + i + ';');
    }
    renderUnifiedDiff(container, manyLines.join('\n'), 'big.js');
    expect(container.dataset.diffRendered).toBe('1');

    // Click "Show next" until all lines are shown (removes bar)
    const moreBar = container.querySelector('.git-diff-more-bar');
    expect(moreBar).toBeTruthy();
    const [nextBtn] = moreBar.querySelectorAll('button');
    nextBtn.click();
    nextBtn.click();
    nextBtn.click();
    expect(container.querySelector('.git-diff-more-bar')).toBeNull();

    // Re-render to test "Show all" multi-frame streaming and streaming guards
    renderUnifiedDiff(container, manyLines.join('\n'), 'big.js');
    const bar2 = container.querySelector('.git-diff-more-bar');
    const [nextBtn2, allBtn2] = bar2.querySelectorAll('button');
    allBtn2.click();
    // Call onclick directly while streaming to cover streaming guard
    nextBtn2.onclick();
    allBtn2.onclick();
    while (rafCallbacks.length) {
      rafCallbacks.shift()();
    }
    expect(container.querySelector('.git-diff-more-bar')).toBeNull();

    // Test pump abort when bar is disconnected
    renderUnifiedDiff(container, manyLines.join('\n'), 'big.js');
    const bar3 = container.querySelector('.git-diff-more-bar');
    bar3.querySelectorAll('button')[1].click();
    bar3.remove();
    while (rafCallbacks.length) {
      rafCallbacks.shift()();
    }

    // Test toggleDiffWrapLines (also with null el entry)
    const savedStash = mockEl.stashDiffBody;
    mockEl.stashDiffBody = null;
    changesWrapBtn.click();
    expect(container.classList.contains('wrap-lines')).toBe(false);
    stashWrapBtn.click();
    expect(container.classList.contains('wrap-lines')).toBe(true);

    // Test toggleDiffSplitView -> re-renders changesDiffBody in split view
    changesSplitBtn.click();
    expect(container.classList.contains('git-diff-split')).toBe(true);
    expect(container.querySelector('.git-diff-split-table')).toBeTruthy();
    mockEl.stashDiffBody = savedStash;

    // Test split view "Show next" until done
    const splitBar = container.querySelector('.git-diff-more-bar');
    expect(splitBar).toBeTruthy();
    const [splitNextBtn] = splitBar.querySelectorAll('button');
    splitNextBtn.click();
    splitNextBtn.click();
    splitNextBtn.click();
    expect(container.querySelector('.git-diff-more-bar')).toBeNull();

    // Re-render in split view to test "Show all" multi-frame streaming + guards
    renderUnifiedDiff(container, manyLines.join('\n'), 'big.js');
    const splitBar2 = container.querySelector('.git-diff-more-bar');
    const [splitNextBtn2, splitAllBtn2] = splitBar2.querySelectorAll('button');
    splitAllBtn2.click();
    splitNextBtn2.onclick();
    splitAllBtn2.onclick();
    while (rafCallbacks.length) {
      rafCallbacks.shift()();
    }
    expect(container.querySelector('.git-diff-more-bar')).toBeNull();

    // Test split pump abort when bar is disconnected
    renderUnifiedDiff(container, manyLines.join('\n'), 'big.js');
    const splitBar3 = container.querySelector('.git-diff-more-bar');
    splitBar3.querySelectorAll('button')[1].click();
    splitBar3.remove();
    while (rafCallbacks.length) {
      rafCallbacks.shift()();
    }

    // Toggle split view back off so other tests start in unified view
    stashSplitBtn.click();
    expect(container.classList.contains('git-diff-split')).toBe(false);
    vi.unstubAllGlobals();
  }, 30000);

  it('handles minimal container objects without classList or dataset', () => {
    const fakeContainer = { innerHTML: '', appendChild: vi.fn() };
    renderUnifiedDiff(fakeContainer, '');
    expect(fakeContainer.innerHTML).toContain('No diff output');
    renderUnifiedDiff(fakeContainer, 'diff --git a/a.js b/a.js\n@@ -1 +1 @@\n+x');
    expect(fakeContainer.appendChild).toHaveBeenCalled();
    renderMediaPreview(fakeContainer, { mediaType: 'image', dataUrl: 'x', mimeType: 'image/png', sizeBytes: 10 }, 'a.png');
    expect(fakeContainer.appendChild).toHaveBeenCalled();
  });
});

describe('renderHistoryCommitDiff', () => {
  it('renders empty state when diffText is empty', () => {
    const headEl = document.createElement('div');
    const bodyEl = mockEl.historyDiffBody;
    renderHistoryCommitDiff(headEl, bodyEl, 'Commit abc', '');
    expect(headEl.textContent).toContain('Commit abc');
    expect(bodyEl.textContent).toContain('No diff output to display.');
  });

  it('renders preamble-only commit without files', () => {
    const headEl = document.createElement('div');
    const bodyEl = mockEl.historyDiffBody;
    renderHistoryCommitDiff(headEl, bodyEl, 'Empty commit', 'commit 1234567\nAuthor: Solo\nDate: Today\n\n    \n    Subject\n\n    Body line\n    \n');
    expect(bodyEl.querySelector('.git-commit-detail-card')).toBeTruthy();
    expect(bodyEl.querySelector('.git-diff-files')).toBeNull();
  });

  it('renders commit detail card, file cards, expand/collapse, context menu, and options menu', () => {
    vi.useFakeTimers();
    const writeText = vi.fn(() => Promise.reject(new Error('denied')));
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });

    const headEl = document.createElement('div');
    const bodyEl = mockEl.historyDiffBody;
    document.body.appendChild(headEl);

    const diff = [
      'commit abcdef1234567890 (HEAD -> main)',
      'Author: Jane Doe <jane@example.com>',
      'Date: Mon Jan 1 00:00:00 2025 +0000',
      '',
      '    feat: add feature',
      '',
      '    Detailed body line',
      '',
      'diff --git a/src/a.js b/src/a.js',
      'index 111..222 100644',
      '--- a/src/a.js',
      '+++ b/src/a.js',
      '@@ -1,2 +1,2 @@',
      ' const x = 1;',
      '-const y = 2;',
      '+const y = 3;',
      'diff --git a/old.txt b/new.txt',
      'rename from old.txt',
      'rename to new.txt',
      'diff --git a/copy.txt b/copy2.txt',
      'copy from copy.txt',
      'copy to copy2.txt',
      'diff --git a/del.txt b/del.txt',
      'deleted file mode 100644',
      '--- a/del.txt',
      '+++ /dev/null',
      'diff --git a/add.txt b/add.txt',
      'new file mode 100644',
      '--- /dev/null',
      '+++ b/add.txt',
      'diff --git a/img.png b/img.png',
      'Binary files a/img.png and b/img.png differ',
      'diff --cc merge.js',
      'diff --combined combined.js',
      'diff --git "a/q file.js" "b/q file.js"',
      'diff --git a/plain.js b/plain.js',
      'diff --git   ',
    ].join('\n');

    renderHistoryCommitDiff(headEl, bodyEl, 'abcdef1', diff);

    // Commit detail card interactions
    const card = bodyEl.querySelector('.git-commit-detail-card');
    expect(card).toBeTruthy();
    card.querySelector('.git-commit-detail-collapse-btn').click();
    expect(card.classList.contains('collapsed')).toBe(true);

    const copyBtn = card.querySelector('.git-commit-copy-btn');
    copyBtn.click();
    expect(writeText).toHaveBeenCalledWith('abcdef1234567890');
    expect(copyBtn.classList.contains('copied')).toBe(true);
    vi.advanceTimersByTime(1500);
    expect(copyBtn.classList.contains('copied')).toBe(false);

    // File cards: expand, context menu, collapse
    const fileHeads = bodyEl.querySelectorAll('.git-diff-file-head');
    expect(fileHeads.length).toBe(11);
    fileHeads[0].click();
    expect(bodyEl.querySelectorAll('.git-diff-file')[0].classList.contains('expanded')).toBe(true);

    // Context menu on fileHead
    fileHeads[0].dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 10, clientY: 20 }));
    expect(mockOpenFilePathContextMenu).toHaveBeenCalledWith(10, 20, 'src/a.js');

    // Expand All & Collapse All
    const expandAllBtn = headEl.querySelector('#gitHistoryExpandAllBtn');
    expandAllBtn.click();
    expect(expandAllBtn.textContent).toContain('Collapse All');
    expandAllBtn.click();
    expect(expandAllBtn.textContent).toContain('Expand All');

    // Options menu (gear button)
    const gearBtn = headEl.querySelector('.git-diff-gear-btn');
    gearBtn.click();
    const menu = document.getElementById('gitDiffOptionsMenu');
    expect(menu).toBeTruthy();
    // Clicking gear again closes it
    gearBtn.click();
    expect(document.getElementById('gitDiffOptionsMenu')).toBeNull();

    // Open again and click each option
    gearBtn.click();
    document.querySelectorAll('#gitDiffOptionsMenu .ghd-dropdown-item')[0].click(); // Wrap Lines
    gearBtn.click();
    document.querySelectorAll('#gitDiffOptionsMenu .ghd-dropdown-item')[1].click(); // Hide Whitespace
    expect(bodyEl.dataset.hideWhitespace).toBe('1');
    gearBtn.click();
    document.querySelectorAll('#gitDiffOptionsMenu .ghd-dropdown-item')[1].click(); // Toggle off
    expect(bodyEl.dataset.hideWhitespace).toBe('0');
    gearBtn.click();
    // Expand first card so activeHistorySplitRerender re-renders it
    fileHeads[0].click();
    document.querySelectorAll('#gitDiffOptionsMenu .ghd-dropdown-item')[2].click(); // Split Diff
    expect(bodyEl.classList.contains('git-diff-split')).toBe(true);
    // Toggle split back off
    headEl.querySelector('.git-diff-split-btn').click();
    expect(bodyEl.classList.contains('git-diff-split')).toBe(false);

    // Click outside closes options menu
    gearBtn.click();
    vi.advanceTimersByTime(0);
    document.body.click();
    expect(document.getElementById('gitDiffOptionsMenu')).toBeNull();

    headEl.remove();
  });

  it('batches Expand All via requestAnimationFrame for large commits and frees large collapsed cards', () => {
    const rafCallbacks = [];
    vi.stubGlobal('requestAnimationFrame', (cb) => {
      rafCallbacks.push(cb);
      return rafCallbacks.length;
    });

    const headEl = document.createElement('div');
    const bodyEl = mockEl.historyDiffBody;
    document.body.appendChild(headEl);

    const makeBigFile = (name) => {
      const lines = [`diff --git a/${name} b/${name}`, `--- a/${name}`, `+++ b/${name}`, '@@ -1,1 +1,1200 @@'];
      for (let i = 0; i < 1200; i++) lines.push('+line ' + i);
      return lines.join('\n');
    };
    const diff = makeBigFile('f1.js') + '\n' + makeBigFile('f2.js') + '\n' + makeBigFile('f3.js');
    renderHistoryCommitDiff(headEl, bodyEl, 'big', diff);

    const expandAllBtn = headEl.querySelector('#gitHistoryExpandAllBtn');
    expandAllBtn.click();
    // Cancel batch mid-way by toggling a card, then let remaining RAF fire (hits token !== expandAllToken)
    const fileCards = bodyEl.querySelectorAll('.git-diff-file');
    fileCards[0].querySelector('.git-diff-file-toggle').click();
    while (rafCallbacks.length) {
      rafCallbacks.shift()();
    }

    // Now expand all to completion
    expandAllBtn.click();
    while (rafCallbacks.length) {
      rafCallbacks.shift()();
    }
    expect(fileCards[0].classList.contains('expanded')).toBe(true);
    expect(fileCards[2].classList.contains('expanded')).toBe(true);

    // Collapsing a large card (> 500 lines) frees its body
    fileCards[0].querySelector('.git-diff-file-toggle').click();
    expect(fileCards[0].querySelector('.git-diff-file-body').textContent).toBe('');

    headEl.remove();
    vi.unstubAllGlobals();
  });

  it('covers commit card edge cases, quoted paths, multi-hunk, deleted headers, clipboard fallback, and disconnected rerender', () => {
    vi.useFakeTimers();
    const rafCallbacks = [];
    vi.stubGlobal('requestAnimationFrame', (cb) => {
      rafCallbacks.push(cb);
      return rafCallbacks.length;
    });

    // Remove navigator.clipboard to test fallback
    const origClipboard = navigator.clipboard;
    Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true });

    const headEl = document.createElement('div');
    const bodyEl = mockEl.historyDiffBody;
    document.body.appendChild(headEl);

    // 1) Minimal preamble (no subject, no author, no sha, no body) + 1 file with quoted +++ path, multi-hunk, trailing blank line
    const diff1 = [
      'Merge: 111 222',
      'Date: Mon Jan 1 2025',
      'diff --git a/q.js b/q.js',
      '--- "a/q.js"',
      '+++ "b/q.js"',
      '@@ -1,1 +1,1 @@',
      '-a',
      '+b',
      '@@ -5,1 +5,1 @@',
      ' ctx',
      '',
      '',
      'diff --git plain.js plain.js',
      '--- plain.js',
      '+++ plain.js',
    ].join('\n');
    renderHistoryCommitDiff(headEl, bodyEl, 'minimal', diff1);
    expect(bodyEl.querySelector('.git-commit-detail-title').textContent).toBe('Commit details');
    expect(bodyEl.querySelector('.git-commit-files-bar-count').textContent).toBe('2 changed files');
    expect(headEl.querySelector('.git-diff-file-count').textContent).toBe('2 files');

    // Single file count
    renderHistoryCommitDiff(headEl, bodyEl, 'one', 'Date: Today\ndiff --git a/x.js b/x.js\n@@ -1 +1 @@\n+x');
    expect(bodyEl.querySelector('.git-commit-files-bar-count').textContent).toBe('1 changed file');
    expect(headEl.querySelector('.git-diff-file-count').textContent).toBe('1 file');

    // 2) Email-only author + sha without clipboard + deleted files with quoted and unquoted headers (no ---/+++)
    const diff2 = [
      'commit deadbeef',
      'Author: <only@email.com>',
      '',
      '    Subject only',
      'diff --git "a/del quoted.js" "b/del quoted.js"',
      'deleted file mode 100644',
      'diff --git a/del_plain.js b/del_plain.js',
      'deleted file mode 100644',
    ].join('\n');
    renderHistoryCommitDiff(headEl, bodyEl, 'del', diff2);
    const copyBtn = bodyEl.querySelector('.git-commit-copy-btn');
    copyBtn.click();
    expect(copyBtn.classList.contains('copied')).toBe(true);
    vi.advanceTimersByTime(1500);

    // Click inside options menu (should not close), then close before timer fires
    const gearBtn = headEl.querySelector('.git-diff-gear-btn');
    gearBtn.click();
    vi.advanceTimersByTime(0);
    const menu = document.getElementById('gitDiffOptionsMenu');
    menu.click();
    expect(document.getElementById('gitDiffOptionsMenu')).toBeTruthy();
    document.body.click();
    expect(document.getElementById('gitDiffOptionsMenu')).toBeNull();

    // 3) Large single file (> 2000 lines) in history card to exercise shouldContinue in both unified and split modes
    const bigLines = ['diff --git a/huge.js b/huge.js', 'index 111..222 100644', '@@ -1,1 +1,2200 @@'];
    for (let i = 0; i < 2200; i++) bigLines.push('+line ' + i);
    renderHistoryCommitDiff(headEl, bodyEl, 'huge', bigLines.join('\n'));
    const cardHead = bodyEl.querySelector('.git-diff-file-head');
    cardHead.click();
    // Click "Show all" in unified mode and run RAF
    const showAllUnified = bodyEl.querySelectorAll('.git-diff-more-bar button')[1];
    showAllUnified.click();
    if (rafCallbacks.length) rafCallbacks.shift()();

    // Toggle split view while card is expanded -> triggers activeHistorySplitRerender on large card
    changesSplitBtn.click();
    const showAllRerendered = bodyEl.querySelectorAll('.git-diff-more-bar button')[1];
    showAllRerendered.click();
    if (rafCallbacks.length) rafCallbacks.shift()();

    // Render fresh history diff while split view is already active
    renderHistoryCommitDiff(headEl, bodyEl, 'huge-split', bigLines.join('\n'));
    expect(headEl.querySelector('.git-diff-split-btn').classList.contains('active')).toBe(true);
    bodyEl.querySelector('.git-diff-file-head').click();
    const showAllSplit = bodyEl.querySelectorAll('.git-diff-more-bar button')[1];
    showAllSplit.click();
    if (rafCallbacks.length) rafCallbacks.shift()();

    // Disconnect bodyEl so activeHistorySplitRerender hits `!filesWrap.isConnected`
    bodyEl.remove();
    changesSplitBtn.click(); // toggles split back off and calls activeHistorySplitRerender while disconnected

    // Minimal bodyEl without classList
    const fakeBody = { innerHTML: '', appendChild: vi.fn() };
    renderHistoryCommitDiff(headEl, fakeBody, 't', '');
    expect(fakeBody.innerHTML).toContain('No diff output');

    Object.defineProperty(navigator, 'clipboard', { value: origClipboard, configurable: true });
    headEl.remove();
    vi.unstubAllGlobals();
  });

  it('renders media preview for binary image files when loadMediaPreview is provided', async () => {
    const headEl = document.createElement('div');
    const bodyEl = document.createElement('div');
    document.body.appendChild(headEl);
    document.body.appendChild(bodyEl);

    const diff = [
      'diff --git a/a.png b/a.png',
      'new file mode 100644',
      'Binary files /dev/null and b/a.png differ',
      'diff --git a/b.jpg b/b.jpg',
      'deleted file mode 100644',
      'Binary files a/b.jpg and /dev/null differ',
      'diff --git a/c.webp b/c.webp',
      'Binary files a/c.webp and b/c.webp differ',
      'diff --git a/d.gif b/d.gif',
      'Binary files a/d.gif and b/d.gif differ',
    ].join('\n');

    let resolvePending;
    let rejectPending;
    const loadMediaPreview = vi.fn((file) => {
      if (file.path === 'a.png') {
        return Promise.resolve({
          mediaType: 'image',
          dataUrl: 'data:image/png;base64,AAA',
          mimeType: 'image/png',
          sizeBytes: 128,
        });
      }
      if (file.path === 'b.jpg') return Promise.resolve(null);
      if (file.path === 'c.webp') return Promise.reject(new Error('too large'));
      return new Promise((res, rej) => {
        resolvePending = res;
        rejectPending = rej;
      });
    });

    renderHistoryCommitDiff(headEl, bodyEl, 'media', diff, { loadMediaPreview });
    const heads = bodyEl.querySelectorAll('.git-diff-file-head');

    // 1. Renders image preview on resolve
    heads[0].click();
    await new Promise((r) => setTimeout(r, 0));
    expect(bodyEl.querySelector('.media-preview-img')).not.toBeNull();
    expect(loadMediaPreview).toHaveBeenCalledWith(expect.objectContaining({ path: 'a.png', status: 'A', isBinary: true }));

    // 2. Falls back to raw diff when loader returns null
    heads[1].click();
    await new Promise((r) => setTimeout(r, 0));
    expect(bodyEl.querySelectorAll('.git-diff-file-body')[1].textContent).toContain('Binary files a/b.jpg and /dev/null differ');

    // 3. Falls back to raw diff when loader rejects
    heads[2].click();
    await new Promise((r) => setTimeout(r, 0));
    expect(bodyEl.querySelectorAll('.git-diff-file-body')[2].textContent).toContain('Binary files a/c.webp and b/c.webp differ');

    // 4. Ignores stale resolve & reject after collapsing
    heads[3].click(); // expand
    await Promise.resolve();
    heads[3].click(); // collapse before resolve
    resolvePending({ mediaType: 'image', dataUrl: 'x', mimeType: 'image/gif', sizeBytes: 1 });
    await new Promise((r) => setTimeout(r, 0));

    // Re-expand and collapse before reject
    renderHistoryCommitDiff(headEl, bodyEl, 'media2', 'diff --git a/d.gif b/d.gif\nBinary files a/d.gif and b/d.gif differ', {
      loadMediaPreview: () => new Promise((_, rej) => { rejectPending = rej; }),
    });
    const dHead = bodyEl.querySelector('.git-diff-file-head');
    dHead.click();
    await Promise.resolve();
    dHead.click();
    rejectPending(new Error('stale'));
    await new Promise((r) => setTimeout(r, 0));

    headEl.remove();
    bodyEl.remove();
  });
});

describe('parseDiffFileSection', () => {
  it('parses statuses, counts, binaries, and all header path fallbacks', () => {
    const mod = parseDiffFileSection([
      'diff --git a/a.js b/a.js',
      'index 111..222 100644',
      '--- a/a.js',
      '+++ b/a.js',
      '@@ -1,2 +1,2 @@',
      ' ctx',
      '-old',
      '+new',
      '@@ -5,1 +5,1 @@',
      '+more',
    ]);
    expect(mod).toMatchObject({ path: 'a.js', status: 'M', additions: 2, deletions: 1, isBinary: false });

    const added = parseDiffFileSection(['diff --git a/n.js b/n.js', 'new file mode 100644', '--- /dev/null', '+++ b/n.js']);
    expect(added).toMatchObject({ path: 'n.js', status: 'A' });

    const del = parseDiffFileSection(['diff --git a/gone b/gone', 'deleted file mode 100644', '--- a/gone', '+++ /dev/null']);
    expect(del).toMatchObject({ path: 'gone', status: 'D' });

    const rn = parseDiffFileSection(['diff --git a/o b/n', 'rename from o', 'rename to n']);
    expect(rn).toMatchObject({ path: 'o → n', status: 'R' });

    const cp = parseDiffFileSection(['diff --git a/c1 b/c2', 'copy from c1', 'copy to c2']);
    expect(cp).toMatchObject({ path: 'c1 → c2', status: 'C' });

    const bin1 = parseDiffFileSection(['diff --git a/i.png b/i.png', 'Binary files a/i.png and b/i.png differ']);
    expect(bin1).toMatchObject({ path: 'i.png', isBinary: true });

    const bin2 = parseDiffFileSection(['diff --git a/b.bin b/b.bin', 'GIT binary patch']);
    expect(bin2.isBinary).toBe(true);

    expect(parseDiffFileSection(['diff --cc merge.js']).path).toBe('merge.js');
    expect(parseDiffFileSection(['diff --combined comb.js']).path).toBe('comb.js');
    expect(parseDiffFileSection(['diff --git "a/q 1.js" "b/q 2.js"']).path).toBe('q 2.js');
    expect(parseDiffFileSection(['diff --git "a/q 1.js" "b/q 2.js"', 'deleted file mode 100644']).path).toBe('q 1.js');
    expect(parseDiffFileSection(['diff --git a/d1.js b/d2.js', 'deleted file mode 100644']).path).toBe('d1.js');
    expect(parseDiffFileSection(['diff --git   ']).path).toBe('Unknown file');
    expect(parseDiffFileSection([]).path).toBe('Unknown file');
  });

  it('renders expand 20 lines controls in history commit diff (unified & split) when repoRoot is set', async () => {
    const { gitState } = await import('../js/state.js');
    const prevRoot = gitState.repoRoot;
    gitState.repoRoot = '/repo';
    mockInvoke.mockResolvedValue({
      lines: ['ctx 19', 'ctx 20'],
      startLine: 19,
      endLine: 20,
      totalLines: 100,
    });
    try {
      const headEl = document.createElement('div');
      const bodyEl = document.createElement('div');
      document.body.appendChild(headEl);
      document.body.appendChild(bodyEl);

      const diff = [
        'commit abc1234',
        'Author: Dev <dev@example.com>',
        '',
        '    Test commit',
        'diff --git a/app.js b/app.js',
        'index 111..222 100644',
        '--- a/app.js',
        '+++ b/app.js',
        '@@ -21,3 +21,3 @@ function test() {',
        ' line 21',
        '-old 22',
        '+new 22',
        ' line 23',
      ].join('\n');

      renderHistoryCommitDiff(headEl, bodyEl, 'abc1234', diff, { headRev: 'abc1234', baseRev: 'abc1234^' });
      const cardHead = bodyEl.querySelector('.git-diff-file-head');
      cardHead.click();

      const expandUpBtn = bodyEl.querySelector('.git-diff-expand-btn[data-expand-dir="up"]');
      const expandDownBtn = bodyEl.querySelector('.git-diff-expand-bottom .git-diff-expand-btn[data-expand-dir="down"]');
      expect(expandUpBtn).toBeTruthy();
      expect(expandDownBtn).toBeTruthy();

      expandUpBtn.click();
      await Promise.resolve();
      await Promise.resolve();
      expect(bodyEl.querySelectorAll('.git-diff-expanded-ctx').length).toBe(2);

      // Toggle Split view and verify body still renders cleanly with expand buttons
      const splitBtn = headEl.querySelector('.git-diff-split-btn');
      splitBtn.click();
      expect(bodyEl.querySelector('.git-diff-split-table')).toBeTruthy();
      expect(bodyEl.querySelector('.git-diff-expand-btn[data-expand-dir="up"]')).toBeTruthy();
      // Toggle back to unified so other tests aren't affected
      splitBtn.click();
    } finally {
      gitState.repoRoot = prevRoot;
    }
  });

  it('syncs split mode horizontal scrollbars, wheel scrolling, and wrap toggling', () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    mockEl.changesDiffBody = container;
    const splitBtn = changesSplitBtn;
    const wrapBtn = changesWrapBtn;

    // Ensure wrap is OFF and split is ON
    if (container.classList.contains('wrap-lines')) wrapBtn.click();
    if (!container.classList.contains('git-diff-split')) splitBtn.click();

    const diff = [
      'diff --git a/long.md b/long.md',
      '--- a/long.md',
      '+++ b/long.md',
      '@@ -1,2 +1,2 @@',
      '-' + 'a'.repeat(200),
      '+' + 'b'.repeat(240),
      ' short',
    ].join('\n');

    renderUnifiedDiff(container, diff, 'long.md');
    const table = container.querySelector('.git-diff-split-table');
    const hscroll = table.querySelector('.git-diff-split-hscroll');
    const leftTrack = table.querySelector('.git-diff-split-hscroll-side.left .git-diff-split-hscroll-track');
    const rightTrack = table.querySelector('.git-diff-split-hscroll-side.right .git-diff-split-hscroll-track');
    const leftSpacer = leftTrack.querySelector('.git-diff-split-hscroll-spacer');
    const rightSpacer = rightTrack.querySelector('.git-diff-split-hscroll-spacer');
    const leftCode = table.querySelector('.git-diff-split-left .git-diff-split-code');
    const rightCode = table.querySelector('.git-diff-split-right .git-diff-split-code');
    expect(hscroll).toBeTruthy();
    expect(leftCode.querySelector('.git-diff-split-code-inner')).toBeTruthy();

    // Stub layout metrics (jsdom defaults clientWidth/scrollWidth to 0)
    Object.defineProperty(leftCode, 'clientWidth', { value: 300, configurable: true });
    Object.defineProperty(leftCode.firstElementChild, 'scrollWidth', { value: 900, configurable: true });
    Object.defineProperty(leftCode.firstElementChild, 'offsetWidth', { value: 900, configurable: true });
    Object.defineProperty(rightCode, 'clientWidth', { value: 300, configurable: true });
    Object.defineProperty(rightCode.firstElementChild, 'scrollWidth', { value: 1100, configurable: true });
    Object.defineProperty(rightCode.firstElementChild, 'offsetWidth', { value: 1100, configurable: true });
    Object.defineProperty(leftTrack, 'clientWidth', { value: 300, configurable: true });
    Object.defineProperty(leftTrack, 'scrollWidth', { value: 900, configurable: true });
    Object.defineProperty(rightTrack, 'clientWidth', { value: 300, configurable: true });
    Object.defineProperty(rightTrack, 'scrollWidth', { value: 1100, configurable: true });

    // Trigger sync via wrap toggle OFF -> ON -> OFF
    wrapBtn.click(); // wrap ON -> hides hscroll and resets offsets
    expect(hscroll.classList.contains('visible')).toBe(false);
    expect(table.style.getPropertyValue('--split-scroll-left')).toBe('0px');

    // Wheel while wrap ON is ignored
    const ignoredWheel = new WheelEvent('wheel', { deltaX: 40, cancelable: true, bubbles: true });
    leftCode.dispatchEvent(ignoredWheel);
    expect(ignoredWheel.defaultPrevented).toBe(false);

    wrapBtn.click(); // wrap OFF -> measures overflow and shows hscroll
    expect(hscroll.classList.contains('visible')).toBe(true);
    expect(leftSpacer.style.width).toBe('900px');
    expect(rightSpacer.style.width).toBe('1100px');

    // Native track scroll events update CSS vars
    leftTrack.scrollLeft = 120;
    leftTrack.dispatchEvent(new Event('scroll'));
    expect(table.style.getPropertyValue('--split-scroll-left')).toBe('120px');

    rightTrack.scrollLeft = 80;
    rightTrack.dispatchEvent(new Event('scroll'));
    expect(table.style.getPropertyValue('--split-scroll-right')).toBe('80px');

    // Horizontal wheel on left cell scrolls left track and prevents default
    const wheelLeft = new WheelEvent('wheel', { deltaX: 50, cancelable: true, bubbles: true });
    leftCode.dispatchEvent(wheelLeft);
    expect(wheelLeft.defaultPrevented).toBe(true);
    expect(leftTrack.scrollLeft).toBe(170);
    expect(table.style.getPropertyValue('--split-scroll-left')).toBe('170px');

    // Shift + vertical wheel on right cell scrolls right track
    const wheelRight = new WheelEvent('wheel', { deltaY: 60, shiftKey: true, cancelable: true, bubbles: true });
    rightCode.dispatchEvent(wheelRight);
    expect(wheelRight.defaultPrevented).toBe(true);
    expect(rightTrack.scrollLeft).toBe(140);
    expect(table.style.getPropertyValue('--split-scroll-right')).toBe('140px');

    // Vertical-only wheel (no deltaX, no shift) is ignored
    const verticalWheel = new WheelEvent('wheel', { deltaY: 40, cancelable: true, bubbles: true });
    leftCode.dispatchEvent(verticalWheel);
    expect(verticalWheel.defaultPrevented).toBe(false);

    // Wheel outside split cells (e.g. on meta row) is ignored
    const metaRow = table.querySelector('.git-diff-split-full');
    const metaWheel = new WheelEvent('wheel', { deltaX: 30, cancelable: true, bubbles: true });
    metaRow.dispatchEvent(metaWheel);
    expect(metaWheel.defaultPrevented).toBe(false);

    // Restore split off so subsequent tests start clean
    splitBtn.click();
  });
});
