#!/usr/bin/env node
/**
 * Builds the static Architecture & Code Documentation site into `coverage/docs/index.html`
 * for GitHub Pages deployment alongside the Frontend/Backend coverage reports and E2E demos.
 *
 * Usage:
 *   node scripts/build-docs-site.mjs
 */
import fs from 'node:fs';
import path from 'node:path';

const rootDir = process.cwd();
const outDir = path.resolve(rootDir, 'coverage', 'docs');
fs.mkdirSync(outDir, { recursive: true });

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function extractJsDocSummary(content) {
  const m = content.match(/^\s*\/\*\*([\s\S]*?)\*\//);
  if (!m) return '';
  return m[1]
    .split('\n')
    .map((l) => l.replace(/^\s*\*\s?/, '').trim())
    .filter((l) => l && !l.startsWith('@module') && !l.startsWith('@example'))
    .slice(0, 3)
    .join(' ');
}

function extractJsExports(content) {
  const names = new Set();
  for (const m of content.matchAll(/export\s+(?:async\s+)?(?:function|const|let|class)\s+([A-Za-z0-9_$]+)/g)) {
    names.add(m[1]);
  }
  for (const m of content.matchAll(/export\s*\{([^}]+)\}/g)) {
    for (const part of m[1].split(',')) {
      const clean = part.trim().split(/\s+as\s+/)[0].trim();
      if (clean) names.add(clean);
    }
  }
  return [...names].slice(0, 12);
}

function extractRustDocSummary(content) {
  const lines = [];
  for (const line of content.split('\n')) {
    if (line.startsWith('//!')) {
      const text = line.replace(/^\/\/!\s?/, '').trim();
      if (text.startsWith('#')) break;
      if (text) lines.push(text);
    } else if (lines.length > 0) {
      break;
    }
  }
  return lines.slice(0, 3).join(' ');
}

function extractRustPubItems(content) {
  const names = new Set();
  for (const m of content.matchAll(/pub(?:\(crate\))?\s+(?:async\s+)?(?:fn|struct|enum)\s+([A-Za-z0-9_]+)/g)) {
    names.add(m[1]);
  }
  return [...names].slice(0, 12);
}

function scanFrontendModules() {
  const dir = path.join(rootDir, 'frontend', 'js');
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('.js'))
    .sort()
    .map((file) => {
      const full = path.join(dir, file);
      const content = fs.readFileSync(full, 'utf8');
      const lines = content.split('\n').length;
      return {
        name: `frontend/js/${file}`,
        shortName: file,
        lines,
        summary: extractJsDocSummary(content) || 'Frontend ES module.',
        exports: extractJsExports(content),
      };
    });
}

function scanRustModules() {
  const base = path.join(rootDir, 'src-tauri', 'src');
  const results = [];
  function walk(dir, rel) {
    if (!fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      const relPath = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        walk(full, relPath);
      } else if (entry.name.endsWith('.rs') && entry.name !== 'tests.rs') {
        const content = fs.readFileSync(full, 'utf8');
        results.push({
          name: `src-tauri/src/${relPath}`,
          shortName: relPath,
          lines: content.split('\n').length,
          summary: extractRustDocSummary(content) || 'Rust backend module.',
          exports: extractRustPubItems(content),
        });
      }
    }
  }
  walk(base, '');
  return results.sort((a, b) => a.shortName.localeCompare(b.shortName));
}

const feModules = scanFrontendModules();
const beModules = scanRustModules();
const archMd = fs.existsSync(path.join(rootDir, 'docs', 'ARCHITECTURE.md'))
  ? fs.readFileSync(path.join(rootDir, 'docs', 'ARCHITECTURE.md'), 'utf8')
  : '# Architecture';

const sha = process.env.GITHUB_SHA ? process.env.GITHUB_SHA.slice(0, 7) : 'local';
const ref = process.env.GITHUB_REF_NAME || 'working-tree';
const generatedAt = new Date().toISOString();

function renderModuleCards(modules) {
  return modules
    .map(
      (m) => `
      <div class="mod-card" data-search="${escapeHtml((m.shortName + ' ' + m.summary + ' ' + m.exports.join(' ')).toLowerCase())}">
        <div class="mod-head">
          <code>${escapeHtml(m.shortName)}</code>
          <span class="badge">${m.lines} lines</span>
        </div>
        <p class="mod-desc">${escapeHtml(m.summary)}</p>
        ${
          m.exports.length
            ? `<div class="chips">${m.exports.map((e) => `<span class="chip">${escapeHtml(e)}</span>`).join('')}</div>`
            : ''
        }
      </div>`
    )
    .join('\n');
}

const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Git Studio — Architecture & Code Documentation</title>
  <script type="module">
    import mermaid from 'https://cdn.jsdelivr.net/npm/mermaid@11/dist/mermaid.esm.min.mjs';
    mermaid.initialize({ startOnLoad: true, theme: window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'default' });
  </script>
  <style>
    :root {
      color-scheme: light dark;
      --bg: #ffffff;
      --fg: #1f2328;
      --muted: #656d76;
      --border: #d0d7de;
      --card: #f6f8fa;
      --accent: #0969da;
    }
    @media (prefers-color-scheme: dark) {
      :root {
        --bg: #0d1117;
        --fg: #e6edf3;
        --muted: #8b949e;
        --border: #30363d;
        --card: #161b22;
        --accent: #58a6ff;
      }
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      background: var(--bg);
      color: var(--fg);
      line-height: 1.6;
    }
    header {
      border-bottom: 1px solid var(--border);
      padding: 20px 24px;
      background: var(--card);
    }
    .wrap { max-width: 1100px; margin: 0 auto; padding: 0 24px; }
    nav { display: flex; flex-wrap: wrap; gap: 12px; margin-top: 12px; }
    nav a {
      color: var(--accent);
      text-decoration: none;
      font-weight: 500;
      padding: 4px 10px;
      border: 1px solid var(--border);
      border-radius: 8px;
      font-size: 0.9rem;
    }
    nav a:hover { border-color: var(--accent); }
    main { padding: 32px 0 64px; }
    h1 { margin: 0; font-size: 1.8rem; }
    h2 { margin-top: 40px; border-bottom: 1px solid var(--border); padding-bottom: 6px; }
    .meta { color: var(--muted); font-size: 0.88rem; margin-top: 4px; }
    .diagram-box {
      background: var(--card);
      border: 1px solid var(--border);
      border-radius: 12px;
      padding: 20px;
      overflow-x: auto;
      margin: 16px 0;
    }
    .search-bar {
      width: 100%;
      max-width: 420px;
      padding: 10px 14px;
      border-radius: 8px;
      border: 1px solid var(--border);
      background: var(--bg);
      color: var(--fg);
      font-size: 0.95rem;
      margin: 12px 0 20px;
    }
    .mod-grid {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(300px, 1fr));
      gap: 14px;
    }
    .mod-card {
      background: var(--card);
      border: 1px solid var(--border);
      border-radius: 10px;
      padding: 14px 16px;
    }
    .mod-head { display: flex; justify-content: space-between; align-items: center; gap: 8px; }
    .mod-head code { font-weight: 600; color: var(--accent); font-size: 0.92rem; }
    .badge { font-size: 0.75rem; color: var(--muted); border: 1px solid var(--border); border-radius: 999px; padding: 1px 8px; }
    .mod-desc { font-size: 0.86rem; color: var(--muted); margin: 8px 0; }
    .chips { display: flex; flex-wrap: wrap; gap: 5px; margin-top: 8px; }
    .chip { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 0.74rem; padding: 2px 6px; border-radius: 6px; background: var(--bg); border: 1px solid var(--border); }
    pre.raw-doc {
      background: var(--card);
      border: 1px solid var(--border);
      border-radius: 10px;
      padding: 16px;
      overflow-x: auto;
      font-size: 0.85rem;
      white-space: pre-wrap;
    }
  </style>
</head>
<body>
  <header>
    <div class="wrap">
      <h1>Git Studio — Architecture &amp; Code Documentation</h1>
      <div class="meta">Ref: <code>${escapeHtml(ref)}</code> · Commit: <code>${escapeHtml(sha)}</code> · Generated: ${escapeHtml(generatedAt)}</div>
      <nav>
        <a href="../index.html">← Portal Home</a>
        <a href="#architecture">System Architecture</a>
        <a href="#ipc-flow">IPC Data Flow</a>
        <a href="#frontend">Frontend Modules (${feModules.length})</a>
        <a href="#backend">Backend Modules (${beModules.length})</a>
        <a href="../frontend/index.html">Frontend Coverage</a>
        <a href="../backend/html/index.html">Backend Coverage</a>
        <a href="../demo/index.html">E2E Demo</a>
      </nav>
    </div>
  </header>

  <main class="wrap">
    <section id="architecture">
      <h2>1. System Architecture</h2>
      <p>Git Studio is a macOS desktop Git client built with <strong>Tauri v2</strong>, a <strong>Rust</strong> backend (<code>src-tauri/src/</code>), and a <strong>zero-bundler Vanilla ES Modules</strong> frontend (<code>frontend/js/</code>).</p>
      <div class="diagram-box">
        <pre class="mermaid">
flowchart TD
  subgraph FE["Frontend (frontend/js/ — Vanilla ES Modules)"]
    Main["main.js / events.js / menu-actions.js"]
    State["state.js / dom.js / refresh-bus.js"]
    UI["changes.js / diff.js / branches-commits.js / pull-requests.js"]
    Utils["utils.js (invoke, dialogs, toasts)"]
  end

  subgraph IPC["Tauri v2 IPC Bridge"]
    Cmd["#[tauri::command] invoke() &amp; emit()"]
  end

  subgraph BE["Rust Backend (src-tauri/src/)"]
    Lib["lib.rs (Commands &amp; Windows)"]
    Git["git/* (exec, status, branches, commits, history, remote, stash, config, search)"]
    GH["github.rs &amp; pulls.rs (GitHub REST API)"]
    Sys["store.rs / watcher.rs / external.rs / menu.rs / updater.rs"]
  end

  Main --> UI
  UI --> State
  UI --> Utils
  Utils --> Cmd
  Cmd --> Lib
  Lib --> Git
  Lib --> GH
  Lib --> Sys
        </pre>
      </div>
    </section>

    <section id="ipc-flow">
      <h2>2. Tauri IPC &amp; Refresh Flow</h2>
      <div class="diagram-box">
        <pre class="mermaid">
sequenceDiagram
  participant User
  participant UI as Frontend ES Module
  participant Bus as refresh-bus.js
  participant Tauri as Rust lib.rs
  participant Git as git/* CLI

  User->>UI: Stage file / Commit / Push
  UI->>Tauri: invoke("git_commit", { repoRoot, message })
  Tauri->>Git: run_git(repoRoot, ["commit", "-m", ...])
  Git-->>Tauri: Result&lt;T, GitErrorPayload&gt;
  Tauri-->>UI: JSON response or structured error
  UI->>Bus: refreshAllGit()
  Bus->>Tauri: invoke("get_git_status" / "get_git_branches" / ...)
  Tauri-->>UI: Updated workspace state
        </pre>
      </div>
    </section>

    <section id="explorer">
      <h2>3. Code Module Explorer</h2>
      <input id="modSearch" class="search-bar" type="search" placeholder="Filter modules, exports, or descriptions..." />

      <h3 id="frontend">Frontend ES Modules (${feModules.length})</h3>
      <div class="mod-grid">
        ${renderModuleCards(feModules)}
      </div>

      <h3 id="backend" style="margin-top: 32px;">Rust Backend Modules (${beModules.length})</h3>
      <div class="mod-grid">
        ${renderModuleCards(beModules)}
      </div>
    </section>

    <section id="full-guide">
      <h2>4. Full Architecture Guide (<code>docs/ARCHITECTURE.md</code>)</h2>
      <pre class="raw-doc">${escapeHtml(archMd)}</pre>
    </section>
  </main>

  <script>
    const input = document.getElementById('modSearch');
    const cards = Array.from(document.querySelectorAll('.mod-card'));
    input.addEventListener('input', () => {
      const q = input.value.trim().toLowerCase();
      for (const card of cards) {
        card.style.display = !q || card.dataset.search.includes(q) ? '' : 'none';
      }
    });
  </script>
</body>
</html>
`;

fs.writeFileSync(path.join(outDir, 'index.html'), html, 'utf8');
console.log(`Wrote ${path.join(outDir, 'index.html')} (${feModules.length} FE modules, ${beModules.length} BE modules)`);
