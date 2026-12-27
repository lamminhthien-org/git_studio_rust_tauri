import { describe, it, expect, vi, beforeEach } from 'vitest';

const renderUnifiedDiffMock = vi.fn();

vi.mock('../js/diff.js', () => ({
  renderUnifiedDiff: (...args) => renderUnifiedDiffMock(...args),
}));

function createDom() {
  document.body.innerHTML = `
    <span id="gitTagsCount"></span>
    <input id="gitTagFilterInput" />
    <input id="gitTagNameInput" />
    <input id="gitTagTargetInput" />
    <input id="gitTagMessageInput" />
    <button id="gitTagCreateBtn">Create</button>
    <button id="gitTagPushAllBtn">Push All</button>
    <div id="gitTagsList"></div>
    <div id="gitTagDiffHead"></div>
    <div id="gitTagDiffBody"></div>
    <div id="toast"></div>
  `;
}

const sampleTags = [
  {
    name: 'v1.0.0',
    sha: 'abcdef1234567890',
    shortSha: 'abcdef1',
    date: '2026-01-02T00:00:00Z',
    message: 'Release 1.0.0',
    isAnnotated: true,
    tagger: 'Alice',
  },
  {
    name: 'v0.1.0',
    sha: '1234567890abcdef',
    shortSha: '1234567',
    date: '2026-01-01T00:00:00Z',
    message: 'Initial beta',
    isAnnotated: false,
    tagger: '',
  },
];

describe('tags', () => {
  beforeEach(() => {
    vi.resetModules();
    renderUnifiedDiffMock.mockReset();
    createDom();
  });

  it('loads and renders tags, handles empty state and filter', async () => {
    const { gitState } = await import('../js/state.js');
    const { loadTags, initTagsUI } = await import('../js/tags.js');

    // No repoRoot -> no-op
    expect(await loadTags()).toEqual([]);

    gitState.repoRoot = '/repo';
    initTagsUI();

    // Empty tags list
    window.__TAURI__.core.invoke.mockResolvedValueOnce([]);
    await loadTags();
    expect(document.getElementById('gitTagsList').textContent).toContain('No tags found.');
    expect(document.getElementById('gitTagsCount').textContent).toBe('');

    // Populated tags list
    window.__TAURI__.core.invoke.mockResolvedValueOnce(sampleTags);
    await loadTags();
    expect(document.getElementById('gitTagsCount').textContent).toBe('(2)');
    expect(document.querySelectorAll('#gitTagsList .git-item').length).toBe(2);

    // Filter matching one tag
    const filterInput = document.getElementById('gitTagFilterInput');
    filterInput.value = 'v1.0';
    filterInput.dispatchEvent(new Event('input'));
    expect(document.querySelectorAll('#gitTagsList .git-item').length).toBe(1);
    expect(document.querySelector('#gitTagsList .git-item-name').textContent).toBe('v1.0.0');

    // Filter matching nothing
    filterInput.value = 'nonexistent';
    filterInput.dispatchEvent(new Event('input'));
    expect(document.getElementById('gitTagsList').textContent).toContain('No tags match filter.');
  });

  it('creates a tag and reloads list', async () => {
    const { gitState } = await import('../js/state.js');
    const { initTagsUI } = await import('../js/tags.js');

    gitState.repoRoot = '/repo';
    initTagsUI();

    // Empty name validation
    document.getElementById('gitTagCreateBtn').click();
    await Promise.resolve();
    expect(document.getElementById('toast').textContent).toContain('Tag name is required');

    // Valid create
    document.getElementById('gitTagNameInput').value = 'v2.0.0';
    document.getElementById('gitTagTargetInput').value = 'HEAD';
    document.getElementById('gitTagMessageInput').value = 'Major release';
    window.__TAURI__.core.invoke
      .mockResolvedValueOnce(undefined) // git_create_tag
      .mockResolvedValueOnce(sampleTags); // git_list_tags

    document.getElementById('gitTagCreateBtn').click();
    await vi.waitFor(() => {
      expect(window.__TAURI__.core.invoke).toHaveBeenCalledWith('git_create_tag', {
        repoPath: '/repo',
        name: 'v2.0.0',
        target: 'HEAD',
        message: 'Major release',
      });
    });
    expect(document.getElementById('gitTagNameInput').value).toBe('');
    expect(document.getElementById('toast').textContent).toContain('Created tag v2.0.0');
  });

  it('deletes local and remote tags', async () => {
    const { appState, gitState } = await import('../js/state.js');
    const { loadTags } = await import('../js/tags.js');

    appState.repositories = [{ id: 'r1', name: 'Repo', path: '/repo', accountId: 'acct-1' }];
    appState.activeRepoId = 'r1';
    gitState.repoRoot = '/repo';

    window.__TAURI__.core.invoke.mockResolvedValueOnce(sampleTags);
    await loadTags();

    // Delete local
    window.__TAURI__.core.invoke
      .mockResolvedValueOnce(undefined) // git_delete_tag
      .mockResolvedValueOnce([sampleTags[1]]); // git_list_tags
    document.querySelector('#gitTagsList .delete-tag-btn').click();
    await vi.waitFor(() => {
      expect(window.__TAURI__.core.invoke).toHaveBeenCalledWith('git_delete_tag', {
        repoPath: '/repo',
        name: 'v1.0.0',
        deleteRemote: false,
        accountId: 'acct-1',
      });
      expect(document.querySelectorAll('#gitTagsList .git-item').length).toBe(1);
    });

    // Delete remote
    window.__TAURI__.core.invoke
      .mockResolvedValueOnce(undefined) // git_delete_tag
      .mockResolvedValueOnce([]); // git_list_tags
    document.querySelector('#gitTagsList .delete-remote-tag-btn').click();
    await vi.waitFor(() => {
      expect(window.__TAURI__.core.invoke).toHaveBeenCalledWith('git_delete_tag', {
        repoPath: '/repo',
        name: 'v0.1.0',
        deleteRemote: true,
        accountId: 'acct-1',
      });
    });
  });

  it('pushes single tag and all tags', async () => {
    const { appState, gitState } = await import('../js/state.js');
    const { loadTags, initTagsUI } = await import('../js/tags.js');

    appState.repositories = [{ id: 'r1', name: 'Repo', path: '/repo', accountId: 'acct-1' }];
    appState.activeRepoId = 'r1';
    gitState.repoRoot = '/repo';
    initTagsUI();

    window.__TAURI__.core.invoke.mockResolvedValueOnce(sampleTags);
    await loadTags();

    // Push single tag
    window.__TAURI__.core.invoke.mockResolvedValueOnce('pushed');
    document.querySelector('#gitTagsList .push-tag-btn').click();
    await vi.waitFor(() => {
      expect(window.__TAURI__.core.invoke).toHaveBeenCalledWith('git_push_tag', {
        repoPath: '/repo',
        name: 'v1.0.0',
        accountId: 'acct-1',
      });
    });
    expect(document.getElementById('toast').textContent).toContain('Pushed tag v1.0.0');

    // Push all tags
    window.__TAURI__.core.invoke.mockResolvedValueOnce('pushed all');
    document.getElementById('gitTagPushAllBtn').click();
    await vi.waitFor(() => {
      expect(window.__TAURI__.core.invoke).toHaveBeenCalledWith('git_push_tag', {
        repoPath: '/repo',
        name: null,
        accountId: 'acct-1',
      });
    });
    expect(document.getElementById('toast').textContent).toContain('Pushed all tags');
  });

  it('checks out a tag and previews commit diff on click', async () => {
    const { gitState } = await import('../js/state.js');
    const { loadTags } = await import('../js/tags.js');

    gitState.repoRoot = '/repo';
    window.__TAURI__.core.invoke.mockResolvedValueOnce(sampleTags);
    await loadTags();

    // Checkout tag
    window.__TAURI__.core.invoke.mockResolvedValueOnce('HEAD is now at abcdef1');
    document.querySelector('#gitTagsList .checkout-tag-btn').click();
    await vi.waitFor(() => {
      expect(window.__TAURI__.core.invoke).toHaveBeenCalledWith('git_checkout_tag', {
        repoPath: '/repo',
        name: 'v1.0.0',
      });
    });
    expect(document.getElementById('toast').textContent).toContain('Checked out tag v1.0.0');

    // Click tag row to preview diff
    window.__TAURI__.core.invoke.mockResolvedValueOnce('diff --git a/a.txt b/a.txt');
    document.querySelector('#gitTagsList .git-item').click();
    await vi.waitFor(() => {
      expect(window.__TAURI__.core.invoke).toHaveBeenCalledWith('git_commit_diff', {
        repoPath: '/repo',
        sha: 'abcdef1234567890',
      });
    });
    expect(document.getElementById('gitTagDiffHead').textContent).toContain('v1.0.0');
    expect(renderUnifiedDiffMock).toHaveBeenCalledWith(
      document.getElementById('gitTagDiffBody'),
      'diff --git a/a.txt b/a.txt'
    );
  });
});
