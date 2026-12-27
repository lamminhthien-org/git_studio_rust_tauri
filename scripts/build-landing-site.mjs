#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';

const REPO = process.env.GITHUB_REPOSITORY || 'lamminhthien-org/git_studio_rust_tauri';
const [OWNER, REPO_NAME] = REPO.split('/');
const outDir = path.resolve('coverage');
const downloadDir = path.join(outDir, 'download');
const assetsDir = path.join(outDir, 'assets');
const screenshotsOutDir = path.join(assetsDir, 'screenshots');

fs.mkdirSync(downloadDir, { recursive: true });
fs.mkdirSync(screenshotsOutDir, { recursive: true });

// Copy app icon
const iconSrc = path.resolve('src-tauri/icons/icon.png');
if (fs.existsSync(iconSrc)) {
  fs.copyFileSync(iconSrc, path.join(assetsDir, 'icon.png'));
}

// Copy existing screenshots from docs/screenshots
const screenshotsSrcDir = path.resolve('docs/screenshots');
if (fs.existsSync(screenshotsSrcDir)) {
  for (const file of fs.readdirSync(screenshotsSrcDir)) {
    if (/\.(png|jpe?g|webp|gif)$/i.test(file)) {
      fs.copyFileSync(path.join(screenshotsSrcDir, file), path.join(screenshotsOutDir, file));
    }
  }
}

const pkg = JSON.parse(fs.readFileSync(path.resolve('package.json'), 'utf8'));

/**
 * Fetch latest published releases from GitHub API to bake a fallback manifest
 * so the download page works instantly even if GitHub API is rate-limited.
 */
async function fetchReleaseManifest() {
  const headers = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'git-studio-landing-builder',
  };
  if (process.env.GITHUB_TOKEN) {
    headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  }

  try {
    const res = await fetch(`https://api.github.com/repos/${REPO}/releases?per_page=10`, { headers });
    if (!res.ok) {
      throw new Error(`GitHub API returned ${res.status}`);
    }
    const releases = await res.json();
    const published = releases.filter((r) => !r.draft && !r.prerelease);
    const latest = published[0] || releases[0];
    if (latest) {
      return {
        repo: REPO,
        generatedAt: new Date().toISOString(),
        latest: simplifyRelease(latest),
        releases: published.slice(0, 6).map(simplifyRelease),
      };
    }
  } catch (err) {
    console.warn(`[landing] Could not fetch live GitHub releases (${err.message}); using fallback manifest.`);
  }

  // Fallback manifest using package.json version
  const v = pkg.version;
  const tag = `v${v}`;
  const base = `https://github.com/${REPO}/releases/download/${tag}`;
  const fallbackAssets = [
    `Git-Studio_${v}_macos_arm64.dmg`,
    `Git-Studio_${v}_macos_arm64.app.tar.gz`,
    `Git-Studio_${v}_macos_amd64.dmg`,
    `Git-Studio_${v}_macos_amd64.app.tar.gz`,
    `Git-Studio_${v}_windows_amd64.exe`,
    `Git-Studio_${v}_windows_amd64.msi`,
    `Git-Studio_${v}_windows_arm64.exe`,
    `Git-Studio_${v}_windows_arm64.msi`,
    `Git-Studio_${v}_linux_amd64.AppImage`,
    `Git-Studio_${v}_linux_amd64.deb`,
    `Git-Studio_${v}_linux_amd64.rpm`,
    `Git-Studio_${v}_linux_arm64.AppImage`,
    `Git-Studio_${v}_linux_arm64.deb`,
    `Git-Studio_${v}_linux_arm64.rpm`,
  ].map((name) => ({ name, size: 0, browser_download_url: `${base}/${name}` }));

  const fallback = {
    tag_name: tag,
    name: `Git Studio ${tag}`,
    published_at: new Date().toISOString(),
    html_url: `https://github.com/${REPO}/releases/tag/${tag}`,
    assets: fallbackAssets,
  };

  return {
    repo: REPO,
    generatedAt: new Date().toISOString(),
    latest: fallback,
    releases: [fallback],
  };
}

function simplifyRelease(r) {
  return {
    tag_name: r.tag_name,
    name: r.name || r.tag_name,
    published_at: r.published_at || r.created_at,
    html_url: r.html_url,
    assets: (r.assets || [])
      .filter((a) => !a.name.endsWith('.sig') && a.name !== 'latest.json')
      .map((a) => ({
        name: a.name,
        size: a.size || 0,
        browser_download_url: a.browser_download_url,
      })),
  };
}

const manifest = await fetchReleaseManifest();
fs.writeFileSync(path.join(downloadDir, 'releases.json'), JSON.stringify(manifest, null, 2), 'utf8');

const latestTag = manifest.latest?.tag_name || `v${pkg.version}`;

const sharedStyles = `
  :root {
    --bg: #0b0e14;
    --bg-elev: #111622;
    --bg-card: #151b29;
    --bg-card-hover: #1a2234;
    --border: rgba(255, 255, 255, 0.08);
    --border-strong: rgba(255, 255, 255, 0.16);
    --text: #f3f5f9;
    --text-muted: #98a2b3;
    --text-subtle: #667085;
    --accent: #3b82f6;
    --accent-hover: #2563eb;
    --accent-soft: rgba(59, 130, 246, 0.14);
    --green: #22c55e;
    --green-soft: rgba(34, 197, 94, 0.14);
    --purple: #a855f7;
    --radius: 14px;
    --radius-sm: 10px;
    --max-w: 1160px;
  }
  * { box-sizing: border-box; }
  html { scroll-behavior: smooth; }
  body {
    margin: 0;
    font-family: -apple-system, BlinkMacSystemFont, "Inter", "Segoe UI", Roboto, sans-serif;
    background: var(--bg);
    color: var(--text);
    line-height: 1.6;
    -webkit-font-smoothing: antialiased;
  }
  a { color: inherit; text-decoration: none; }
  .container { max-width: var(--max-w); margin: 0 auto; padding: 0 24px; }

  /* Navbar */
  .nav {
    position: sticky;
    top: 0;
    z-index: 50;
    backdrop-filter: blur(14px);
    -webkit-backdrop-filter: blur(14px);
    background: rgba(11, 14, 20, 0.78);
    border-bottom: 1px solid var(--border);
  }
  .nav-inner {
    display: flex;
    align-items: center;
    justify-content: space-between;
    height: 64px;
    gap: 16px;
  }
  .brand {
    display: flex;
    align-items: center;
    gap: 10px;
    font-weight: 700;
    font-size: 1.05rem;
    letter-spacing: -0.01em;
  }
  .brand img { width: 30px; height: 30px; border-radius: 7px; }
  .nav-links {
    display: flex;
    align-items: center;
    gap: 24px;
    font-size: 0.92rem;
    color: var(--text-muted);
  }
  .nav-links a:hover { color: var(--text); }
  .nav-actions { display: flex; align-items: center; gap: 10px; }

  /* Buttons */
  .btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 8px;
    padding: 10px 18px;
    border-radius: var(--radius-sm);
    font-weight: 600;
    font-size: 0.92rem;
    border: 1px solid transparent;
    cursor: pointer;
    transition: all 0.16s ease;
    white-space: nowrap;
  }
  .btn-primary {
    background: linear-gradient(180deg, #3b82f6 0%, #2563eb 100%);
    color: #fff;
    box-shadow: 0 4px 16px rgba(37, 99, 235, 0.35), inset 0 1px 0 rgba(255, 255, 255, 0.2);
  }
  .btn-primary:hover {
    transform: translateY(-1px);
    box-shadow: 0 6px 22px rgba(37, 99, 235, 0.48), inset 0 1px 0 rgba(255, 255, 255, 0.25);
  }
  .btn-secondary {
    background: var(--bg-card);
    color: var(--text);
    border-color: var(--border-strong);
  }
  .btn-secondary:hover {
    background: var(--bg-card-hover);
    border-color: rgba(255, 255, 255, 0.26);
  }
  .btn-lg { padding: 13px 24px; font-size: 1rem; border-radius: 12px; }
  .btn-sm { padding: 7px 13px; font-size: 0.84rem; border-radius: 8px; }

  .pill {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    padding: 5px 12px;
    border-radius: 999px;
    font-size: 0.82rem;
    font-weight: 500;
    background: var(--accent-soft);
    color: #93c5fd;
    border: 1px solid rgba(59, 130, 246, 0.28);
  }
  .pill-green {
    background: var(--green-soft);
    color: #86efac;
    border-color: rgba(34, 197, 94, 0.28);
  }
  .dot {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: var(--green);
    box-shadow: 0 0 8px var(--green);
  }

  /* Footer */
  footer {
    border-top: 1px solid var(--border);
    padding: 40px 0;
    margin-top: 80px;
    color: var(--text-muted);
    font-size: 0.9rem;
  }
  .footer-inner {
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    align-items: center;
    gap: 16px;
  }
  .footer-links { display: flex; flex-wrap: wrap; gap: 20px; }
  .footer-links a:hover { color: var(--text); }

  @media (max-width: 768px) {
    .nav-links { display: none; }
  }
`;

// ============================================================================
// 1. LANDING PAGE (coverage/index.html)
// ============================================================================
const landingHtml = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Git Studio — Fast, Cross-Platform Git Client</title>
  <meta name="description" content="A fast, native cross-platform Git client built with Rust & Tauri v2. Multi-account GitHub auth, Pull Request review, worktrees, cherry-picking, rebasing, and inline conflict resolution." />
  <link rel="icon" type="image/png" href="./assets/icon.png" />
  <style>
    ${sharedStyles}

    /* Hero */
    .hero {
      position: relative;
      padding: 76px 0 56px;
      text-align: center;
      overflow: hidden;
    }
    .hero::before {
      content: "";
      position: absolute;
      top: -120px;
      left: 50%;
      transform: translateX(-50%);
      width: 900px;
      height: 520px;
      background: radial-gradient(ellipse at center, rgba(59, 130, 246, 0.22) 0%, rgba(168, 85, 247, 0.08) 45%, transparent 70%);
      pointer-events: none;
      z-index: 0;
    }
    .hero > .container { position: relative; z-index: 1; }
    .hero h1 {
      font-size: clamp(2.4rem, 5.2vw, 4rem);
      font-weight: 800;
      letter-spacing: -0.035em;
      line-height: 1.08;
      margin: 20px auto 18px;
      max-width: 820px;
      background: linear-gradient(180deg, #ffffff 0%, #cbd5e1 100%);
      -webkit-background-clip: text;
      -webkit-text-fill-color: transparent;
    }
    .hero p.subtitle {
      font-size: clamp(1.05rem, 1.8vw, 1.22rem);
      color: var(--text-muted);
      max-width: 660px;
      margin: 0 auto 32px;
    }
    .hero-cta {
      display: flex;
      flex-wrap: wrap;
      justify-content: center;
      gap: 12px;
      margin-bottom: 14px;
    }
    .os-hint {
      font-size: 0.84rem;
      color: var(--text-subtle);
      margin-bottom: 44px;
    }

    /* Hero Window Frame */
    .window-frame {
      border-radius: 16px;
      border: 1px solid var(--border-strong);
      background: #0f131c;
      box-shadow: 0 30px 90px rgba(0, 0, 0, 0.65), 0 0 0 1px rgba(255, 255, 255, 0.04);
      overflow: hidden;
      max-width: 1040px;
      margin: 0 auto;
    }
    .window-bar {
      display: flex;
      align-items: center;
      gap: 8px;
      padding: 11px 16px;
      background: #141925;
      border-bottom: 1px solid var(--border);
    }
    .window-dot { width: 11px; height: 11px; border-radius: 50%; }
    .window-dot.red { background: #ff5f56; }
    .window-dot.yellow { background: #ffbd2e; }
    .window-dot.green { background: #27c93f; }
    .window-title {
      margin-left: 8px;
      font-size: 0.8rem;
      color: var(--text-subtle);
      font-weight: 500;
    }
    .window-frame img {
      display: block;
      width: 100%;
      height: auto;
    }

    /* Sections */
    section { padding: 72px 0; }
    .section-head {
      text-align: center;
      max-width: 660px;
      margin: 0 auto 44px;
    }
    .section-head h2 {
      font-size: clamp(1.75rem, 3vw, 2.35rem);
      font-weight: 750;
      letter-spacing: -0.025em;
      margin: 0 0 12px;
    }
    .section-head p { color: var(--text-muted); margin: 0; font-size: 1.02rem; }

    /* Feature Grid */
    .features-grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(300px, 1fr));
      gap: 18px;
    }
    .feature-card {
      background: var(--bg-card);
      border: 1px solid var(--border);
      border-radius: var(--radius);
      padding: 24px;
      transition: border-color 0.16s, transform 0.16s;
    }
    .feature-card:hover {
      border-color: var(--border-strong);
      transform: translateY(-2px);
    }
    .feature-icon {
      width: 40px;
      height: 40px;
      border-radius: 10px;
      display: flex;
      align-items: center;
      justify-content: center;
      background: var(--accent-soft);
      color: #60a5fa;
      margin-bottom: 16px;
    }
    .feature-card h3 { margin: 0 0 8px; font-size: 1.08rem; }
    .feature-card p { margin: 0; color: var(--text-muted); font-size: 0.93rem; }

    /* Screenshot Gallery */
    .gallery-tabs {
      display: flex;
      flex-wrap: wrap;
      justify-content: center;
      gap: 8px;
      margin-bottom: 24px;
    }
    .tab-btn {
      padding: 8px 15px;
      border-radius: 999px;
      border: 1px solid var(--border);
      background: var(--bg-card);
      color: var(--text-muted);
      font-size: 0.88rem;
      font-weight: 500;
      cursor: pointer;
      transition: all 0.15s;
    }
    .tab-btn:hover { color: var(--text); border-color: var(--border-strong); }
    .tab-btn.active {
      background: var(--accent-soft);
      color: #93c5fd;
      border-color: rgba(59, 130, 246, 0.45);
    }
    .gallery-stage {
      max-width: 1000px;
      margin: 0 auto;
    }
    .gallery-caption {
      text-align: center;
      margin-top: 14px;
      color: var(--text-muted);
      font-size: 0.94rem;
    }

    /* Homebrew Box */
    .brew-grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(320px, 1fr));
      gap: 18px;
      max-width: 900px;
      margin: 0 auto;
    }
    .code-card {
      background: var(--bg-card);
      border: 1px solid var(--border);
      border-radius: var(--radius);
      padding: 20px;
    }
    .code-card-head {
      display: flex;
      justify-content: space-between;
      align-items: center;
      margin-bottom: 12px;
      font-weight: 600;
      font-size: 0.95rem;
    }
    .code-block {
      background: #0a0d12;
      border: 1px solid var(--border);
      border-radius: 10px;
      padding: 14px;
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      font-size: 0.85rem;
      color: #e2e8f0;
      overflow-x: auto;
      margin: 0;
    }

    /* Bottom CTA */
    .cta-banner {
      background: linear-gradient(135deg, rgba(59, 130, 246, 0.14) 0%, rgba(168, 85, 247, 0.12) 100%);
      border: 1px solid rgba(59, 130, 246, 0.25);
      border-radius: 20px;
      padding: 48px 28px;
      text-align: center;
    }
    .cta-banner h2 { margin: 0 0 10px; font-size: clamp(1.6rem, 3vw, 2.1rem); }
    .cta-banner p { margin: 0 auto 24px; max-width: 560px; color: var(--text-muted); }
  </style>
</head>
<body>
  <header class="nav">
    <div class="container nav-inner">
      <a class="brand" href="./index.html">
        <img src="./assets/icon.png" alt="Git Studio" />
        <span>Git Studio</span>
      </a>
      <nav class="nav-links">
        <a href="#features">Features</a>
        <a href="#screenshots">Screenshots</a>
        <a href="#install">Homebrew</a>
        <a href="./docs/index.html">Docs</a>
        <a href="./coverage.html">Coverage</a>
      </nav>
      <div class="nav-actions">
        <a class="btn btn-secondary btn-sm" href="https://github.com/${REPO}" target="_blank" rel="noopener">GitHub</a>
        <a class="btn btn-primary btn-sm" href="./download/index.html">Download <span id="nav-version">${latestTag}</span></a>
      </div>
    </div>
  </header>

  <main>
    <section class="hero">
      <div class="container">
        <div class="pill">
          <span class="dot"></span>
          <span>Rust + Tauri v2 · Latest <strong id="hero-version">${latestTag}</strong></span>
        </div>
        <h1>Git, at native speed.</h1>
        <p class="subtitle">
          A fast, cross-platform Git client with multi-account GitHub authentication, Pull Request reviews, worktrees, cherry-picking, rebasing, and inline conflict resolution.
        </p>
        <div class="hero-cta">
          <a class="btn btn-primary btn-lg" href="./download/index.html">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>
            Download Git Studio
          </a>
          <a class="btn btn-secondary btn-lg" href="https://github.com/${REPO}" target="_blank" rel="noopener">
            View Source on GitHub
          </a>
        </div>
        <div class="os-hint" id="os-hint">Available for macOS (Apple Silicon &amp; Intel), Windows (x64 &amp; ARM64), and Linux (x64 &amp; ARM64)</div>

        <div class="window-frame">
          <div class="window-bar">
            <span class="window-dot red"></span>
            <span class="window-dot yellow"></span>
            <span class="window-dot green"></span>
            <span class="window-title">Git Studio — Changes &amp; Unified Diff</span>
          </div>
          <img src="./assets/screenshots/changes.png" alt="Git Studio Changes View" />
        </div>
      </div>
    </section>

    <section id="features">
      <div class="container">
        <div class="section-head">
          <h2>Built for everyday Git workflows</h2>
          <p>Lightweight native performance with everything you need to manage repositories, branches, PRs, and multiple GitHub accounts.</p>
        </div>
        <div class="features-grid">
          <div class="feature-card">
            <div class="feature-icon">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>
            </div>
            <h3>Native Rust &amp; Tauri v2</h3>
            <p>Instant startup and tiny ~9 MB installers — no heavy Electron runtime eating your RAM.</p>
          </div>
          <div class="feature-card">
            <div class="feature-icon">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>
            </div>
            <h3>Multi-Account GitHub Auth</h3>
            <p>Bind a different GitHub or Enterprise account per repository, import from <code>gh</code> CLI, and store tokens securely in Keychain.</p>
          </div>
          <div class="feature-card">
            <div class="feature-icon">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="18" cy="18" r="3"/><circle cx="6" cy="6" r="3"/><path d="M13 6h3a2 2 0 0 1 2 2v7"/><line x1="6" y1="9" x2="6" y2="21"/></svg>
            </div>
            <h3>Pull Request Review</h3>
            <p>Browse PRs, inspect conversations, review changed files with inline diffs, and monitor CI checks without leaving the app.</p>
          </div>
          <div class="feature-card">
            <div class="feature-icon">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="4"/><line x1="1.05" y1="12" x2="7" y2="12"/><line x1="17.01" y1="12" x2="22.96" y2="12"/></svg>
            </div>
            <h3>History, Cherry-Pick &amp; Squash</h3>
            <p>Multi-select commits to cherry-pick onto any branch, squash recent commits, and inspect per-file history with gitk.</p>
          </div>
          <div class="feature-card">
            <div class="feature-icon">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/></svg>
            </div>
            <h3>Worktrees &amp; Stashes</h3>
            <p>Create and switch parallel Git worktrees, preview stash diffs, and apply, pop, or drop stashes in one click.</p>
          </div>
          <div class="feature-card">
            <div class="feature-icon">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/></svg>
            </div>
            <h3>Inline Conflict Resolver</h3>
            <p>Resolve merge and rebase conflicts hunk-by-hunk (Current / Incoming / Both) or jump straight into VS Code.</p>
          </div>
        </div>
      </div>
    </section>

    <section id="screenshots">
      <div class="container">
        <div class="section-head">
          <h2>Explore the interface</h2>
          <p>Real screenshots captured directly from Git Studio.</p>
        </div>
        <div class="gallery-tabs" id="gallery-tabs"></div>
        <div class="gallery-stage">
          <div class="window-frame">
            <div class="window-bar">
              <span class="window-dot red"></span>
              <span class="window-dot yellow"></span>
              <span class="window-dot green"></span>
              <span class="window-title" id="gallery-title">Git Studio</span>
            </div>
            <img id="gallery-img" src="./assets/screenshots/history.png" alt="Git Studio Screenshot" />
          </div>
          <div class="gallery-caption" id="gallery-caption"></div>
        </div>
      </div>
    </section>

    <section id="install">
      <div class="container">
        <div class="section-head">
          <h2>Install with Homebrew</h2>
          <p>Prefer the terminal? Install and stay up-to-date via Homebrew on macOS and Linux.</p>
        </div>
        <div class="brew-grid">
          <div class="code-card">
            <div class="code-card-head">
              <span>macOS (Apple Silicon &amp; Intel)</span>
              <button class="btn btn-secondary btn-sm copy-btn" data-copy="brew tap lamminhthien-org/tap && brew install --cask git-studio">Copy</button>
            </div>
            <pre class="code-block">brew tap lamminhthien-org/tap
brew install --cask git-studio</pre>
          </div>
          <div class="code-card">
            <div class="code-card-head">
              <span>Linux (x86_64 &amp; ARM64)</span>
              <button class="btn btn-secondary btn-sm copy-btn" data-copy="brew tap lamminhthien-org/tap && brew install lamminhthien-org/tap/git-studio">Copy</button>
            </div>
            <pre class="code-block">brew tap lamminhthien-org/tap
brew install lamminhthien-org/tap/git-studio</pre>
          </div>
        </div>
      </div>
    </section>

    <section>
      <div class="container">
        <div class="cta-banner">
          <h2>Ready to speed up your Git workflow?</h2>
          <p>Download the latest CI-verified build for your OS and chip architecture.</p>
          <a class="btn btn-primary btn-lg" href="./download/index.html">Go to Downloads</a>
        </div>
      </div>
    </section>
  </main>

  <footer>
    <div class="container footer-inner">
      <div>Git Studio · Built with Rust &amp; Tauri v2</div>
      <div class="footer-links">
        <a href="./download/index.html">Downloads</a>
        <a href="https://github.com/${REPO}/releases" target="_blank" rel="noopener">GitHub Releases</a>
        <a href="./docs/index.html">Architecture Docs</a>
        <a href="./coverage.html">Test Coverage</a>
        <a href="./demo/index.html">E2E Demo</a>
      </div>
    </div>
  </footer>

  <script>
    const REPO = ${JSON.stringify(REPO)};
    const screenshots = [
      { id: 'history', label: 'History & Cherry-Pick', file: 'history.png', caption: 'Inspect commit history, multi-select commits to cherry-pick, or squash recent commits.' },
      { id: 'pull-requests', label: 'Pull Requests', file: 'pull-requests.png', caption: 'Browse open and closed Pull Requests directly inside Git Studio.' },
      { id: 'pr-conversation', label: 'PR Conversation', file: 'pr-conversation.png', caption: 'Read PR descriptions, comments, and review threads.' },
      { id: 'pr-files', label: 'PR Files Changed', file: 'pr-files.png', caption: 'Review unified diffs for every file in a Pull Request.' },
      { id: 'pr-checks', label: 'PR CI Checks', file: 'pr-checks.png', caption: 'Track GitHub Actions and CI check statuses in real time.' },
      { id: 'accounts', label: 'Multi-Account', file: 'accounts.png', caption: 'Manage multiple GitHub accounts and bind them per repository.' },
      { id: 'worktrees', label: 'Worktrees', file: 'worktrees.jpg', caption: 'Create, open, and manage parallel Git worktrees.' },
      { id: 'stashes', label: 'Stashes', file: 'stashes.jpg', caption: 'Preview stash diffs, apply, pop, or drop stashes.' },
      { id: 'search', label: 'Code Search', file: 'search.jpg', caption: 'Search across your repository files quickly.' },
      { id: 'welcome', label: 'Repositories', file: 'welcome.png', caption: 'Standalone repository manager with quick filtering and clone.' },
      { id: 'gitk', label: 'Per-file History', file: 'gitk.jpg', caption: 'Launch per-file history inspection with gitk.' },
    ];

    const tabsEl = document.getElementById('gallery-tabs');
    const imgEl = document.getElementById('gallery-img');
    const titleEl = document.getElementById('gallery-title');
    const captionEl = document.getElementById('gallery-caption');

    function selectShot(shot) {
      imgEl.src = './assets/screenshots/' + shot.file;
      imgEl.alt = shot.label;
      titleEl.textContent = 'Git Studio — ' + shot.label;
      captionEl.textContent = shot.caption;
      for (const btn of tabsEl.querySelectorAll('.tab-btn')) {
        btn.classList.toggle('active', btn.dataset.id === shot.id);
      }
    }

    screenshots.forEach((shot) => {
      const btn = document.createElement('button');
      btn.className = 'tab-btn';
      btn.dataset.id = shot.id;
      btn.textContent = shot.label;
      btn.addEventListener('click', () => selectShot(shot));
      tabsEl.appendChild(btn);
    });
    selectShot(screenshots[0]);

    // Copy buttons
    document.querySelectorAll('.copy-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        try {
          await navigator.clipboard.writeText(btn.dataset.copy);
          const prev = btn.textContent;
          btn.textContent = 'Copied!';
          setTimeout(() => { btn.textContent = prev; }, 1500);
        } catch {}
      });
    });

    // Live version sync from GitHub Releases API
    fetch('https://api.github.com/repos/' + REPO + '/releases/latest')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data && data.tag_name) {
          document.getElementById('nav-version').textContent = data.tag_name;
          document.getElementById('hero-version').textContent = data.tag_name;
        }
      })
      .catch(() => {});
  </script>
</body>
</html>
`;

// ============================================================================
// 2. DOWNLOAD PAGE (coverage/download/index.html)
// ============================================================================
const downloadHtml = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Download Git Studio — Latest CI Builds</title>
  <meta name="description" content="Download the latest CI-verified builds of Git Studio for macOS (Apple Silicon & Intel), Windows (x64 & ARM64), and Linux (x64 & ARM64)." />
  <link rel="icon" type="image/png" href="../assets/icon.png" />
  <style>
    ${sharedStyles}

    .page-header {
      padding: 56px 0 32px;
      text-align: center;
    }
    .page-header h1 {
      font-size: clamp(2rem, 4vw, 3rem);
      font-weight: 800;
      letter-spacing: -0.03em;
      margin: 16px 0 10px;
    }
    .page-header p {
      color: var(--text-muted);
      max-width: 620px;
      margin: 0 auto 18px;
    }
    .sync-bar {
      display: inline-flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: center;
      gap: 10px;
      font-size: 0.85rem;
      color: var(--text-muted);
      background: var(--bg-card);
      border: 1px solid var(--border);
      padding: 7px 14px;
      border-radius: 999px;
    }

    /* Recommended Banner */
    .recommended-card {
      background: linear-gradient(135deg, rgba(59, 130, 246, 0.16) 0%, rgba(34, 197, 94, 0.1) 100%);
      border: 1px solid rgba(59, 130, 246, 0.35);
      border-radius: 16px;
      padding: 24px 28px;
      margin: 0 auto 36px;
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 20px;
    }
    .recommended-info h2 { margin: 4px 0 6px; font-size: 1.25rem; }
    .recommended-info p { margin: 0; color: var(--text-muted); font-size: 0.92rem; }
    .recommended-actions { display: flex; flex-wrap: wrap; gap: 10px; }

    /* OS Tabs */
    .os-tabs {
      display: flex;
      justify-content: center;
      gap: 10px;
      margin-bottom: 28px;
      flex-wrap: wrap;
    }
    .os-tab {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      padding: 10px 20px;
      border-radius: 12px;
      background: var(--bg-card);
      border: 1px solid var(--border);
      color: var(--text-muted);
      font-weight: 600;
      font-size: 0.95rem;
      cursor: pointer;
      transition: all 0.15s;
    }
    .os-tab:hover { color: var(--text); border-color: var(--border-strong); }
    .os-tab.active {
      background: var(--accent-soft);
      color: #93c5fd;
      border-color: rgba(59, 130, 246, 0.5);
    }

    /* Arch Cards */
    .arch-grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(340px, 1fr));
      gap: 20px;
      margin-bottom: 40px;
    }
    .arch-card {
      background: var(--bg-card);
      border: 1px solid var(--border);
      border-radius: 16px;
      padding: 24px;
      display: flex;
      flex-direction: column;
      gap: 16px;
    }
    .arch-card-head {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      gap: 12px;
    }
    .arch-card h3 { margin: 0 0 4px; font-size: 1.15rem; }
    .arch-card .chip-desc { color: var(--text-muted); font-size: 0.88rem; margin: 0; }
    .chip-badge {
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 0.78rem;
      font-weight: 600;
      padding: 4px 9px;
      border-radius: 6px;
      background: rgba(255, 255, 255, 0.06);
      color: #cbd5e1;
      border: 1px solid var(--border);
    }

    .asset-list {
      display: flex;
      flex-direction: column;
      gap: 10px;
    }
    .asset-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      padding: 12px 14px;
      border-radius: 10px;
      background: #0d111a;
      border: 1px solid var(--border);
      transition: border-color 0.15s, background 0.15s;
    }
    .asset-row:hover {
      border-color: rgba(59, 130, 246, 0.45);
      background: #121826;
    }
    .asset-meta { min-width: 0; }
    .asset-title {
      font-weight: 600;
      font-size: 0.92rem;
      display: flex;
      align-items: center;
      gap: 8px;
      flex-wrap: wrap;
    }
    .asset-sub {
      font-size: 0.8rem;
      color: var(--text-subtle);
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      max-width: 340px;
    }
    .tag-rec {
      font-size: 0.72rem;
      font-weight: 600;
      padding: 2px 7px;
      border-radius: 999px;
      background: var(--green-soft);
      color: #86efac;
    }

    /* Info Box */
    .guide-box {
      background: var(--bg-card);
      border: 1px solid var(--border);
      border-radius: 16px;
      padding: 24px;
      margin-bottom: 36px;
    }
    .guide-box h3 { margin: 0 0 12px; font-size: 1.08rem; }
    .guide-list {
      margin: 0;
      padding-left: 20px;
      color: var(--text-muted);
      font-size: 0.93rem;
    }
    .guide-list li { margin-bottom: 6px; }
    .guide-list strong { color: var(--text); }

    /* Previous Releases */
    .releases-table {
      width: 100%;
      border-collapse: collapse;
      background: var(--bg-card);
      border: 1px solid var(--border);
      border-radius: 14px;
      overflow: hidden;
    }
    .releases-table th, .releases-table td {
      padding: 13px 16px;
      text-align: left;
      border-bottom: 1px solid var(--border);
      font-size: 0.9rem;
    }
    .releases-table th { color: var(--text-muted); font-weight: 600; background: #111622; }
    .releases-table tr:last-child td { border-bottom: none; }
    .empty-msg { color: var(--text-subtle); font-size: 0.9rem; padding: 8px 0; }
  </style>
</head>
<body>
  <header class="nav">
    <div class="container nav-inner">
      <a class="brand" href="../index.html">
        <img src="../assets/icon.png" alt="Git Studio" />
        <span>Git Studio</span>
      </a>
      <nav class="nav-links">
        <a href="../index.html#features">Features</a>
        <a href="../index.html#screenshots">Screenshots</a>
        <a href="../docs/index.html">Docs</a>
        <a href="../coverage.html">Coverage</a>
      </nav>
      <div class="nav-actions">
        <a class="btn btn-secondary btn-sm" href="../index.html">← Back to Home</a>
        <a class="btn btn-secondary btn-sm" href="https://github.com/${REPO}/releases" target="_blank" rel="noopener">All Releases</a>
      </div>
    </div>
  </header>

  <main class="container">
    <div class="page-header">
      <div class="pill pill-green">
        <span class="dot"></span>
        <span>Auto-updated from CI Releases</span>
      </div>
      <h1>Download Git Studio</h1>
      <p>Select your operating system and chip architecture below. Links automatically point to the latest successful CI release build.</p>
      <div class="sync-bar">
        <span id="sync-status">Loading latest release...</span>
        <a id="release-notes-link" href="https://github.com/${REPO}/releases" target="_blank" rel="noopener" style="color:#93c5fd; font-weight:600;">Release Notes ↗</a>
      </div>
    </div>

    <div id="recommended-slot"></div>

    <div class="os-tabs" id="os-tabs">
      <button class="os-tab active" data-os="macos">macOS</button>
      <button class="os-tab" data-os="windows">Windows</button>
      <button class="os-tab" data-os="linux">Linux</button>
      <button class="os-tab" data-os="all">All Platforms</button>
    </div>

    <div class="arch-grid" id="arch-grid"></div>

    <div class="guide-box">
      <h3>Choosing the right build for your machine</h3>
      <ul class="guide-list">
        <li><strong>ARM64 (Apple Silicon / Snapdragon / ARM)</strong> — For MacBook &amp; Mac with Apple Silicon (M1, M2, M3, M4+), Windows on ARM (Snapdragon / MediaTek), and Linux ARM64.</li>
        <li><strong>x64 / amd64 (Intel &amp; AMD)</strong> — For Windows PCs with Intel or AMD processors, Intel Macs, and Linux x86_64 machines.</li>
      </ul>
    </div>

    <div id="history-section" style="display:none;">
      <h3 style="margin: 0 0 14px;">Recent Published Releases</h3>
      <table class="releases-table">
        <thead>
          <tr>
            <th>Version</th>
            <th>Published</th>
            <th>Builds</th>
            <th></th>
          </tr>
        </thead>
        <tbody id="releases-tbody"></tbody>
      </table>
    </div>
  </main>

  <footer>
    <div class="container footer-inner">
      <div>Git Studio · Built with Rust &amp; Tauri v2</div>
      <div class="footer-links">
        <a href="../index.html">Home</a>
        <a href="https://github.com/${REPO}/releases" target="_blank" rel="noopener">GitHub Releases</a>
        <a href="../docs/index.html">Architecture Docs</a>
        <a href="../coverage.html">Test Coverage</a>
      </div>
    </div>
  </footer>

  <script>
    const REPO = ${JSON.stringify(REPO)};
    let currentRelease = null;
    let allReleases = [];
    let activeOs = 'macos';

    const PLATFORM_GROUPS = [
      {
        os: 'macos',
        arch: 'arm64',
        title: 'macOS — Apple Silicon',
        chip: 'arm64',
        desc: 'For Macs with Apple M1, M2, M3, M4 or newer chips.',
        match: (name) => /_macos_arm64\\./i.test(name),
        formats: [
          { ext: '.dmg', label: 'DMG Installer', recommended: true },
          { ext: '.app.tar.gz', label: 'App Archive (.tar.gz)', recommended: false },
        ],
      },
      {
        os: 'macos',
        arch: 'amd64',
        title: 'macOS — Intel',
        chip: 'x64 / amd64',
        desc: 'For Intel-based MacBook, iMac, and Mac Pro.',
        match: (name) => /_macos_amd64\\./i.test(name),
        formats: [
          { ext: '.dmg', label: 'DMG Installer', recommended: true },
          { ext: '.app.tar.gz', label: 'App Archive (.tar.gz)', recommended: false },
        ],
      },
      {
        os: 'windows',
        arch: 'amd64',
        title: 'Windows — Intel & AMD (x64)',
        chip: 'x64 / amd64',
        desc: 'Standard 64-bit Windows PCs with Intel or AMD processors.',
        match: (name) => /_windows_amd64\\./i.test(name),
        formats: [
          { ext: '.exe', label: 'NSIS Installer (.exe)', recommended: true },
          { ext: '.msi', label: 'MSI Installer (.msi)', recommended: false },
        ],
      },
      {
        os: 'windows',
        arch: 'arm64',
        title: 'Windows — ARM64',
        chip: 'arm64',
        desc: 'For Windows on ARM devices (Snapdragon, MediaTek).',
        match: (name) => /_windows_arm64\\./i.test(name),
        formats: [
          { ext: '.exe', label: 'NSIS Installer (.exe)', recommended: true },
          { ext: '.msi', label: 'MSI Installer (.msi)', recommended: false },
        ],
      },
      {
        os: 'linux',
        arch: 'amd64',
        title: 'Linux — x86_64 (x64)',
        chip: 'x64 / amd64',
        desc: 'For 64-bit Intel and AMD Linux desktops.',
        match: (name) => /_linux_amd64\\./i.test(name),
        formats: [
          { ext: '.AppImage', label: 'AppImage (Universal)', recommended: true },
          { ext: '.deb', label: 'Debian / Ubuntu (.deb)', recommended: false },
          { ext: '.rpm', label: 'Fedora / RHEL (.rpm)', recommended: false },
        ],
      },
      {
        os: 'linux',
        arch: 'arm64',
        title: 'Linux — ARM64',
        chip: 'arm64',
        desc: 'For ARM64 Linux devices and workstations.',
        match: (name) => /_linux_arm64\\./i.test(name),
        formats: [
          { ext: '.AppImage', label: 'AppImage (Universal)', recommended: true },
          { ext: '.deb', label: 'Debian / Ubuntu (.deb)', recommended: false },
          { ext: '.rpm', label: 'Fedora / RHEL (.rpm)', recommended: false },
        ],
      },
    ];

    function formatBytes(bytes) {
      if (!bytes || bytes <= 0) return '';
      const mb = bytes / (1024 * 1024);
      return mb >= 1 ? mb.toFixed(1) + ' MB' : Math.round(bytes / 1024) + ' KB';
    }

    function formatDate(iso) {
      if (!iso) return '';
      try {
        return new Date(iso).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
      } catch {
        return iso;
      }
    }

    function detectUserPlatform() {
      const ua = navigator.userAgent || '';
      const plat = (navigator.userAgentData && navigator.userAgentData.platform) || navigator.platform || '';
      const lower = (ua + ' ' + plat).toLowerCase();
      let os = 'macos';
      if (lower.includes('win')) os = 'windows';
      else if (lower.includes('linux') && !lower.includes('android')) os = 'linux';
      else if (lower.includes('mac')) os = 'macos';

      let arch = os === 'macos' ? 'arm64' : 'amd64';
      if (lower.includes('arm64') || lower.includes('aarch64')) arch = 'arm64';
      return { os, arch };
    }

    function getInstallerAssets(release) {
      return (release.assets || []).filter((a) => !a.name.endsWith('.sig') && a.name !== 'latest.json');
    }

    function renderRecommended(release, detected) {
      const slot = document.getElementById('recommended-slot');
      const group = PLATFORM_GROUPS.find((g) => g.os === detected.os && g.arch === detected.arch);
      if (!group) { slot.innerHTML = ''; return; }
      const assets = getInstallerAssets(release).filter((a) => group.match(a.name));
      const primary = group.formats
        .map((f) => ({ format: f, asset: assets.find((a) => a.name.endsWith(f.ext)) }))
        .find((x) => x.asset);

      if (!primary) { slot.innerHTML = ''; return; }

      const sizeText = formatBytes(primary.asset.size);
      slot.innerHTML = \`
        <div class="recommended-card">
          <div class="recommended-info">
            <span class="tag-rec">Recommended for your device</span>
            <h2>\${group.title} — \${release.tag_name}</h2>
            <p>\${primary.format.label}\${sizeText ? ' · ' + sizeText : ''} · \${primary.asset.name}</p>
          </div>
          <div class="recommended-actions">
            <a class="btn btn-primary btn-lg" href="\${primary.asset.browser_download_url}">
              Download \${primary.format.ext}
            </a>
          </div>
        </div>
      \`;
    }

    function renderGrid(release) {
      const grid = document.getElementById('arch-grid');
      const assets = getInstallerAssets(release);
      const groups = activeOs === 'all'
        ? PLATFORM_GROUPS
        : PLATFORM_GROUPS.filter((g) => g.os === activeOs);

      grid.innerHTML = groups.map((group) => {
        const matched = assets.filter((a) => group.match(a.name));
        const rows = group.formats.map((fmt) => {
          const asset = matched.find((a) => a.name.endsWith(fmt.ext));
          if (!asset) return '';
          const sizeText = formatBytes(asset.size);
          return \`
            <a class="asset-row" href="\${asset.browser_download_url}">
              <div class="asset-meta">
                <div class="asset-title">
                  <span>\${fmt.label}</span>
                  \${fmt.recommended ? '<span class="tag-rec">Recommended</span>' : ''}
                </div>
                <div class="asset-sub">\${asset.name}\${sizeText ? ' · ' + sizeText : ''}</div>
              </div>
              <span class="btn btn-secondary btn-sm">Download</span>
            </a>
          \`;
        }).filter(Boolean).join('');

        return \`
          <div class="arch-card">
            <div class="arch-card-head">
              <div>
                <h3>\${group.title}</h3>
                <p class="chip-desc">\${group.desc}</p>
              </div>
              <span class="chip-badge">\${group.chip}</span>
            </div>
            <div class="asset-list">
              \${rows || '<div class="empty-msg">No build artifact available for this architecture in ' + release.tag_name + '.</div>'}
            </div>
          </div>
        \`;
      }).join('');
    }

    function renderHistory(releases) {
      const section = document.getElementById('history-section');
      const tbody = document.getElementById('releases-tbody');
      if (!releases || releases.length <= 1) {
        section.style.display = 'none';
        return;
      }
      section.style.display = 'block';
      tbody.innerHTML = releases.map((r) => {
        const count = getInstallerAssets(r).length;
        return \`
          <tr>
            <td><strong>\${r.tag_name}</strong></td>
            <td style="color:var(--text-muted)">\${formatDate(r.published_at)}</td>
            <td style="color:var(--text-muted)">\${count} installers</td>
            <td style="text-align:right">
              <button class="btn btn-secondary btn-sm select-release-btn" data-tag="\${r.tag_name}">Select</button>
              <a class="btn btn-secondary btn-sm" href="\${r.html_url}" target="_blank" rel="noopener">GitHub ↗</a>
            </td>
          </tr>
        \`;
      }).join('');

      tbody.querySelectorAll('.select-release-btn').forEach((btn) => {
        btn.addEventListener('click', () => {
          const found = allReleases.find((r) => r.tag_name === btn.dataset.tag);
          if (found) {
            applyRelease(found, 'Selected release');
            window.scrollTo({ top: 0, behavior: 'smooth' });
          }
        });
      });
    }

    function applyRelease(release, sourceLabel) {
      currentRelease = release;
      const detected = detectUserPlatform();
      const dateStr = formatDate(release.published_at);
      document.getElementById('sync-status').textContent =
        sourceLabel + ': ' + release.tag_name + (dateStr ? ' · Published ' + dateStr : '');
      document.getElementById('release-notes-link').href = release.html_url || ('https://github.com/' + REPO + '/releases');
      renderRecommended(release, detected);
      renderGrid(release);
    }

    // Wire OS tabs
    const detectedInit = detectUserPlatform();
    activeOs = detectedInit.os;
    document.querySelectorAll('.os-tab').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.os === activeOs);
      btn.addEventListener('click', () => {
        activeOs = btn.dataset.os;
        document.querySelectorAll('.os-tab').forEach((b) => b.classList.toggle('active', b.dataset.os === activeOs));
        if (currentRelease) renderGrid(currentRelease);
      });
    });

    async function loadReleases() {
      // 1. Load baked fallback immediately for instant paint
      try {
        const localRes = await fetch('./releases.json');
        if (localRes.ok) {
          const localData = await localRes.json();
          if (localData.latest) {
            allReleases = localData.releases || [localData.latest];
            applyRelease(localData.latest, 'Latest CI build');
            renderHistory(allReleases);
          }
        }
      } catch {}

      // 2. Refresh live from GitHub Releases API so newly published CI builds appear immediately
      try {
        const res = await fetch('https://api.github.com/repos/' + REPO + '/releases?per_page=10', {
          headers: { Accept: 'application/vnd.github+json' },
        });
        if (!res.ok) return;
        const list = await res.json();
        const published = list.filter((r) => !r.draft && !r.prerelease);
        if (published.length > 0) {
          allReleases = published.slice(0, 6);
          applyRelease(published[0], 'Live from GitHub Releases');
          renderHistory(allReleases);
        }
      } catch {}
    }

    loadReleases();
  </script>
</body>
</html>
`;

fs.writeFileSync(path.join(outDir, 'index.html'), landingHtml, 'utf8');
fs.writeFileSync(path.join(downloadDir, 'index.html'), downloadHtml, 'utf8');

console.log(`Wrote landing page: ${path.join(outDir, 'index.html')}`);
console.log(`Wrote download page: ${path.join(downloadDir, 'index.html')}`);
console.log(`Wrote release manifest: ${path.join(downloadDir, 'releases.json')} (latest: ${latestTag})`);
