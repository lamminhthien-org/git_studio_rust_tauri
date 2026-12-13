const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const source = require('./source-loader.cjs');

function setup({ accounts = [{ id: 'account', login: 'test', host: 'github.com' }], remotes = [], failPublish = false, failPush = false } = {}) {
  const nodes = new Map();
  const node = (id) => {
    if (!nodes.has(id)) nodes.set(id, {
      value: '', checked: false, disabled: false, style: {}, textContent: '',
      classList: {
        values: new Set(),
        add(value) { this.values.add(value); },
        remove(value) { this.values.delete(value); },
        contains(value) { return this.values.has(value); },
      },
      focus() {},
      querySelectorAll() { return []; },
    });
    return nodes.get(id);
  };
  const calls = [];
  const active = { id: 'local', name: 'local', path: '/local', accountId: 'account' };
  const context = vm.createContext({
    document: { getElementById: node },
    appState: { accounts, defaultAccountId: 'account' },
    gitState: { credentials: { remotes } },
    getActiveRepo: () => active,
    escapeHtml: (value) => value,
    openAccountsModal() {},
    openFolderDialog: async () => '/parent',
    showToast() {},
    parseRustError: (error) => ({ message: String(error) }),
    applyAppState() {},
    syncActiveRepoView: async () => {},
    invoke: async (command, args) => {
      calls.push({ command, args });
      if (command === 'get_default_clone_dir') return '/parent';
      if (command === 'create_repository') return active;
      if (command === 'publish_repository' && failPublish) throw new Error('API denied');
      if (command === 'publish_repository' && failPush) {
        remotes.push({ name: 'origin' });
        throw new Error('Push failed. Use Push to retry.');
      }
      return {};
    },
    el: Object.fromEntries(['pushHeaderBtn', 'publishBtn', 'forcePushHeaderBtn', 'forcePushBtn', 'pullBtn']
      .map((key) => [key, node(key)])),
  });
  vm.runInContext(source.slice(source.indexOf('// ---- Create / Publish Repository ----'),
    source.indexOf('// ---- Multi-Account GitHub Modal ----')), context);
  const start = source.indexOf('function updatePushButtons(');
  vm.runInContext(source.slice(start, source.indexOf('\nfunction renderChangesList', start)), context);
  return { context, node, calls, run: (code) => vm.runInContext(code, context) };
}

test('Publish Repository is visible only without origin; branch publishing stays separate', () => {
  for (const [remotes, expected] of [[[], ''], [[{ name: 'upstream' }], ''], [[{ name: 'origin' }], 'none']]) {
    const app = setup({ remotes });
    app.run('updatePushButtons({ upstream: "", ahead: 0, behind: 0 })');
    assert.equal(app.node('publishRepositoryBtn').style.display, expected);
    if (expected === 'none') assert.match(app.node('pushHeaderBtn').textContent, /Publish Branch/);
  }
});

test('publishing defaults to private and uses the selected account and local path', async () => {
  const app = setup();
  await app.run('openRepositoryModal("publish")');
  assert.equal(app.node('repositoryPrivate').checked, true);
  app.node('repositoryDescription').value = 'Description';
  await app.node('repositoryConfirmBtn').onclick();
  const call = app.calls.find(({ command }) => command === 'publish_repository');
  assert.deepEqual(JSON.parse(JSON.stringify(call.args)), {
    repoPath: '/local', accountId: 'account', name: 'local', description: 'Description', private: true,
  });
});

test('a failed push retains origin and prevents duplicate repository creation', async () => {
  const app = setup({ failPush: true });
  await app.run('openRepositoryModal("publish")');
  await app.node('repositoryConfirmBtn').onclick();
  assert.match(app.node('repositoryStatus').textContent, /Use Push to retry/);
  assert.equal(app.node('repositoryConfirmBtn').disabled, true);
  app.run('updatePushButtons({ upstream: "", ahead: 0, behind: 0 })');
  assert.equal(app.node('publishRepositoryBtn').style.display, 'none');
  assert.equal(app.node('pushHeaderBtn').style.display, '');
});

test('a configured upstream without origin still supports pushing', () => {
  const app = setup({ remotes: [{ name: 'upstream' }] });
  app.run('updatePushButtons({ upstream: "upstream/main", ahead: 1, behind: 0 })');
  assert.equal(app.node('publishRepositoryBtn').style.display, '');
  assert.equal(app.node('pushHeaderBtn').style.display, '');
  assert.equal(app.node('forcePushBtn').disabled, false);
});

test('create and publish can retry API failures without creating another local repository', async () => {
  const app = setup({ failPublish: true });
  await app.run('openRepositoryModal("create")');
  app.node('repositoryName').value = 'new-repo';
  await app.node('repositoryConfirmBtn').onclick();
  assert.match(app.node('repositoryStatus').textContent, /API denied/);
  assert.equal(app.node('repositoryConfirmBtn').textContent, 'Publish Repository');
  await app.node('repositoryConfirmBtn').onclick();
  assert.equal(app.calls.filter(({ command }) => command === 'create_repository').length, 1);
  assert.equal(app.calls.filter(({ command }) => command === 'publish_repository').length, 2);
});

test('local-only creation does not publish and invalid names do not invoke the backend', async () => {
  const app = setup();
  await app.run('openRepositoryModal("create")');
  app.node('repositoryName').value = '../escape';
  await app.node('repositoryConfirmBtn').onclick();
  assert.equal(app.calls.some(({ command }) => command === 'create_repository'), false);
  app.node('repositoryName').value = 'new-repo';
  app.node('repositoryPublish').checked = false;
  await app.node('repositoryConfirmBtn').onclick();
  assert.equal(app.calls.filter(({ command }) => command === 'create_repository').length, 1);
  assert.equal(app.calls.some(({ command }) => command === 'publish_repository'), false);
});

test('no account prevents submission; an origin prevents opening publish', async () => {
  const signedOut = setup({ accounts: [] });
  await signedOut.run('openRepositoryModal("create")');
  assert.equal(signedOut.node('repositoryConfirmBtn').disabled, true);
  const published = setup({ remotes: [{ name: 'origin' }] });
  await published.run('openRepositoryModal("publish")');
  assert.equal(published.node('repositoryModal').classList.contains('open'), false);
});

function setupSelectCommit({ selectedCommits = [], diffResult = 'diff-output', failInvoke = false, onInvoke } = {}) {
  const nodes = new Map();
  const node = (id) => {
    if (!nodes.has(id)) nodes.set(id, { textContent: '', innerHTML: '', firstChild: null, onclick: null });
    return nodes.get(id);
  };
  const inserted = [];
  const historyDiffBody = {
    innerHTML: '',
    firstChild: { id: 'first-child' },
    insertBefore(el, ref) {
      inserted.push({ el, ref });
    },
  };
  const historyDiffHead = { textContent: '' };
  const calls = [];
  const rendered = [];
  const cherryPicked = [];
  const context = vm.createContext({
    document: {
      getElementById: node,
      createElement: (tag) => ({ tagName: tag.toUpperCase(), className: '', innerHTML: '' }),
    },
    gitState: { repoRoot: '/repo', selectedCommitSha: null },
    el: { historyDiffHead, historyDiffBody },
    getSelectedCommitsChronological: () => selectedCommits,
    renderHistoryCommitDiff: (head, body, title, diff) => {
      rendered.push({ head, body, title, diff });
    },
    openCherryPickModal: (commits) => {
      cherryPicked.push(commits);
    },
    escapeHtml: (value) => String(value),
    parseRustError: (error) => ({ message: error && error.message ? error.message : String(error) }),
    invoke: async (command, args) => {
      calls.push({ command, args });
      if (onInvoke) await onInvoke(command, args);
      if (failInvoke) throw new Error('diff failed');
      return diffResult;
    },
  });
  const start = source.indexOf('async function selectCommit(commit)');
  const end = source.indexOf('\nfunction ', start);
  const slice = end === -1 ? source.slice(start) : source.slice(start, end);
  vm.runInContext(slice, context);
  return { context, node, calls, rendered, inserted, cherryPicked, historyDiffHead, historyDiffBody };
}

test('selectCommit loads single commit diff and renders without multi-summary', async () => {
  const commit = { sha: 'abc123456', shortSha: 'abc1234', subject: 'Initial commit' };
  const app = setupSelectCommit({ selectedCommits: [commit], diffResult: 'single-diff' });
  await app.context.selectCommit(commit);
  assert.equal(app.context.gitState.selectedCommitSha, 'abc123456');
  assert.equal(app.historyDiffHead.textContent, 'abc1234 — Initial commit');
  assert.deepEqual(JSON.parse(JSON.stringify(app.calls)), [{ command: 'git_commit_diff', args: { repoPath: '/repo', sha: 'abc123456' } }]);
  assert.equal(app.rendered.length, 1);
  assert.equal(app.rendered[0].diff, 'single-diff');
  assert.equal(app.inserted.length, 0);
});

test('selectCommit loads multi-commit diff, renders summary, and wires cherry-pick button', async () => {
  const c1 = { sha: '1111111', shortSha: '1111111', subject: 'First' };
  const c2 = { sha: '2222222', shortSha: '2222222', subject: 'Second' };
  const app = setupSelectCommit({ selectedCommits: [c1, c2], diffResult: 'multi-diff' });
  await app.context.selectCommit(c2);
  assert.equal(app.historyDiffHead.textContent, '2 commits selected (1111111 → 2222222)');
  assert.deepEqual(JSON.parse(JSON.stringify(app.calls)), [{ command: 'git_multi_commit_diff', args: { repoPath: '/repo', shas: ['1111111', '2222222'] } }]);
  assert.equal(app.rendered.length, 1);
  assert.equal(app.rendered[0].diff, 'multi-diff');
  assert.equal(app.inserted.length, 1);
  assert.equal(app.inserted[0].el.className, 'git-multi-summary');
  assert.equal(app.inserted[0].ref, app.historyDiffBody.firstChild);
  app.node('gitMultiDiffCpBtn').onclick();
  assert.deepEqual(app.cherryPicked, [[c1, c2]]);
});

test('selectCommit ignores stale response when selection changes mid-flight', async () => {
  const c1 = { sha: '1111111', shortSha: '1111111', subject: 'First' };
  let app;
  app = setupSelectCommit({
    selectedCommits: [c1],
    onInvoke: async () => {
      app.context.gitState.selectedCommitSha = 'other-sha';
    },
  });
  await app.context.selectCommit(c1);
  assert.equal(app.rendered.length, 0);
  assert.equal(app.inserted.length, 0);
});

test('selectCommit renders error message on failure and ignores stale errors', async () => {
  const c1 = { sha: '1111111', shortSha: '1111111', subject: 'First' };
  const app = setupSelectCommit({ selectedCommits: [c1], failInvoke: true });
  await app.context.selectCommit(c1);
  assert.equal(app.historyDiffBody.innerHTML, '<div class="git-empty error">diff failed</div>');

  let staleApp;
  staleApp = setupSelectCommit({
    selectedCommits: [c1],
    failInvoke: true,
    onInvoke: async () => {
      staleApp.context.gitState.selectedCommitSha = 'other-sha';
    },
  });
  await staleApp.context.selectCommit(c1);
  assert.equal(staleApp.historyDiffBody.innerHTML, '<div class="git-empty">Loading commit diff...</div>');
});
