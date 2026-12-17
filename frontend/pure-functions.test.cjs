const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const source = require('./source-loader.cjs');

// Load top-level function/const declarations by name, without running page wiring.
function load(names, extra = {}) {
  const context = vm.createContext({ ...extra });
  for (const name of names) {
    const m = new RegExp(`^(?:async )?function ${name}\\(|^const ${name}\\b`, 'm').exec(source);
    assert.ok(m, `${name} not found`);
    const end = source.indexOf('\n}\n', m.index);
    const stop = source.startsWith('const', m.index) ? source.indexOf(';\n', m.index) + 1 : end + 2;
    vm.runInContext(source.slice(m.index, stop), context);
  }
  return context;
}
const run = (ctx, code) => JSON.parse(JSON.stringify(vm.runInContext(code, ctx)));

test('escapeHtml escapes special characters and null', () => {
  const c = load(['escapeHtml']);
  assert.equal(c.escapeHtml(`<a href="x">'&'</a>`), '&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;');
  assert.equal(c.escapeHtml(null), '');
});

test('parseRustError parses JSON payloads and falls back to raw text', () => {
  const c = load(['parseRustError']);
  assert.equal(c.parseRustError('{"message":"boom","hasConflicts":true}').hasConflicts, true);
  assert.deepEqual(run(c, `parseRustError('plain')`), { message: 'plain', hasConflicts: false, operation: null });
  assert.equal(c.parseRustError(new Error('x')).message, 'x');
});

test('clampZoom bounds and rounds values', () => {
  const c = load(['ZOOM_MIN', 'ZOOM_MAX', 'clampZoom']);
  assert.equal(c.clampZoom(10), 2.5);
  assert.equal(c.clampZoom(0), 0.5);
  assert.equal(c.clampZoom('abc'), 1);
  assert.equal(c.clampZoom(1.2345), 1.23);
});

test('stripDiffPathPrefix removes quotes and a/ b/ prefixes', () => {
  const c = load(['stripDiffPathPrefix']);
  assert.equal(c.stripDiffPathPrefix('a/src/x.js'), 'src/x.js');
  assert.equal(c.stripDiffPathPrefix('"b/with space.txt"'), 'with space.txt');
  assert.equal(c.stripDiffPathPrefix(undefined), '');
});

const diffFns = ['stripDiffPathPrefix', 'parseDiffFileSection', 'parseCommitDiff'];

test('parseCommitDiff splits preamble and files with counts', () => {
  const c = load(diffFns);
  const diff = [
    'commit abc', 'Author: me', '',
    'diff --git a/a.txt b/a.txt', '--- a/a.txt', '+++ b/a.txt', '@@ -1,2 +1,2 @@', ' keep', '-old', '+new', '+more',
    'diff --git a/new.txt b/new.txt', 'new file mode 100644', '--- /dev/null', '+++ b/new.txt', '@@ -0,0 +1 @@', '+hi', '',
  ].join('\n');
  const r = run(c, `parseCommitDiff(${JSON.stringify(diff)})`);
  assert.deepEqual(r.preambleLines, ['commit abc', 'Author: me']);
  assert.equal(r.files.length, 2);
  assert.deepEqual(
    r.files.map(({ path, status, additions, deletions }) => ({ path, status, additions, deletions })),
    [
      { path: 'a.txt', status: 'M', additions: 2, deletions: 1 },
      { path: 'new.txt', status: 'A', additions: 1, deletions: 0 },
    ],
  );
});

test('parseDiffFileSection handles renames, deletes and binaries', () => {
  const c = load(diffFns);
  const rn = run(c, `parseDiffFileSection(['diff --git a/o b/n','rename from o','rename to n'])`);
  assert.equal(rn.status, 'R');
  assert.equal(rn.path, 'o → n');
  const del = run(c, `parseDiffFileSection(['diff --git a/gone b/gone','deleted file mode 100644','--- a/gone','+++ /dev/null'])`);
  assert.equal(del.status, 'D');
  assert.equal(del.path, 'gone');
  const bin = run(c, `parseDiffFileSection(['diff --git a/i.png b/i.png','Binary files a/i.png and b/i.png differ'])`);
  assert.equal(bin.isBinary, true);
  assert.equal(bin.path, 'i.png');
});

test('parseSplitDiffRows pairs deletions and additions with line numbers', () => {
  const c = load(['parseSplitDiffRows']);
  const lines = [
    'diff --git a/a.txt b/a.txt',
    '--- a/a.txt',
    '+++ b/a.txt',
    '@@ -10,3 +10,4 @@',
    ' ctx',
    '-old1',
    '+new1',
    '+new2',
    ' end',
  ];
  const rows = run(c, `parseSplitDiffRows(${JSON.stringify(lines)})`);
  assert.equal(rows[0].type, 'meta');
  assert.equal(rows[3].type, 'hunk');
  assert.deepEqual(rows[4], {
    type: 'context',
    left: { num: 10, text: 'ctx', kind: 'ctx' },
    right: { num: 10, text: 'ctx', kind: 'ctx' },
  });
  assert.deepEqual(rows[5], {
    type: 'change',
    left: { num: 11, text: 'old1', kind: 'del' },
    right: { num: 11, text: 'new1', kind: 'add' },
  });
  assert.deepEqual(rows[6], {
    type: 'change',
    left: null,
    right: { num: 12, text: 'new2', kind: 'add' },
  });
  assert.deepEqual(rows[7], {
    type: 'context',
    left: { num: 12, text: 'end', kind: 'ctx' },
    right: { num: 13, text: 'end', kind: 'ctx' },
  });
});

test('parseUnifiedDiffLines tracks old and new line numbers across hunks', () => {
  const c = load(['parseUnifiedDiffLines']);
  const lines = [
    'diff --git a/foo.js b/foo.js',
    '--- a/foo.js',
    '+++ b/foo.js',
    '@@ -10,3 +10,4 @@',
    ' ctx',
    '-old1',
    '+new1',
    '+new2',
    ' end',
    '',
  ];
  const rows = run(c, `parseUnifiedDiffLines(${JSON.stringify(lines)})`);
  assert.equal(rows.length, 9);
  assert.deepEqual(rows[0], { type: 'meta', text: 'diff --git a/foo.js b/foo.js', oldNum: null, newNum: null });
  assert.deepEqual(rows[3], { type: 'hunk', text: '@@ -10,3 +10,4 @@', oldNum: null, newNum: null });
  assert.deepEqual(rows[4], { type: 'ctx', text: 'ctx', oldNum: 10, newNum: 10 });
  assert.deepEqual(rows[5], { type: 'del', text: 'old1', oldNum: 11, newNum: null });
  assert.deepEqual(rows[6], { type: 'add', text: 'new1', oldNum: null, newNum: 11 });
  assert.deepEqual(rows[7], { type: 'add', text: 'new2', oldNum: null, newNum: 12 });
  assert.deepEqual(rows[8], { type: 'ctx', text: 'end', oldNum: 12, newNum: 13 });
});

test('extractTagsFromRefs returns only tag names', () => {
  const c = load(['extractTagsFromRefs']);
  assert.deepEqual(run(c, `extractTagsFromRefs('HEAD -> main, tag: v1.0, origin/main, tag: v0.9')`), ['v1.0', 'v0.9']);
  assert.deepEqual(run(c, `extractTagsFromRefs('')`), []);
});

test('parseConflictHunks finds ours/theirs and counts markers', () => {
  const c = load(['parseConflictHunks', 'countConflictMarkerLines']);
  const text = 'a\n<<<<<<< HEAD\nours\n=======\ntheirs\n>>>>>>> branch\nb\n';
  const hunks = run(c, `parseConflictHunks(${JSON.stringify(text)})`);
  assert.equal(hunks.length, 1);
  assert.equal(hunks[0].ours, 'ours\n');
  assert.equal(hunks[0].theirs, 'theirs\n');
  assert.equal(text.slice(hunks[0].start, hunks[0].end).startsWith('<<<<<<<'), true);
  assert.equal(c.countConflictMarkerLines(text), 1);
  assert.equal(c.countConflictMarkerLines('clean'), 0);
});

test('prFormatDuration and prChecksCounts format output', () => {
  const c = load(['prFormatDuration', 'prChecksCounts']);
  assert.equal(c.prFormatDuration(null), '');
  assert.equal(c.prFormatDuration(45), '45s');
  assert.equal(c.prFormatDuration(125), '2m 5s');
  const checks = { items: [{ state: 'success' }, { state: 'success' }, { state: 'failure' }] };
  assert.equal(c.prChecksCounts(checks), '2 successful and 1 failing checks');
});

test('GitHub URL builders handle commits, branches, and files', () => {
  const gitState = {
    credentials: {
      remotes: [{ name: 'origin', url: 'git@github.com:octocat/hello-world.git' }],
    },
    branches: { current: 'feature/my-branch' },
  };
  const c = load(
    ['getGitHubRemoteInfo', 'encodeGitHubPath', 'buildGitHubCommitUrl', 'buildGitHubBranchUrl', 'buildGitHubFileUrl'],
    { gitState }
  );
  assert.equal(c.buildGitHubCommitUrl('abc1234'), 'https://github.com/octocat/hello-world/commit/abc1234');
  assert.equal(c.buildGitHubBranchUrl('main'), 'https://github.com/octocat/hello-world/tree/main');
  assert.equal(c.buildGitHubBranchUrl('origin/feature/my-branch'), 'https://github.com/octocat/hello-world/tree/feature/my-branch');
  assert.equal(c.buildGitHubFileUrl('src/my file.js'), 'https://github.com/octocat/hello-world/blob/feature/my-branch/src/my%20file.js');
  assert.equal(c.buildGitHubFileUrl('README.md', 'main'), 'https://github.com/octocat/hello-world/blob/main/README.md');
  assert.equal(c.buildGitHubCommitUrl('abc1234', []), null);
});

test('parseConflictHunks handles many unclosed conflict markers in linear time', () => {
  const c = load(['parseConflictHunks']);
  const malformed = '<<<<<<< HEAD\nline a\n=======\nline b\n'.repeat(250);
  const t0 = performance.now();
  const hunks = c.parseConflictHunks(malformed);
  const elapsed = performance.now() - t0;
  assert.equal(hunks.length, 0);
  assert.ok(elapsed < 100, `Expected linear-time scan (<100ms), got ${elapsed.toFixed(1)}ms`);
});

test('debounce coalesces rapid calls into one trailing invocation', async () => {
  const c = load(['debounce'], { setTimeout, clearTimeout });
  const calls = [];
  const fn = c.debounce((val) => calls.push(val), 25);
  fn('a');
  fn('b');
  fn('c');
  assert.deepEqual(calls, []);
  await new Promise((r) => setTimeout(r, 50));
  assert.deepEqual(calls, ['c']);
});

test('renderPrBody renders markdown headings, lists, code, links, images, and escapes HTML', () => {
  const c = load(['escapeHtml', 'isSafeHttpUrl', 'renderMdInline', 'renderPrBody']);
  assert.equal(c.renderPrBody('   '), '');
  const md = [
    '## Ticket',
    '- Key: **DGLP-32771**',
    '- Link: https://example.com/browse/DGLP-32771',
    '',
    'Uses `initiativeId` and <script>alert(1)</script>.',
    '',
    '```ts',
    'const x = 1 < 2;',
    '```',
    '',
    '<img width="100" alt="shot" src="https://example.com/a.png">',
  ].join('\n');
  const html = c.renderPrBody(md);
  assert.match(html, /<h2 class="pr-md-h">Ticket<\/h2>/);
  assert.match(html, /<ul class="pr-md-list"><li>Key: <strong>DGLP-32771<\/strong><\/li>/);
  assert.match(html, /<a class="pr-md-link" data-open-url="https:\/\/example\.com\/browse\/DGLP-32771"/);
  assert.match(html, /<code>initiativeId<\/code>/);
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.match(html, /<pre class="pr-md-pre"><code>const x = 1 &lt; 2;<\/code><\/pre>/);
  assert.match(html, /<img class="pr-md-img" src="https:\/\/example\.com\/a\.png" alt="shot" loading="lazy" \/>/);
});

const syntaxFns = [
  'escapeHtml',
  'SYNTAX_EXT_MAP', 'SYNTAX_FILENAME_MAP', 'SYNTAX_LANG_KEYWORDS',
  'SYNTAX_HASH_COMMENT_LANGS', 'SYNTAX_DASH_COMMENT_LANGS',
  'detectLanguage', 'extractDiffHeaderPath', 'pushToken',
  'tokenizeMarkupLine', 'tokenizeJsonLine', 'tokenizeCssLine',
  'tokenizeKeyValueLine', 'tokenizeMarkdownLine', 'tokenizeCodeLine', 'highlightCodeLine',
];

test('detectLanguage and extractDiffHeaderPath identify languages across extensions and filenames', () => {
  const c = load(syntaxFns);
  assert.equal(c.detectLanguage('src/main.rs'), 'rust');
  assert.equal(c.detectLanguage('frontend/js/diff.js'), 'javascript');
  assert.equal(c.detectLanguage('app/page.tsx'), 'typescript');
  assert.equal(c.detectLanguage('scripts/deploy.py'), 'python');
  assert.equal(c.detectLanguage('Dockerfile'), 'dockerfile');
  assert.equal(c.detectLanguage('unknown.xyz'), 'generic');
  assert.equal(c.extractDiffHeaderPath('diff --git a/src/lib.rs b/src/lib.rs'), 'src/lib.rs');
  assert.equal(c.extractDiffHeaderPath('+++ b/frontend/styles.css'), 'frontend/styles.css');
  assert.equal(c.extractDiffHeaderPath('+++ /dev/null'), null);
});

test('highlightCodeLine highlights tokens across languages and escapes HTML safely', () => {
  const c = load(syntaxFns);

  const rs = c.highlightCodeLine('pub fn main() { println!("hi"); // note', 'rust');
  assert.match(rs, /<span class="syn-keyword">pub<\/span>/);
  assert.match(rs, /<span class="syn-function">main<\/span>/);
  assert.match(rs, /<span class="syn-macro">println!<\/span>/);
  assert.match(rs, /<span class="syn-string">&quot;hi&quot;<\/span>/);
  assert.match(rs, /<span class="syn-comment">\/\/ note<\/span>/);

  const py = c.highlightCodeLine('def greet(name): # comment', 'python');
  assert.match(py, /<span class="syn-keyword">def<\/span>/);
  assert.match(py, /<span class="syn-function">greet<\/span>/);
  assert.match(py, /<span class="syn-comment"># comment<\/span>/);

  const html = c.highlightCodeLine('<div class="box">x < y</div>', 'html');
  assert.match(html, /<span class="syn-tag">div<\/span>/);
  assert.match(html, /<span class="syn-attr">class<\/span>/);
  assert.match(html, /<span class="syn-string">&quot;box&quot;<\/span>/);
  assert.match(html, /x &lt; y/);

  const json = c.highlightCodeLine('  "count": 42, // ok', 'json');
  assert.match(json, /<span class="syn-property">&quot;count&quot;<\/span>/);
  assert.match(json, /<span class="syn-number">42<\/span>/);

  const generic = c.highlightCodeLine('if (x == 10) return "ok";', 'generic');
  assert.match(generic, /<span class="syn-keyword">if<\/span>/);
  assert.match(generic, /<span class="syn-number">10<\/span>/);
  assert.match(generic, /<span class="syn-string">&quot;ok&quot;<\/span>/);
});
