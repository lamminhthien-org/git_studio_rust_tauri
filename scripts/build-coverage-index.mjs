#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';

const coverageDir = path.resolve('coverage');
fs.mkdirSync(coverageDir, { recursive: true });

const sha = process.env.GITHUB_SHA ? process.env.GITHUB_SHA.slice(0, 7) : 'local';
const ref = process.env.GITHUB_REF_NAME || 'working-tree';
const generatedAt = new Date().toISOString();

const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Git Studio — Test Coverage</title>
  <style>
    :root { color-scheme: light dark; }
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; max-width: 760px; margin: 48px auto; padding: 0 20px; line-height: 1.5; }
    h1 { margin-bottom: 4px; }
    .meta { color: #6b7280; font-size: 0.9rem; margin-bottom: 28px; }
    .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(280px, 1fr)); gap: 16px; }
    .card { display: block; padding: 20px; border: 1px solid #37415144; border-radius: 12px; text-decoration: none; color: inherit; transition: border-color .15s, transform .15s; }
    .card:hover { border-color: #3b82f6; transform: translateY(-2px); }
    .card h2 { margin: 0 0 6px; font-size: 1.15rem; }
    .card p { margin: 0; color: #6b7280; font-size: 0.92rem; }
  </style>
</head>
<body>
  <h1>Git Studio — Test Coverage Reports</h1>
  <div class="meta">Ref: <code>${ref}</code> · Commit: <code>${sha}</code> · Generated: ${generatedAt} · <a href="./index.html">Home</a> · <a href="./download/index.html">Downloads</a></div>
  <div class="grid">
    <a class="card" href="./docs/index.html">
      <h2>Architecture &amp; Code Docs</h2>
      <p>Interactive system architecture diagrams, IPC flow, and searchable module explorer.</p>
    </a>
    <a class="card" href="./frontend/index.html">
      <h2>Frontend Coverage (Vitest / V8)</h2>
      <p>HTML coverage report for all ES modules in <code>frontend/js/</code>.</p>
    </a>
    <a class="card" href="./backend/html/index.html">
      <h2>Backend Coverage (Rust / llvm-cov)</h2>
      <p>HTML coverage report for Rust modules in <code>src-tauri/src/</code>.</p>
    </a>
    <a class="card" href="./demo/index.html">
      <h2>E2E Demo Videos (Playwright)</h2>
      <p>Automated end-to-end test walkthrough video (MP4 &amp; GIF) and individual scenario clips.</p>
    </a>
  </div>
</body>
</html>
`;

fs.writeFileSync(path.join(coverageDir, 'coverage.html'), html, 'utf8');
console.log(`Wrote ${path.join(coverageDir, 'coverage.html')}`);
