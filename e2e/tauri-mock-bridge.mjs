import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

function runGit(cwd, args, opts = {}) {
  try {
    return execFileSync('git', args, {
      cwd,
      encoding: 'utf8',
      stdio: ['pipe', 'pipe', 'pipe'],
      ...opts,
    });
  } catch (err) {
    const stderr = (err.stderr || err.message || '').toString().trim();
    throw new Error(stderr || `git ${args.join(' ')} failed`);
  }
}

export function createFixtureRepo(repoName = 'demo-repo') {
  const baseDir = fs.mkdtempSync(path.join(os.tmpdir(), 'git-studio-e2e-'));
  const repoDir = path.join(baseDir, repoName);
  fs.mkdirSync(repoDir, { recursive: true });

  runGit(repoDir, ['init', '-b', 'main']);
  runGit(repoDir, ['config', 'user.name', 'E2E Tester']);
  runGit(repoDir, ['config', 'user.email', 'e2e@example.com']);
  runGit(repoDir, ['remote', 'add', 'origin', `https://github.com/demo-org/${repoName}.git`]);

  // Commit 1
  fs.writeFileSync(
    path.join(repoDir, 'README.md'),
    '# Demo Repo\n\nInitial readme for Git Studio E2E testing.\n',
    'utf8'
  );
  fs.writeFileSync(
    path.join(repoDir, 'app.js'),
    'export function greet(name) {\n  return `Hello, ${name}!`;\n}\n',
    'utf8'
  );
  runGit(repoDir, ['add', '.']);
  runGit(repoDir, ['commit', '-m', 'Initial commit']);

  // Commit 2
  fs.writeFileSync(
    path.join(repoDir, 'utils.js'),
    'export function add(a, b) {\n  return a + b;\n}\n',
    'utf8'
  );
  runGit(repoDir, ['add', '.']);
  runGit(repoDir, ['commit', '-m', 'Add utility helpers']);

  // Create a feature branch with an extra commit
  runGit(repoDir, ['checkout', '-b', 'feature/demo']);
  fs.writeFileSync(
    path.join(repoDir, 'feature.js'),
    'export const FEATURE_ENABLED = true;\n',
    'utf8'
  );
  runGit(repoDir, ['add', '.']);
  runGit(repoDir, ['commit', '-m', 'Add feature module']);

  // Switch back to main
  runGit(repoDir, ['checkout', 'main']);

  // Create a stash on main
  fs.writeFileSync(
    path.join(repoDir, 'README.md'),
    '# Demo Repo\n\nStashed documentation update.\n',
    'utf8'
  );
  runGit(repoDir, ['stash', 'push', '-m', 'WIP readme stash']);

  // Create working tree changes (modified + untracked)
  fs.writeFileSync(
    path.join(repoDir, 'app.js'),
    'export function greet(name) {\n  return `Hello from Git Studio, ${name}!`;\n}\n\nexport function farewell(name) {\n  return `Bye, ${name}!`;\n}\n',
    'utf8'
  );
  fs.writeFileSync(
    path.join(repoDir, 'notes.txt'),
    'Untracked notes file for E2E test.\n',
    'utf8'
  );

  return {
    baseDir,
    repoDir,
    cleanup() {
      fs.rmSync(baseDir, { recursive: true, force: true });
    },
  };
}

function parsePorcelainStatus(repoPath) {
  const raw = runGit(repoPath, ['status', '--porcelain=v1', '-uall']);
  const files = [];
  for (const line of raw.split('\n')) {
    if (!line || line.length < 4) continue;
    const x = line[0];
    const y = line[1];
    let filePath = line.slice(3).trim();
    let oldPath = null;
    if (filePath.includes(' -> ')) {
      const parts = filePath.split(' -> ');
      oldPath = parts[0];
      filePath = parts[1];
    }
    const untracked = x === '?' && y === '?';
    const staged = !untracked && x !== ' ';
    const unstaged = untracked || y !== ' ';
    let status = 'modified';
    if (untracked) status = 'untracked';
    else if (x === 'A' || y === 'A') status = 'added';
    else if (x === 'D' || y === 'D') status = 'deleted';
    else if (x === 'R' || y === 'R') status = 'renamed';
    else if (x === 'U' || y === 'U') status = 'conflicted';

    files.push({
      path: filePath,
      oldPath,
      status,
      indexStatus: x,
      worktreeStatus: y,
      staged,
      unstaged,
      untracked,
    });
  }
  return files;
}

function getCurrentBranch(repoPath) {
  try {
    return runGit(repoPath, ['symbolic-ref', '--short', 'HEAD']).trim();
  } catch {
    return '';
  }
}

export async function attachTauriMockBridge(page, { repoDir, startWithRepo = true, extraRepos = [] } = {}) {
  const repoId = 'repo-e2e-1';
  const initialRepos = startWithRepo
    ? [
        {
          id: repoId,
          name: path.basename(repoDir),
          path: repoDir,
          accountId: null,
        },
        ...extraRepos.map((extraPath, idx) => ({
          id: `repo-e2e-${idx + 2}`,
          name: path.basename(extraPath),
          path: extraPath,
          accountId: null,
        })),
      ]
    : [];
  const state = {
    repositories: initialRepos,
    accounts: [],
    activeRepoId: startWithRepo ? repoId : null,
    defaultAccountId: null,
    theme: 'dark',
    zoom: 1.0,
  };

  const globalConfig = {
    userName: 'E2E Tester',
    userEmail: 'e2e@example.com',
  };

  let mockPrs = [
    {
      number: 42,
      title: 'Add interactive diff viewer enhancements',
      state: 'open',
      draft: false,
      author: 'octocat',
      headRef: 'feature/demo',
      baseRef: 'main',
      updatedAt: '2026-12-19T10:00:00Z',
      createdAt: '2026-12-18T09:00:00Z',
      commentsCount: 2,
      reviewDecision: 'APPROVED',
      url: 'https://github.com/demo-org/demo-repo/pull/42',
    },
  ];

  const invokedCommands = [];

  async function handleInvoke(cmd, args = {}) {
    invokedCommands.push({ cmd, args });
    const repoPath = args?.repoPath || repoDir;

    switch (cmd) {
      case 'get_app_state':
        return { ...state };

      case 'set_theme':
        state.theme = args?.theme || 'dark';
        return { ...state };

      case 'set_zoom':
        state.zoom = args?.zoom ?? 1.0;
        return { ...state };

      case 'add_local_repository': {
        const targetPath = args?.path || repoDir;
        const existing = state.repositories.find((r) => r.path === targetPath);
        if (existing) {
          state.activeRepoId = existing.id;
          return { ...state };
        }
        const newRepo = {
          id: `repo-${state.repositories.length + 1}`,
          name: path.basename(targetPath),
          path: targetPath,
          accountId: null,
        };
        state.repositories.push(newRepo);
        state.activeRepoId = newRepo.id;
        return { ...state };
      }

      case 'remove_repository': {
        state.repositories = state.repositories.filter((r) => r.id !== args?.repoId);
        if (state.activeRepoId === args?.repoId) {
          state.activeRepoId = state.repositories[0]?.id || null;
        }
        return { ...state };
      }

      case 'set_active_repository':
        state.activeRepoId = args?.repoId || null;
        return { ...state };

      case 'open_explore_window':
        throw new Error('Inline explore modal in E2E');

      case 'github_search_repositories': {
        const params = args?.params || {};
        const q = (params.query || '').toLowerCase();
        const lang = (params.language || '').toLowerCase();
        const catalog = [
          {
            full_name: 'tauri-apps/tauri',
            owner: 'tauri-apps',
            name: 'tauri',
            description: 'Build smaller, faster, and more secure desktop and mobile applications with a web frontend.',
            language: 'Rust',
            stargazers_count: 92400,
            forks_count: 2850,
            topics: ['rust', 'tauri', 'desktop', 'webview'],
            html_url: 'https://github.com/tauri-apps/tauri',
            clone_url: 'https://github.com/tauri-apps/tauri.git',
            latest_release: {
              tag_name: 'tauri-v2.2.0',
              name: 'Tauri v2.2.0',
              assets: [
                { name: 'tauri-cli-aarch64-apple-darwin.tar.gz', size: 14_200_000, browser_download_url: 'https://github.com/tauri-apps/tauri/releases/download/tauri-v2.2.0/tauri-cli-aarch64-apple-darwin.tar.gz' },
                { name: 'tauri-cli-x86_64-pc-windows-msvc.zip', size: 15_800_000, browser_download_url: 'https://github.com/tauri-apps/tauri/releases/download/tauri-v2.2.0/tauri-cli-x86_64-pc-windows-msvc.zip' },
              ],
            },
          },
          {
            full_name: 'rust-lang/rust',
            owner: 'rust-lang',
            name: 'rust',
            description: 'Empowering everyone to build reliable and efficient software.',
            language: 'Rust',
            stargazers_count: 103000,
            forks_count: 13200,
            topics: ['rust', 'compiler', 'systems'],
            html_url: 'https://github.com/rust-lang/rust',
            clone_url: 'https://github.com/rust-lang/rust.git',
            latest_release: {
              tag_name: '1.85.0',
              name: 'Rust 1.85.0',
              assets: [
                { name: 'rustc-1.85.0-src.tar.gz', size: 210_000_000, browser_download_url: 'https://github.com/rust-lang/rust/releases/download/1.85.0/rustc-1.85.0-src.tar.gz' },
              ],
            },
          },
          {
            full_name: 'microsoft/playwright',
            owner: 'microsoft',
            name: 'playwright',
            description: 'Playwright is a framework for Web Testing and Automation.',
            language: 'TypeScript',
            stargazers_count: 72100,
            forks_count: 4100,
            topics: ['testing', 'e2e', 'automation', 'browser'],
            html_url: 'https://github.com/microsoft/playwright',
            clone_url: 'https://github.com/microsoft/playwright.git',
            latest_release: {
              tag_name: 'v1.51.0',
              name: 'Playwright v1.51.0',
              assets: [
                { name: 'playwright-1.51.0.tgz', size: 4_800_000, browser_download_url: 'https://github.com/microsoft/playwright/releases/download/v1.51.0/playwright-1.51.0.tgz' },
              ],
            },
          },
        ];
        const filtered = catalog.filter((r) => {
          const matchesQ = !q || r.full_name.toLowerCase().includes(q) || r.description.toLowerCase().includes(q) || r.topics.some((t) => t.includes(q));
          const matchesLang = !lang || (r.language || '').toLowerCase() === lang;
          return matchesQ && matchesLang;
        });
        return { items: filtered, total_count: filtered.length };
      }

      case 'github_get_repo_releases': {
        const owner = args?.owner || 'tauri-apps';
        const repo = args?.repo || 'tauri';
        return [
          {
            tag_name: 'v2.2.0',
            name: `${owner}/${repo} v2.2.0`,
            assets: [
              { name: `${repo}-v2.2.0-macos-arm64.dmg`, size: 18_500_000, browser_download_url: `https://github.com/${owner}/${repo}/releases/download/v2.2.0/${repo}-v2.2.0-macos-arm64.dmg` },
              { name: `${repo}-v2.2.0-linux-x86_64.AppImage`, size: 22_100_000, browser_download_url: `https://github.com/${owner}/${repo}/releases/download/v2.2.0/${repo}-v2.2.0-linux-x86_64.AppImage` },
            ],
          },
        ];
      }

      case 'watch_repo':
      case 'unwatch_repo':
      case 'notify_user':
      case 'open_external':
      case 'reveal_in_finder':
      case 'open_with_default_program':
      case 'open_in_gitk':
      case 'show_logs_in_finder':
      case 'open_repo_window':
      case 'open_pr_window':
        return null;

      case 'check_for_update':
        return { available: false, version: '1.1.11', currentVersion: '1.1.11' };

      case 'get_default_clone_dir':
        return path.dirname(repoDir);

      case 'get_global_git_config':
        return { ...globalConfig };

      case 'set_global_git_config':
        if (args?.userName !== undefined) globalConfig.userName = args.userName;
        if (args?.userEmail !== undefined) globalConfig.userEmail = args.userEmail;
        return { ...globalConfig };

      case 'git_status_and_creds': {
        const files = parsePorcelainStatus(repoPath);
        const staged = files
          .filter((f) => f.staged)
          .map((f) => ({ path: f.path, oldPath: f.oldPath, status: f.indexStatus || 'M', staged: true, untracked: false }));
        const unstaged = files
          .filter((f) => f.unstaged || f.untracked)
          .map((f) => ({ path: f.path, oldPath: f.oldPath, status: f.untracked ? '??' : (f.worktreeStatus || 'M'), staged: false, untracked: f.untracked }));
        const untracked = files
          .filter((f) => f.untracked)
          .map((f) => f.path);
        const branch = getCurrentBranch(repoPath);
        let headSha = '';
        try {
          headSha = runGit(repoPath, ['rev-parse', '--short', 'HEAD']).trim();
        } catch {}
        let remotes = [];
        try {
          const rOut = runGit(repoPath, ['remote', '-v']);
          const seen = new Set();
          for (const line of rOut.split('\n')) {
            const m = line.match(/^(\S+)\s+(\S+)\s+\(fetch\)$/);
            if (m && !seen.has(m[1])) {
              seen.add(m[1]);
              remotes.push({ name: m[1], url: m[2] });
            }
          }
        } catch {}
        return {
          repoRoot: repoPath,
          status: {
            branch,
            headSha,
            ahead: 0,
            behind: 0,
            hasUpstream: false,
            staged,
            unstaged,
            untracked,
            conflicts: [],
            files,
            inProgress: null,
          },
          credentials: {
            userName: globalConfig.userName,
            userEmail: globalConfig.userEmail,
            remotes,
            account: null,
            boundAccount: null,
          },
        };
      }

      case 'git_branches': {
        const current = getCurrentBranch(repoPath);
        const out = runGit(repoPath, ['branch', '--format=%(refname:short)']);
        const local = out
          .split('\n')
          .map((s) => s.trim())
          .filter(Boolean)
          .map((name) => ({ name, current: name === current }));
        return {
          current,
          local,
          remote: [],
        };
      }

      case 'git_create_branch': {
        const branchName = args?.branchName || args?.name;
        const base = args?.startPoint || args?.base || args?.from || undefined;
        const gitArgs = ['checkout', '-b', branchName];
        if (base) gitArgs.push(base);
        runGit(repoPath, gitArgs);
        return { ok: true, branch: branchName };
      }

      case 'git_switch_branch': {
        const branchName = args?.branchName || args?.branch || args?.name;
        runGit(repoPath, ['checkout', branchName]);
        return { ok: true, branch: branchName };
      }

      case 'git_rename_branch': {
        const oldName = args?.oldName || getCurrentBranch(repoPath);
        const newName = args?.newName;
        runGit(repoPath, ['branch', '-m', oldName, newName]);
        return { ok: true, branch: newName };
      }

      case 'git_delete_branch': {
        const branchName = args?.branchName || args?.name;
        const current = getCurrentBranch(repoPath);
        if (branchName === current) {
          const branches = runGit(repoPath, ['branch', '--format=%(refname:short)'])
            .split('\n')
            .map((s) => s.trim())
            .filter((b) => b && b !== branchName);
          if (branches.length) {
            runGit(repoPath, ['checkout', branches[0]]);
          }
        }
        runGit(repoPath, ['branch', args?.force ? '-D' : '-d', branchName]);
        return { ok: true };
      }

      case 'git_diff': {
        const filePath = args?.filePath || args?.path;
        const staged = Boolean(args?.staged);
        const fullPath = path.join(repoPath, filePath);
        let diffText = '';
        try {
          diffText = runGit(repoPath, staged ? ['diff', '--cached', '--', filePath] : ['diff', '--', filePath]);
        } catch {}
        if (!diffText && fs.existsSync(fullPath)) {
          const content = fs.readFileSync(fullPath, 'utf8');
          const lines = content.split('\n');
          diffText = [
            `diff --git a/${filePath} b/${filePath}`,
            'new file mode 100644',
            '--- /dev/null',
            `+++ b/${filePath}`,
            `@@ -0,0 +1,${lines.length} @@`,
            ...lines.map((l) => `+${l}`),
          ].join('\n');
        }
        return diffText;
      }

      case 'git_stage': {
        const paths = args?.paths || (args?.filePath ? [args.filePath] : []);
        const action = args?.action || 'stage';
        if (action === 'stage') {
          runGit(repoPath, paths.length ? ['add', '--', ...paths] : ['add', '-A']);
        } else {
          runGit(repoPath, paths.length ? ['reset', 'HEAD', '--', ...paths] : ['reset', 'HEAD']);
        }
        return { ok: true };
      }

      case 'git_discard': {
        const paths = args?.paths || (args?.filePath ? [args.filePath] : []);
        for (const p of paths) {
          const tracked = (() => {
            try {
              runGit(repoPath, ['ls-files', '--error-unmatch', p]);
              return true;
            } catch {
              return false;
            }
          })();
          if (tracked) {
            runGit(repoPath, ['checkout', '--', p]);
          } else {
            fs.rmSync(path.join(repoPath, p), { force: true, recursive: true });
          }
        }
        return { ok: true };
      }

      case 'git_commit': {
        const message = args?.message || 'Commit';
        const paths = args?.paths || [];
        if (paths.length) {
          runGit(repoPath, ['add', '--', ...paths]);
        } else {
          runGit(repoPath, ['add', '-A']);
        }
        const commitArgs = ['commit', '-m', message];
        if (args?.noVerify) commitArgs.push('--no-verify');
        runGit(repoPath, commitArgs);
        return { ok: true };
      }

      case 'git_amend_commit': {
        const message = args?.message || 'Amended commit';
        runGit(repoPath, ['commit', '--amend', '-m', message]);
        return { ok: true };
      }

      case 'git_undo_commit': {
        runGit(repoPath, ['reset', '--soft', 'HEAD~1']);
        return { ok: true };
      }

      case 'git_commits': {
        const ref = args?.branch || args?.ref || 'HEAD';
        const limit = String(args?.limit || 50);
        const fmt = '%H%x1f%h%x1f%an%x1f%ae%x1f%aI%x1f%ar%x1f%s%x1f%D';
        const out = runGit(repoPath, ['log', ref, `-n`, limit, `--pretty=format:${fmt}`]);
        const commits = out
          .split('\n')
          .filter(Boolean)
          .map((line) => {
            const [sha, shortSha, author, email, date, relativeDate, subject, refs] = line.split('\x1f');
            return {
              sha,
              shortSha,
              author,
              email,
              date,
              relativeDate,
              subject,
              message: subject,
              refs: refs || '',
            };
          });
        return commits;
      }

      case 'git_commit_diff': {
        const sha = args?.sha;
        return runGit(repoPath, ['show', '--format=', sha]);
      }

      case 'git_commit_message': {
        const sha = args?.sha || 'HEAD';
        const message = runGit(repoPath, ['log', '-1', '--pretty=%B', sha]).trim();
        return { message };
      }

      case 'git_create_tag': {
        const tagName = args?.tagName || args?.name;
        const target = args?.sha || args?.target || 'HEAD';
        const tagArgs = ['tag'];
        if (args?.message) {
          tagArgs.push('-a', tagName, target, '-m', args.message);
        } else {
          tagArgs.push(tagName, target);
        }
        runGit(repoPath, tagArgs);
        return { ok: true, tag: tagName };
      }

      case 'git_cherry_pick': {
        const shas = args?.shas || (args?.sha ? [args.sha] : []);
        runGit(repoPath, ['cherry-pick', ...shas]);
        return { ok: true };
      }

      case 'git_stashes': {
        const out = runGit(repoPath, ['stash', 'list', '--pretty=format:%gd%x1f%gs%x1f%ar']);
        const stashes = out
          .split('\n')
          .filter(Boolean)
          .map((line, index) => {
            const [ref, message, relativeDate] = line.split('\x1f');
            return { index, ref, message, relativeDate };
          });
        return stashes;
      }

      case 'git_stash_action': {
        const action = args?.action;
        if (action === 'push') {
          const stashArgs = ['stash', 'push'];
          if (args?.includeUntracked) stashArgs.push('-u');
          if (args?.message) stashArgs.push('-m', args.message);
          runGit(repoPath, stashArgs);
        } else if (action === 'apply') {
          runGit(repoPath, ['stash', 'apply', args?.ref || 'stash@{0}']);
        } else if (action === 'pop') {
          runGit(repoPath, ['stash', 'pop', args?.ref || 'stash@{0}']);
        } else if (action === 'drop') {
          runGit(repoPath, ['stash', 'drop', args?.ref || 'stash@{0}']);
        }
        return { ok: true };
      }

      case 'git_stash_diff': {
        const ref = args?.stashRef || args?.ref || 'stash@{0}';
        return runGit(repoPath, ['stash', 'show', '-p', ref]);
      }

      case 'git_worktrees': {
        const out = runGit(repoPath, ['worktree', 'list', '--porcelain']);
        const worktrees = [];
        let cur = null;
        for (const line of out.split('\n')) {
          if (line.startsWith('worktree ')) {
            if (cur) worktrees.push(cur);
            cur = { path: line.slice(9).trim(), head: '', branch: '', isMain: worktrees.length === 0, bare: false };
          } else if (cur && line.startsWith('HEAD ')) {
            cur.head = line.slice(5).trim();
          } else if (cur && line.startsWith('branch ')) {
            cur.branch = line.slice(7).trim().replace(/^refs\/heads\//, '');
          }
        }
        if (cur) worktrees.push(cur);
        return worktrees;
      }

      case 'git_search_files': {
        const query = (args?.query || '').toLowerCase();
        const tracked = runGit(repoPath, ['ls-files']).split('\n').filter(Boolean);
        const matches = tracked
          .filter((f) => !query || f.toLowerCase().includes(query))
          .map((filePath) => ({
            path: filePath,
            language: path.extname(filePath).slice(1) || 'text',
          }));
        return { files: matches, totalFiles: matches.length, truncated: false, durationMs: 1 };
      }

      case 'git_search_code': {
        const query = args?.query || '';
        if (!query) return { files: [], totalMatches: 0, totalFiles: 0, truncated: false, durationMs: 0 };
        let out = '';
        try {
          const grepArgs = ['grep', '-n', '--no-color'];
          if (!args?.caseSensitive) grepArgs.push('-i');
          if (args?.useRegex || args?.regex) grepArgs.push('-E');
          else grepArgs.push('-F');
          grepArgs.push(query);
          out = runGit(repoPath, grepArgs);
        } catch {
          out = '';
        }
        const byFile = new Map();
        let totalMatches = 0;
        for (const line of out.split('\n').filter(Boolean)) {
          const firstColon = line.indexOf(':');
          const secondColon = line.indexOf(':', firstColon + 1);
          const filePath = line.slice(0, firstColon);
          const lineNumber = Number(line.slice(firstColon + 1, secondColon)) || 1;
          const text = line.slice(secondColon + 1);
          if (!byFile.has(filePath)) {
            byFile.set(filePath, {
              path: filePath,
              language: path.extname(filePath).slice(1) || 'text',
              matchCount: 0,
              matches: [],
              blocks: [{ lines: [] }],
            });
          }
          const entry = byFile.get(filePath);
          entry.matchCount += 1;
          entry.matches.push({ line: lineNumber, lineNumber, content: text, lineText: text, text });
          entry.blocks[0].lines.push({ lineNumber, text, isMatch: true });
          totalMatches += 1;
        }
        const files = Array.from(byFile.values());
        return { files, totalFiles: files.length, totalMatches, truncated: false, durationMs: 1 };
      }

      case 'git_get_repo_settings': {
        let remoteUrl = '';
        try {
          remoteUrl = runGit(repoPath, ['remote', 'get-url', 'origin']).trim();
        } catch {}
        let gitignore = '';
        const giPath = path.join(repoPath, '.gitignore');
        if (fs.existsSync(giPath)) gitignore = fs.readFileSync(giPath, 'utf8');
        return {
          remoteUrl,
          accountId: '',
          gitignore,
          userName: globalConfig.userName,
          userEmail: globalConfig.userEmail,
        };
      }

      case 'git_save_repo_settings': {
        if (args?.gitignore !== undefined) {
          fs.writeFileSync(path.join(repoPath, '.gitignore'), args.gitignore, 'utf8');
        }
        return { ok: true };
      }

      case 'git_fetch_or_pull':
      case 'git_push':
        return { ok: true, message: 'Synced (mock remote)' };

      case 'git_conflicts':
        return { conflicts: [], operation: null };

      case 'pr_list':
        return { pulls: mockPrs };

      case 'pr_detail': {
        const pr = mockPrs.find((p) => p.number === Number(args?.prNumber)) || mockPrs[0];
        return {
          ...pr,
          body: 'This PR adds interactive diff viewer enhancements for E2E verification.',
          additions: 12,
          deletions: 2,
          changedFiles: 1,
          mergeable: true,
        };
      }

      case 'pr_files':
        return {
          files: [
            {
              filename: 'app.js',
              status: 'modified',
              additions: 4,
              deletions: 1,
              patch: '@@ -1,3 +1,6 @@\n export function greet(name) {\n-  return `Hello, ${name}!`;\n+  return `Hello from Git Studio, ${name}!`;\n }\n',
            },
          ],
        };

      case 'pr_comments':
        return {
          comments: [
            {
              id: 1,
              author: 'reviewer',
              body: 'Looks great!',
              createdAt: '2026-12-19T11:00:00Z',
            },
          ],
        };

      case 'pr_checks':
        return {
          checks: [
            {
              name: 'Unit Tests & Coverage',
              status: 'completed',
              conclusion: 'success',
              url: 'https://github.com/demo-org/demo-repo/actions/runs/1',
            },
          ],
        };

      case 'pr_branch_status':
        return { pr: mockPrs[0] };

      case 'git_list_tags': {
        const raw = runGit(args.repoPath, [
          'tag',
          '-l',
          '--sort=-creatordate',
          '--format=%(refname:short)%1f%(objectname)%1f%(objecttype)%1f%(creatordate:iso-strict)%1f%(subject)%1f%(taggername)',
        ]);
        return raw
          .split('\n')
          .filter((l) => l.trim())
          .map((line) => {
            const [name, sha, objectType, date, message, tagger] = line.split('\x1f');
            return {
              name: (name || '').trim(),
              sha: (sha || '').trim(),
              shortSha: (sha || '').trim().slice(0, 7),
              date: (date || '').trim(),
              message: (message || '').trim(),
              isAnnotated: (objectType || '').trim() === 'tag',
              tagger: (tagger || '').trim(),
            };
          });
      }

      case 'git_delete_tag': {
        runGit(args.repoPath, ['tag', '-d', args.name]);
        return null;
      }

      case 'git_push_tag': {
        return args.name ? `Pushed tag ${args.name}` : 'Pushed all tags';
      }

      case 'git_checkout_tag': {
        runGit(args.repoPath, ['checkout', `tags/${args.name}`]);
        return `Checked out tag ${args.name}`;
      }

      case 'git_search_commits': {
        const gitArgs = ['log', '-n', String(args.limit || 100), '--date=iso-strict', '--format=%H%x1f%h%x1f%an%x1f%ae%x1f%aI%x1f%s'];
        if (args.branch) gitArgs.push(args.branch);
        if (args.query) gitArgs.push(`--grep=${args.query}`, '--regexp-ignore-case', '--fixed-strings');
        if (args.author) gitArgs.push(`--author=${args.author}`, '--regexp-ignore-case');
        if (args.pathFilter) gitArgs.push('--', args.pathFilter);
        const raw = runGit(args.repoPath, gitArgs);
        return raw
          .split('\n')
          .filter((l) => l.trim())
          .map((line) => {
            const [sha, shortSha, author, email, date, subject] = line.split('\x1f');
            return { sha, shortSha, author, email, date, subject, parents: [] };
          });
      }

      case 'git_blame_file': {
        const raw = runGit(args.repoPath, ['blame', '--line-porcelain', '--', args.filePath]);
        const lines = [];
        const meta = {};
        let curSha = '';
        let curLine = 0;
        for (const rawLine of raw.split('\n')) {
          if (/^[0-9a-f]{40}\s/.test(rawLine)) {
            const parts = rawLine.split(' ');
            curSha = parts[0];
            curLine = Number(parts[2] || lines.length + 1);
            if (!meta[curSha]) meta[curSha] = { author: '', date: '', summary: '' };
          } else if (rawLine.startsWith('author ')) {
            if (meta[curSha]) meta[curSha].author = rawLine.slice(7);
          } else if (rawLine.startsWith('author-time ')) {
            const ts = Number(rawLine.slice(12));
            if (meta[curSha] && Number.isFinite(ts)) {
              meta[curSha].date = new Date(ts * 1000).toISOString().slice(0, 10);
            }
          } else if (rawLine.startsWith('summary ')) {
            if (meta[curSha]) meta[curSha].summary = rawLine.slice(8);
          } else if (rawLine.startsWith('\t')) {
            const m = meta[curSha] || { author: '', date: '', summary: '' };
            lines.push({
              lineNumber: curLine,
              sha: curSha,
              shortSha: curSha.slice(0, 7),
              author: m.author,
              date: m.date,
              summary: m.summary,
              content: rawLine.slice(1),
            });
          }
        }
        return lines;
      }

      case 'git_file_history': {
        const raw = runGit(args.repoPath, [
          'log',
          '--follow',
          '-n',
          String(args.limit || 100),
          '--date=short',
          '--format=%H%x1f%h%x1f%an%x1f%ad%x1f%s',
          '--',
          args.filePath,
        ]);
        return raw
          .split('\n')
          .filter((l) => l.trim())
          .map((line) => {
            const [sha, shortSha, author, date, subject] = line.split('\x1f');
            return { sha, shortSha, author, date, subject };
          });
      }

      case 'git_list_reflog': {
        const raw = runGit(args.repoPath, [
          'reflog',
          '-n',
          String(args.limit || 200),
          '--format=%gd%x1f%H%x1f%h%x1f%gs%x1f%cI%x1f%an',
        ]);
        return raw
          .split('\n')
          .filter((l) => l.trim())
          .map((line) => {
            const [selector, sha, shortSha, gs, date, author] = line.split('\x1f');
            const idx = (gs || '').indexOf(':');
            const action = idx >= 0 ? gs.slice(0, idx).trim() : (gs || '').trim();
            const message = idx >= 0 ? gs.slice(idx + 1).trim() : '';
            return { selector, sha, shortSha, action, message, date, author };
          });
      }

      case 'git_recover_reflog_branch': {
        runGit(args.repoPath, ['checkout', '-b', args.branchName, args.targetSha]);
        return `Created and switched to ${args.branchName}`;
      }

      default:
        return null;
    }
  }

  await page.exposeFunction('__E2E_INVOKE__', handleInvoke);
  await page.exposeFunction('__E2E_DIALOG_OPEN__', async () => repoDir);

  await page.addInitScript(() => {
    window.__TAURI__ = {
      core: {
        invoke: (cmd, args) => window.__E2E_INVOKE__(cmd, args || {}),
      },
      event: {
        listen: async () => () => {},
      },
      dialog: {
        open: () => window.__E2E_DIALOG_OPEN__(),
      },
      opener: {
        openUrl: async () => {},
      },
    };
  });

  return { state, invokedCommands };
}
