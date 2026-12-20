<div align="center">

<img src="src-tauri/icons/icon.png" alt="Git Studio Logo" width="128" height="128" />

# Git Studio

**A fast, cross-platform Git client built with Rust & Tauri v2**

[![Rust](https://img.shields.io/badge/Rust-000000?style=flat-square&logo=rust&logoColor=white)](https://www.rust-lang.org/)
[![Tauri v2](https://img.shields.io/badge/Tauri-v2-24C8D8?style=flat-square&logo=tauri&logoColor=white)](https://v2.tauri.app/)
[![macOS](https://img.shields.io/badge/macOS-Apple%20Silicon%20%26%20Intel-000000?style=flat-square&logo=apple&logoColor=white)](https://www.apple.com/macos/)
[![Windows](https://img.shields.io/badge/Windows-0078D6?style=flat-square&logo=windows&logoColor=white)](https://www.microsoft.com/windows)
[![Linux](https://img.shields.io/badge/Linux-FCC624?style=flat-square&logo=linux&logoColor=black)](https://www.kernel.org/)

*Standalone repository management, multi-account GitHub authentication, cherry-picking, rebasing, and inline conflict resolution.*

<br />

[![Download](https://img.shields.io/badge/Download-Latest%20Release-2EA44F?style=for-the-badge&logo=github&logoColor=white)](https://github.com/lamminhthien-org/git_studio_rust_tauri/releases)

<br />

![Git Studio Changes View](docs/screenshots/changes.png)

</div>

---

## Live E2E Demo

<div align="center">
  <a href="https://raw.githubusercontent.com/lamminhthien-org/git_studio_rust_tauri/e2e-assets/e2e-demo.webm">
    <img src="https://raw.githubusercontent.com/lamminhthien-org/git_studio_rust_tauri/e2e-assets/e2e-demo.gif" alt="Git Studio Automated E2E Demo" width="100%" />
  </a>
  <br />
  <sub>
    Automatically recorded by Playwright E2E tests and published to the permanent <code>e2e-assets</code> branch on every <code>main</code> build &middot;
    <a href="https://raw.githubusercontent.com/lamminhthien-org/git_studio_rust_tauri/e2e-assets/e2e-demo.webm">Watch Full HD WebM Demo</a> &middot;
    <a href="https://github.com/lamminhthien-org/git_studio_rust_tauri/tree/e2e-assets">Browse Scenario Clips</a>
  </sub>
</div>

---

## Screenshots

<table>
  <tr>
    <td align="center" width="50%">
      <img src="docs/screenshots/history.png" alt="History, Cherry-pick & Squash" />
      <br />
      <sub><b>Commit History, Cherry-pick & Squash</b></sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/screenshots/stashes.jpg" alt="Stashes Manager" />
      <br />
      <sub><b>Stashes Manager</b></sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <img src="docs/screenshots/accounts.png" alt="Multi-Account GitHub Manager" />
      <br />
      <sub><b>Multi-Account GitHub Manager</b></sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/screenshots/pull-requests.png" alt="Pull Requests List" />
      <br />
      <sub><b>Pull Requests List</b></sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <img src="docs/screenshots/pr-conversation.png" alt="Pull Request Conversation" />
      <br />
      <sub><b>Pull Request Review — Conversation</b></sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/screenshots/pr-files.png" alt="Pull Request Files Changed" />
      <br />
      <sub><b>Pull Request Review — Files Changed</b></sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <img src="docs/screenshots/pr-checks.png" alt="Pull Request CI Checks" />
      <br />
      <sub><b>Pull Request Review — CI Checks</b></sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/screenshots/welcome.png" alt="Welcome & Repository Manager" />
      <br />
      <sub><b>Welcome & Standalone Repository Manager</b></sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <img src="docs/screenshots/worktrees.jpg" alt="Worktrees Manager" />
      <br />
      <sub><b>Worktrees Manager</b></sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/screenshots/search.jpg" alt="Repository Code Search" />
      <br />
      <sub><b>Repository Code Search</b></sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <img src="docs/screenshots/gitk.jpg" alt="Per-file History with gitk" />
      <br />
      <sub><b>Per-file History with gitk</b></sub>
    </td>
  </tr>
</table>

---

## Features

- **Standalone Repository Manager**: Add existing local Git repositories via native macOS folder picker, filter saved repositories, and switch between them without File Explorer.
- **Multi-Account GitHub Support**:
  - Sign in to multiple GitHub (or GitHub Enterprise) accounts via **Personal Access Token (PAT)** or one-click **Import from `gh` CLI**.
  - Tokens are stored securely in **macOS Keychain** (`com.gitstudio.mac.github`).
  - Bind a specific GitHub account per repository — `clone`, `fetch`, `pull`, and `push` inject an ephemeral `GIT_ASKPASS` helper for that account without modifying global Git config.
  - One-click **Sync Git Identity** to set local `user.name` and `user.email` to match the bound account.
- **Authenticated Clone**: Browse & search repositories from any signed-in GitHub account (including private repos) or paste a Git URL, pick a local folder, and clone directly.
- **Publish & Create Repositories**:
  - Repositories without an `origin` show **Publish Repository** to create a GitHub repository, add `origin`, and push the current branch.
  - **Create New Repository** initializes `main` with an empty initial commit and the selected account's Git identity.
- **Full Git Workflow**:
  - **Changes**: Stage/unstage files or all, discard changes, unified diff viewer, commit with optional description & Skip Husky (`--no-verify`, `HUSKY=0`), Push / Publish Branch, Fetch, Pull.
  - **Branches**: Switch branches, create branch from any base, Rebase (`start` / `continue` / `skip` / `abort`).
  - **History**: Branch commit log, commit diff viewer, Squash last N commits, multi-commit selection (`Shift+Click` / `Cmd+Click`) with Cherry-pick target branch picker.
  - **Stashes**: Push (with `-u` untracked option), preview diff, apply, pop, drop.
  - **Conflict Resolution**: Inline hunk resolver (`Accept Current` / `Incoming` / `Both`), raw editor, Use Ours/Theirs, Mark Resolved, and open in VS Code.
  - **Native macOS Integrations**: Open in VS Code, VSRustium, Ghostty, Terminal, or Finder.

---

## Install

### Homebrew (macOS & Linux)

```bash
# Add the tap
brew tap lamminhthien-org/tap

# macOS (Apple Silicon & Intel)
brew install --cask git-studio

# Linux (x86_64 & ARM64)
brew install lamminhthien-org/tap/git-studio
```

To upgrade later:

```bash
# macOS
brew upgrade --cask git-studio

# Linux
brew upgrade git-studio
```

### Direct Download

Download installers (`.dmg`, `.AppImage`, `.deb`, `.rpm`, `.msi`, `.exe`) from [GitHub Releases](https://github.com/lamminhthien-org/git_studio_rust_tauri/releases).

---

## Run & Build

```bash
# Run directly with Cargo (no Node build needed)
cd src-tauri
cargo run

# Or package bundles with Tauri CLI
npm install
npm run build
```

### Platform & Architecture Build Commands

Make sure the required Rust target is installed first via `rustup target add <target>`:

```bash
# macOS
npm run build:macos:x86        # x86_64-apple-darwin
npm run build:macos:arm64      # aarch64-apple-darwin
npm run build:macos:universal  # universal-apple-darwin
npm run build:macos            # x86 + arm64

# Linux
npm run build:linux:x86        # x86_64-unknown-linux-gnu
npm run build:linux:arm64      # aarch64-unknown-linux-gnu
npm run build:linux            # x86 + arm64

# Windows
npm run build:windows:x86      # x86_64-pc-windows-msvc
npm run build:windows:arm64    # aarch64-pc-windows-msvc
npm run build:windows          # x86 + arm64
```

---

## Test Coverage

### Summary

| Layer | Runner | Tests | Lines | Branches / Regions | Functions | Statements |
| --- | --- | --- | --- | --- | --- | --- |
| **Frontend** (JavaScript) | Vitest (`v8`) | 165 passed (32 files) | **99.28%** | **99.20%** (branches) | **98.99%** | **99.16%** |
| **Backend** (Rust) | `cargo llvm-cov --lib` | 71 passed | **80.52%** | **83.85%** (regions) | **57.30%** | — |

<sub>Backend coverage excludes Tauri bootstrap/menu/updater glue (<code>main.rs</code>, <code>menu.rs</code>, <code>updater.rs</code>).</sub>

### Run Tests & Coverage

```bash
# Run all tests
npm test

# Frontend coverage
npm run test:fe:cov

# Backend coverage (requires cargo-llvm-cov)
npm run test:be:cov

# Combined coverage report
npm run test:cov

# Playwright E2E tests & demo video/GIF generation
npm run test:e2e
npm run test:e2e:collect-videos
npm run test:e2e:demo
```
