#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const args = process.argv.slice(2);
const env = { ...process.env };

if (!env.TAURI_SIGNING_PRIVATE_KEY) {
  const localKeyPath = path.join(os.homedir(), '.tauri', 'git-studio.key');
  if (fs.existsSync(localKeyPath)) {
    env.TAURI_SIGNING_PRIVATE_KEY = fs.readFileSync(localKeyPath, 'utf8').trim();
    console.log(`[build] Using local signing key: ${localKeyPath}`);
  } else {
    console.log('[build] No TAURI_SIGNING_PRIVATE_KEY found; building without updater artifacts.');
    args.push('--config', JSON.stringify({ bundle: { createUpdaterArtifacts: false } }));
  }
}

const tauriBin = process.platform === 'win32' ? 'tauri.cmd' : 'tauri';
const result = spawnSync(tauriBin, ['build', ...args], {
  stdio: 'inherit',
  env,
});

if (result.status !== 0) {
  process.exit(result.status ?? 1);
}

if (process.platform === 'darwin') {
  const targetIdx = args.indexOf('--target');
  const target = targetIdx !== -1 ? args[targetIdx + 1] : null;
  const profile = args.includes('--debug') ? 'debug' : 'release';
  const appPath = target
    ? path.join('src-tauri', 'target', target, profile, 'bundle', 'macos', 'Git Studio.app')
    : path.join('src-tauri', 'target', profile, 'bundle', 'macos', 'Git Studio.app');

  if (fs.existsSync(appPath)) {
    spawnSync('xattr', ['-cr', appPath], { stdio: 'inherit' });
  }
}
