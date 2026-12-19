#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import process from 'node:process';

const args = new Set(process.argv.slice(2));
const dryRun = args.has('--dry-run');

if (args.has('--help') || args.has('-h')) {
  console.log(`Usage: node scripts/install-git-tools.mjs [--dry-run]

Installs gitk (and git on Windows) for the current platform:
  - macOS:   skips git; installs gitk via Homebrew (brew install git-gui)
  - Linux:   skips git; installs gitk via apt-get / dnf / yum / pacman / zypper / apk
  - Windows: installs Git for Windows (includes git + gitk) via winget / choco / scoop

Options:
  --dry-run  Print the commands that would run without executing them
  -h, --help Show this help message`);
  process.exit(0);
}

const isWin = process.platform === 'win32';

function which(cmd) {
  const probe = isWin ? 'where' : 'which';
  const res = spawnSync(probe, [cmd], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  if (res.status === 0 && res.stdout) {
    return res.stdout.trim().split(/\r?\n/)[0];
  }
  return null;
}

function run(cmd, cmdArgs) {
  const pretty = [cmd, ...cmdArgs].join(' ');
  if (dryRun) {
    console.log(`[dry-run] ${pretty}`);
    return;
  }
  console.log(`Running: ${pretty}`);
  const res = spawnSync(cmd, cmdArgs, { stdio: 'inherit', shell: isWin });
  if (res.error) {
    console.error(`Failed to execute "${cmd}": ${res.error.message}`);
    process.exit(1);
  }
  if (res.status !== 0) {
    process.exit(res.status ?? 1);
  }
}

function installMacOS() {
  console.log('Detected macOS (skipping git installation).');
  const gitkPath = which('gitk');
  if (gitkPath) {
    console.log(`gitk is already installed: ${gitkPath}`);
    return;
  }
  if (!which('brew')) {
    console.error('Homebrew (brew) was not found. Install Homebrew from https://brew.sh and then run: brew install git-gui');
    process.exit(1);
  }
  run('brew', ['install', 'git-gui']);
}

function installLinux() {
  console.log('Detected Linux (skipping git installation).');
  const gitkPath = which('gitk');
  if (gitkPath) {
    console.log(`gitk is already installed: ${gitkPath}`);
    return;
  }
  const useSudo = typeof process.getuid === 'function' && process.getuid() !== 0 && Boolean(which('sudo'));
  const exec = (cmd, cmdArgs) => (useSudo ? run('sudo', [cmd, ...cmdArgs]) : run(cmd, cmdArgs));

  if (which('apt-get')) {
    exec('apt-get', ['update']);
    exec('apt-get', ['install', '-y', 'gitk']);
  } else if (which('dnf')) {
    exec('dnf', ['install', '-y', 'gitk']);
  } else if (which('yum')) {
    exec('yum', ['install', '-y', 'gitk']);
  } else if (which('pacman')) {
    // On Arch Linux, gitk is bundled with git and requires tk to run
    exec('pacman', ['-S', '--noconfirm', 'tk']);
  } else if (which('zypper')) {
    exec('zypper', ['install', '-y', 'gitk']);
  } else if (which('apk')) {
    exec('apk', ['add', 'git-gitk']);
  } else {
    console.error('No supported Linux package manager found (apt-get, dnf, yum, pacman, zypper, apk). Please install gitk manually.');
    process.exit(1);
  }
}

function installWindows() {
  console.log('Detected Windows.');
  const gitPath = which('git');
  const gitkPath = which('gitk');
  if (gitPath && gitkPath) {
    console.log(`git is already installed:  ${gitPath}`);
    console.log(`gitk is already installed: ${gitkPath}`);
    return;
  }
  if (which('winget')) {
    run('winget', ['install', '--id', 'Git.Git', '-e', '--source', 'winget']);
  } else if (which('choco')) {
    run('choco', ['install', 'git', '-y']);
  } else if (which('scoop')) {
    run('scoop', ['install', 'git']);
  } else {
    console.error('No supported Windows package manager found (winget, choco, scoop). Please install Git for Windows from https://git-scm.com/download/win (includes git and gitk).');
    process.exit(1);
  }
}

switch (process.platform) {
  case 'darwin':
    installMacOS();
    break;
  case 'linux':
    installLinux();
    break;
  case 'win32':
    installWindows();
    break;
  default:
    console.error(`Unsupported platform: ${process.platform}`);
    process.exit(1);
}
