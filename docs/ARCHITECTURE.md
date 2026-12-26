# Git Studio Architecture & Codebase Guide

Git Studio is a macOS desktop Git client built with **Tauri v2**, a **Rust** backend (`src-tauri/`), and a **zero-bundler Vanilla ES Modules** frontend (`frontend/`).

---

## 1. High-Level Architecture

```
┌──────────────────────────────────────────────────────────┐
│  Frontend (frontend/)                                    │
│  Vanilla HTML/CSS + ES Modules (no build step)           │
│  Tauri IPC via window.__TAURI__.core.invoke(...)         │
└──────────────────────────┬───────────────────────────────┘
                           │ Tauri IPC Commands & Events
┌──────────────────────────▼───────────────────────────────┐
│  Rust Backend (src-tauri/src/)                           │
│  lib.rs (Tauri commands, windows, app setup)             │
│  ├── git/       (Git CLI execution & domain operations)  │
│  ├── github.rs  (GitHub REST API, accounts, explore)     │
│  ├── pulls.rs   (PR CRUD, reviews, CI checks)            │
│  ├── store.rs   (App state JSON + macOS Keychain tokens) │
│  ├── watcher.rs (notify-based debounced repo watcher)    │
│  ├── external.rs(Editors, terminals, Finder, browser)    │
│  ├── menu.rs    (Native macOS menu bar)                  │
│  └── updater.rs (Tauri auto-updater)                     │
└──────────────────────────────────────────────────────────┘
```

- **Zero-build frontend**: `src-tauri/tauri.conf.json` points `"frontendDist": "../frontend"`, so Tauri serves `frontend/` directly as static assets.
- **IPC boundary**: All `#[tauri::command]` functions in `src-tauri/src/lib.rs` return `Result<T, String>` and serialize structs with `serde`.

---

## 2. Backend (`src-tauri/src/`)

### Core Modules

| Module | Responsibility |
|---|---|
| `main.rs` | Binary entrypoint calling `git_studio_mac_lib::run()`. |
| `lib.rs` | All `#[tauri::command]` handlers, `open_webview_window` helper, `percent_encode_component` (via `url::form_urlencoded`), macOS notifications, and Tauri app bootstrap. |
| `github.rs` | Shared `reqwest::Client` (`shared_http_client`), unified `github_request` builder (Accept/API-Version/Bearer headers), PAT login, `gh` CLI import, account CRUD, repo listing/creation, GitHub Explore search & releases. |
| `pulls.rs` | GitHub PR APIs (list, detail, comments, files, checks, rerun, merge, review, create), remote URL parsing, and account/target resolution. Reuses `github::github_request` and `git::git_command`. |
| `store.rs` | Atomic JSON persistence for `AppStateData`, macOS Keychain token storage (`/usr/bin/security`), and in-memory token cache. |
| `watcher.rs` | `notify`-based filesystem watcher with path-ignore filters and a debounced worker emitting Tauri refresh events. |
| `external.rs` | External app/editor/terminal/Finder/browser launchers and child process reaping. |
| `menu.rs` | Native macOS menu bar composed from per-menu helpers (`build_app_menu`, `build_file_menu`, `build_edit_menu`, `build_view_menu`, `build_repo_menu`, `build_branch_menu`, `build_help_menu`). |
| `updater.rs` | Tauri updater plugin wrapper (`check_for_update`, `download_and_install_update`). |

### `git/` Submodule Layout (`src-tauri/src/git/`)

All public and `pub(crate)` items are re-exported from `git/mod.rs` so callers use `crate::git::*`.

| Submodule | Responsibility |
|---|---|
| `git/mod.rs` | Shared serializable data types (`GitStatus`, `CommitInfo`, `BranchInfo`, etc.) and re-exports. |
| `git/exec.rs` | `enhanced_path()` (ensures Homebrew/system PATH in packaged `.app` bundles), `git_command()`, `run_git()`, `run_git_bounded()`, and `resolve_repo_root()`. |
| `git/status.rs` | Working tree status, unified diffs, staging/unstaging, and discarding changes. |
| `git/branches.rs` | Branch CRUD, default branch resolution, and `git worktree` listing/management. |
| `git/commits.rs` | Commit log, commit diffs, committing, amending, undoing, resetting, checkout, and tagging. |
| `git/history.rs` | Cherry-pick, squash (range & selected), rebase, revert, and conflict inspection/resolution. |
| `git/remote.rs` | Push/publish (with explicit lease), fetch/pull, clone, local repo init, and credential status. |
| `git/stash.rs` | Stash list, stash diff, apply/pop/drop/create. |
| `git/config.rs` | Per-repo settings, global git config, identity updates, and saved repo metadata. |
| `git/search.rs` | File search, code search, and base64 media previews (using the `base64` crate). |
| `git/tests.rs` | Unit and integration tests for all Git operations. |

### Key Backend Crates

- `tauri` (+ `dialog`, `opener`, `updater`, `process`) — desktop shell & IPC
- `reqwest` (`rustls-tls`, `json`) — shared HTTP client for GitHub APIs
- `url` — RFC-compliant URL/query percent-encoding
- `chrono` — ISO timestamps & unique window label timestamps
- `base64` — media preview encoding
- `notify` — filesystem watching
- `serde` / `serde_json` — IPC & state serialization
- `tokio` — async runtime
- `dirs` / `uuid` — platform paths & IDs

---

## 3. Frontend (`frontend/js/`)

### Core Infrastructure Modules

| Module | Responsibility |
|---|---|
| `main.js` | Application bootstrap, URL query param handling (PR/repo/explore windows), initial load. |
| `state.js` | Global `appState`, `gitState`, and `GITHUB_THEMES` metadata. |
| `dom.js` | Cached `document.getElementById` element registry (`el`). |
| `utils.js` | `invoke`, `debounce`, `escapeHtml`, `showToast`, `parseRustError`, `runWithToast`, `clampZoom`, dialog/opener helpers. |
| `refresh-bus.js` | Lightweight callback registry (`registerRefreshAllGit`, `refreshAllGit`) to avoid circular imports between leaf UI modules and `stashes-sync.js`. |
| `markdown.js` | Safe HTTP URL validation (`new URL()`) and PR markdown rendering (`renderMdInline`, `renderPrBody`). |
| `feature-flags.js` | Feature flag definitions and toggle helpers. |
| `theme.js` | Theme application, system dark/light listener, and theme picker grid. |

### Feature & UI Modules

| Module | Responsibility |
|---|---|
| `events.js` | Top-level DOM event wiring, keyboard shortcuts, branch modals, co-author popover, popup dismissal. |
| `diff.js` | Unified & split diff parsing, shared chunked DOM renderer (`renderChunkedDiff`), media preview, commit detail card, and history commit diffs. |
| `syntax.js` | Zero-dependency tokenizer & keyword tables for ~35 languages + markdown. |
| `changes.js` | Changed files list, staging checkboxes, filter bar, credentials & in-progress banners. |
| `branches-commits.js` | Branch switcher, commit history list, commit context menu. |
| `history-actions.js` | Squash, amend, revert, reset, undo commit, checkout, and rebase modals/actions. |
| `stashes-sync.js` | Stash management, `refreshAllGit()` orchestrator, fetch/pull/push sync. |
| `pull-requests.js` | GitHub PR list/detail/create views, `Intl.RelativeTimeFormat` relative timestamps, checks polling, merge box. |
| `ci.js` | CI workflow runs polling & badge updates. |
| `conflicts.js` | Merge/cherry-pick/rebase conflict list and inline conflict resolver modal. |
| `cherry-pick.js` | Cherry-pick modal & commit picker. |
| `worktrees.js` | Git worktrees list/add/remove modal. |
| `rail.js` / `tabs.js` | Left repository rail and workspace tab bar. |
| `repository.js` / `clone.js` | Add/open/remove/clone repository flows and account binding. |
| `accounts.js` | GitHub account list, login/logout, default account. |
| `gh-explore.js` | GitHub Explore search and release asset download panel. |
| `search.js` | Global/repo file & code search modal. |
| `settings-modal.js` | Settings modal tabs, form state, and persistence. |
| `menu-actions.js` | Native macOS menu event dispatcher and keyboard shortcuts modal. |
| `searchable-select.js` | Reusable searchable dropdown/combobox widget. |
| `updater.js` | Auto-updater UI and progress modal. |

---

## 4. Development & Testing

| Command | Description |
|---|---|
| `npm run dev` | Start Tauri desktop app in development mode |
| `npm run test:fe` | Run frontend Vitest unit tests (`frontend/tests/`, 29 files) |
| `npm run test:be` | Run Rust backend `cargo test` (`src-tauri/`, 70 tests) |
| `npm test` | Run both frontend and backend test suites |
| `npm run test:cov` | Generate combined frontend + backend coverage report & docs portal in `coverage/` |
| `npm run docs:build` | Build the static Architecture & Code Documentation site (`coverage/docs/index.html`) |
| `npm run build` | Build production Tauri bundle |

---

## 5. Documentation Conventions & GitHub Pages

- **Frontend (`frontend/js/*.js`)**: Use JSDoc (`/** @module ... */`, `@param`, `@returns`, `@example`) on modules and exported functions.
- **Backend (`src-tauri/src/**/*.rs`)**: Use Rustdoc (`//!` module-level docs and `///` item-level docs with `# Usage` examples).
- **GitHub Pages Portal**: On every push to `main`, `.github/workflows/ci-tests.yml` runs unit tests, E2E tests, builds `coverage/docs/index.html` via `scripts/build-docs-site.mjs`, generates `coverage/index.html`, and deploys the entire `coverage/` directory to GitHub Pages.
