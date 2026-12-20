#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const videosDir = path.resolve(process.cwd(), 'e2e-videos');
const outDir = path.resolve(process.cwd(), 'coverage', 'demo');
const clipsDir = path.join(outDir, 'clips');

const MAX_GIF_BYTES = 4.5 * 1024 * 1024; // Stay safely under GitHub Camo's image proxy limit

function formatTitle(filename) {
  const base = filename.replace(/\.webm$/i, '');
  const numbered = base.match(/(\d{2})-(.+)$/);
  if (numbered) {
    const label = numbered[2].replace(/-chromium$/i, '').replace(/[-_]+/g, ' ').trim();
    return `${numbered[1]} — ${label.charAt(0).toUpperCase()}${label.slice(1)}`;
  }
  const stripped = base
    .replace(/^git-studio-Git-Studio-E2E--[0-9a-f]+-/i, '')
    .replace(/-chromium$/i, '')
    .replace(/[-_]+/g, ' ')
    .trim();
  return stripped ? `${stripped.charAt(0).toUpperCase()}${stripped.slice(1)}` : base;
}

function escapeHtml(value) {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function runFfmpeg(args) {
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', ...args], { stdio: 'inherit' });
}

if (!fs.existsSync(videosDir)) {
  console.error(`Error: ${videosDir} not found. Run "npm run test:e2e:collect-videos" first.`);
  process.exit(1);
}

const webmFiles = fs
  .readdirSync(videosDir)
  .filter((f) => f.endsWith('.webm'))
  .sort((a, b) => a.localeCompare(b));

if (webmFiles.length === 0) {
  console.error(`Error: No .webm files found in ${videosDir}.`);
  process.exit(1);
}

fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(clipsDir, { recursive: true });

const copiedClips = webmFiles.map((file) => {
  const src = path.join(videosDir, file);
  const dest = path.join(clipsDir, file);
  fs.copyFileSync(src, dest);
  return { file, title: formatTitle(file) };
});

// Build ffmpeg concat list
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'git-studio-e2e-demo-'));
const concatListPath = path.join(tmpDir, 'concat.txt');
const concatContent = copiedClips
  .map(({ file }) => `file '${path.join(clipsDir, file).replace(/'/g, "'\\''")}'`)
  .join('\n');
fs.writeFileSync(concatListPath, concatContent + '\n', 'utf8');

const mp4Path = path.join(outDir, 'e2e-demo.mp4');
const gifPath = path.join(outDir, 'e2e-demo.gif');

try {
  console.log(`Combining ${copiedClips.length} E2E videos into ${mp4Path}...`);
  runFfmpeg([
    '-f', 'concat',
    '-safe', '0',
    '-i', concatListPath,
    '-r', '30',
    '-c:v', 'libx264',
    '-pix_fmt', 'yuv420p',
    '-movflags', '+faststart',
    '-preset', 'medium',
    '-crf', '24',
    '-an',
    mp4Path,
  ]);

  console.log(`Generating README demo GIF at ${gifPath}...`);
  const encodeGif = (fps, width, maxColors) => {
    const filter = `fps=${fps},scale=${width}:-1:flags=lanczos,split[s0][s1];[s0]palettegen=max_colors=${maxColors}:stats_mode=diff[p];[s1][p]paletteuse=dither=bayer:bayer_scale=3`;
    runFfmpeg(['-i', mp4Path, '-vf', filter, '-loop', '0', gifPath]);
  };

  encodeGif(8, 900, 128);
  let gifSize = fs.statSync(gifPath).size;
  if (gifSize > MAX_GIF_BYTES) {
    console.log(`GIF size ${(gifSize / 1024 / 1024).toFixed(2)} MB exceeds 4.5 MB; re-encoding more compactly...`);
    encodeGif(6, 720, 96);
    gifSize = fs.statSync(gifPath).size;
  }

  const mp4Size = fs.statSync(mp4Path).size;
  console.log(`Generated e2e-demo.mp4 (${(mp4Size / 1024 / 1024).toFixed(2)} MB)`);
  console.log(`Generated e2e-demo.gif (${(gifSize / 1024 / 1024).toFixed(2)} MB)`);
} finally {
  fs.rmSync(tmpDir, { recursive: true, force: true });
}

const sha = process.env.GITHUB_SHA ? process.env.GITHUB_SHA.slice(0, 7) : 'local';
const ref = process.env.GITHUB_REF_NAME || 'working-tree';
const generatedAt = new Date().toISOString();

const clipCardsHtml = copiedClips
  .map(
    ({ file, title }) => `    <div class="clip-card">
      <h3>${escapeHtml(title)}</h3>
      <video controls preload="metadata" playsinline src="./clips/${encodeURIComponent(file)}"></video>
    </div>`
  )
  .join('\n');

const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Git Studio — E2E Demo Videos</title>
  <style>
    :root { color-scheme: light dark; }
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; max-width: 1040px; margin: 40px auto; padding: 0 20px 60px; line-height: 1.5; }
    a { color: #3b82f6; text-decoration: none; }
    a:hover { text-decoration: underline; }
    .top-nav { font-size: 0.9rem; margin-bottom: 16px; }
    h1 { margin: 0 0 4px; }
    .meta { color: #6b7280; font-size: 0.9rem; margin-bottom: 24px; }
    .hero-video { width: 100%; border-radius: 12px; border: 1px solid #37415144; background: #000; display: block; }
    .downloads { display: flex; gap: 12px; flex-wrap: wrap; margin: 14px 0 36px; }
    .btn { display: inline-block; padding: 8px 14px; border-radius: 8px; border: 1px solid #37415144; font-size: 0.9rem; color: inherit; }
    .btn:hover { border-color: #3b82f6; text-decoration: none; }
    h2 { margin-bottom: 16px; }
    .clips { display: grid; grid-template-columns: repeat(auto-fit, minmax(300px, 1fr)); gap: 18px; }
    .clip-card { padding: 14px; border: 1px solid #37415144; border-radius: 12px; }
    .clip-card h3 { margin: 0 0 10px; font-size: 0.98rem; }
    .clip-card video { width: 100%; border-radius: 8px; background: #000; display: block; }
  </style>
</head>
<body>
  <div class="top-nav"><a href="../index.html">&larr; Back to Coverage &amp; Reports</a></div>
  <h1>Git Studio — Automated E2E Demo</h1>
  <div class="meta">Ref: <code>${escapeHtml(ref)}</code> &middot; Commit: <code>${escapeHtml(sha)}</code> &middot; Generated: ${escapeHtml(generatedAt)}</div>

  <video class="hero-video" controls autoplay loop muted playsinline src="./e2e-demo.mp4"></video>
  <div class="downloads">
    <a class="btn" href="./e2e-demo.mp4" download>Download Full MP4</a>
    <a class="btn" href="./e2e-demo.gif" download>Download README GIF</a>
  </div>

  <h2>Individual E2E Scenarios (${copiedClips.length})</h2>
  <div class="clips">
${clipCardsHtml}
  </div>
</body>
</html>
`;

fs.writeFileSync(path.join(outDir, 'index.html'), html, 'utf8');
console.log(`Wrote ${path.join(outDir, 'index.html')}`);
