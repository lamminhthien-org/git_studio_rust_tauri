# Release v1.1.19

## What's New
- **Command Palette**: Added a quick Command Palette (`frontend/js/command-palette.js`) for fast keyboard-driven access to repository actions, navigation, and views.
- **Git Blame**: Added line-by-line Git Blame inspection (`src-tauri/src/git/blame.rs`, `frontend/js/blame.js`) to trace commit authorship and history directly in files.
- **History Search**: Added commit history search (`src-tauri/src/git/history_search.rs`, `frontend/js/history-search.js`) to quickly locate commits across repository history.
- **Git Reflog**: Added Reflog viewer and recovery tools (`src-tauri/src/git/reflog.rs`, `frontend/js/reflog.js`) to inspect recent HEAD/branch movements and recover commits.
- **Tags Management**: Added dedicated Tags management (`src-tauri/src/git/tags.rs`, `frontend/js/tags.js`) to list, create, and manage Git tags from the UI.
- **Expanded Test Coverage**: Added frontend unit tests (`blame`, `command-palette`, `history-search`, `reflog`, `tags`), backend Rust unit tests, and E2E spec coverage.

## Included from 1.1.18
- **Select All Changed Files (`Cmd+A` / `Ctrl+A`)**: Pressing `Cmd+A` on macOS or `Ctrl+A` on Windows/Linux (or choosing **Edit → Select All**) while on the Changes tab now selects all visible changed files without interfering with text selection inside inputs, textareas, or modals.
- **Improved `Ctrl` / `Cmd` Multi-Select & Right-Pane Combined Diff View**: Fixed `Ctrl+Click` on macOS (which previously triggered the context menu instead of toggling selection), prevented accidental text selection, and added a right-pane multi-file summary card (with **Include All**, **Exclude All**, **Discard N Files…**, and jump-to-file links) plus combined diffs whenever multiple changed files are selected.
- Added `⌘A` / `Ctrl+A` to the Keyboard Shortcuts help modal and expanded frontend unit test coverage across `changes`, `events`, and `menu-actions`.

## Included from 1.1.17
- **Backend Performance Optimizations for Older & Mid-Range Hardware**: Tuned the Rust/Tauri backend for smooth responsiveness on dual-core Intel Macs (2017–2018) and mid-range Windows notebooks (2018–2019, 8GB RAM) on large repositories:
  - **Bounded Code Search (`git grep`)**: Capped output at 4 MiB with `--max-count=50`, UTF-8 safe line truncation (500 chars) to prevent minified JS/JSON files from spiking RAM/IPC payloads, and replaced O(N²) file lookup with O(1) lookup.
  - **Pre-Check Blob Sizes**: Checked blob sizes with `git cat-file -s` before running `git show` in media previews and file line readers.
  - **Windows Process & PATH Fixes**: Added `CREATE_NO_WINDOW` (`0x08000000`) to `git` subprocess spawns on Windows and fixed `enhanced_path()` separator handling.
  - **Hot-Path Metadata Caching**: Added TTL caching for `resolve_repo_root`, `get_git_dir`, and `.git/config`-mtime-aware caching for `get_credentials_status`, reducing warm status refreshes from 4 sequential `git` spawns down to 1.
  - **Selective OS File Watching**: Replaced blind recursive root watching with selective directory watches that skip heavy directories (`node_modules`, `target`, `dist`, `.git/objects`, etc.) at the OS level while keeping `.git` and `.git/refs` watched.
  - **Non-Blocking State & Async SSH Scan**: Added `save_state_async` for rapid UI theme/zoom updates, deduplicated cold-start Keychain token lookups, and made `github_list_ssh_keys` async with a 256-byte header read cap.
  - **Pull Requests Memory & Caching**: Cached `resolve_target` remotes (30s), repo merge settings (5m), and decoded `file_lines` (5m), and capped per-file PR `patch` payloads at 200 KB with `patchTruncated` flags.
- **Backend Performance Benchmark Suite**: Added an opt-in release benchmark (`src-tauri/src/perf_tests.rs`) generating a synthetic large repository (2,500 files, 5,000 commits, 200 branches, 1,200 untracked files) to measure backend latency and IPC payload sizes.

## Included from 1.1.16
- **Disabled Native WebView Context Menu**: Suppressed the default browser right-click menu (which showed the "Reload" button) across non-editable UI elements while preserving native Cut/Copy/Paste on inputs and textareas and keeping all custom Git Studio context menus intact.
- Added frontend unit test coverage in `frontend/tests/events.test.js`.

## Included from 1.1.15
- **Fixed Draggable Column Resizers**: Initialized `initColumnResizers()` during app startup in `frontend/js/main.js` so repository rail and workspace sidebar column dividers can be dragged to resize, double-clicked to reset, and restored from saved widths.
- **Native Confirmation Dialogs**: Replaced browser `window.confirm` prompts with Tauri native confirmation dialogs (`confirmDialog` helper in `utils.js`, with automatic `window.confirm` fallback) across file discard, force push, conflict resolution, history actions, and repository removal flows.
- Updated frontend unit tests for `events.js` and `menu-actions.js` to support async confirmation dialogs.

## Included from 1.1.14
- **Fixed Popout Repo Window Tab Mismatch**: Popped-out repository windows (`?window=repo&repoId=...`) now use isolated in-memory tab state instead of loading or overwriting the main window's `localStorage` tabs, ensuring the tab bar and content always match the popped-out repository when multiple tabs are open.
- **Changes View Improvements**: Enhanced file changes selection and staging interactions with updated unit test coverage.
- **Homebrew Release Asset Matching**: Improved Homebrew tap asset matching by glob and support for mismatched asset versions.
- Added unit and Playwright E2E test coverage for popping out a repository tab while multiple tabs are open.

## Included from 1.1.11
- **In-App SSH Key Generation**: Added support for generating new `ed25519` SSH keys directly from the Accounts SSH login modal with key name validation and overwrite protection.
- **Quick Public Key Setup**: Displays the generated public key with one-click **Copy Public Key** and **Add SSH Key on GitHub** buttons, automatically fills in the private key path, and refreshes SSH key suggestions.
- Added backend `github_generate_ssh_key` command and unit tests for SSH key name validation and keypair generation.

## Included from 1.1.10
- **Split Diff Horizontal Scrolling (No-Wrap Mode)**: Fixed broken per-line horizontal scrollbars in Split (side-by-side) diff view when line wrapping is disabled. Replaced individual cell scrollbars with a single sticky dual-pane horizontal scrollbar per split diff table and smooth trackpad/Shift+wheel horizontal scrolling per side while keeping left and right columns aligned 50/50.

## Included from 1.1.9
- **Expand Diff & Search Context (+20 Lines)**: Added GitHub Desktop-style expand up, expand down (20 lines at a time), and expand all (for gaps ≤ 20 lines) buttons across:
  - **File Changes** (Unified and Split diff views, staged & unstaged)
  - **Commit Changes** (History commit diffs, Unified and Split views)
  - **File Search** (expand lines above and below code search match blocks)
  - **PR Detail Review** (expand context lines directly from GitHub PR file diffs)
- **SSH Key Login Support**: Added support for signing into GitHub accounts using SSH keys.
- Added backend `git_read_file_lines` and `pr_file_lines` commands for fast, on-demand line slicing with path-traversal and file-size guards.
- Added GitHub Desktop-style gutter expand controls with hover highlight styling.
- Added unit test coverage for `read_file_lines` (working tree, git rev, EOF clamping, and path traversal checks).

## Included from 1.1.8
- Added Homebrew tap publishing for macOS and Linux releases.

## Included from 1.1.7
- **Syntax Highlighting in Code Search**: Added syntax highlighting alongside search match highlights in code search results.
- **Cross-Window Clone Sync**: Cloning a repository (including from standalone Explore windows) now emits a `repositories-changed` event so the main window automatically refreshes its repository list and opens the cloned repo tab.
- Simplified the Git credentials banner to display the user name without the email address.
- Removed the redundant account summary footer from the sidebar rail.
- Updated unit tests for search, main window sync, rail, and changes views.

## Included from 1.1.6
- **History Media Previews**: Render image and media previews in History commit diffs.
- **Worktree Rename**: Added support for renaming git worktrees.
- Fixed an issue where git changes displayed incorrectly when no file was selected.
- Enhanced unit tests and updated `README.md` with test coverage results and updated screenshots.

## Included from 1.1.5
- **Auto-Updater**: Added built-in app updater support (`tauri-plugin-updater`) to check for, download, and install new releases directly from Git Studio.
- **Per-File Commit History (`gitk` / `gait`)**: Added integration to inspect commit history per file from branches/commits and search views, along with an `install:gitk` helper script.
- **Expanded Keyboard Shortcuts**: Added additional keyboard shortcuts and tab navigation shortcuts, plus improved shortcut handling across modals and menus.
- Fixed menu bar actions that were previously unresponsive (including history, stash, and sync actions).
- Added comprehensive frontend (Vitest) and backend (Cargo) unit test suites with 100% coverage and GitHub Pages coverage reporting in CI.
- Refactored backend `git` module into focused submodules (`branches`, `commits`, `config`, `exec`, `history`, `remote`, `search`, `stash`, `status`) and extracted frontend `markdown` and `refresh-bus` modules.
- Enhanced Tauri build scripts and fixed release workflow build issues.
- Deflaked file watcher debounce test on loaded CI runners.

## Included from 1.1.3
- **Keyboard Shortcuts**: Added keyboard shortcuts support (including Commit `⌘↩` / `Ctrl+Enter`, Push `⌘P` / `Ctrl+P`, and a Keyboard Shortcuts help modal via `⌘/` / `Ctrl+/` or the header `?` button).
- **Stash Management**: Added Create Stash modal (custom stash name, include untracked `-u`, or include ignored `-a` files) and Rename Stash support.
- **Diff Line Numbers**: Added line numbers to the code diff viewer (unified and split views).
- Fixed diff highlight background colors not extending when scrolling horizontally.
- Enhanced active/selected tab highlight contrast in the UI.

## Included from 1.1.2
- Removed GitHub OAuth Device Flow login (accounts now sign in via Personal Access Token or `gh` CLI import).

## Included from 1.1.1
- Removed Copilot integration.

## Included from 1.1.0
- Tabs with drag-to-reorder
- New IDE support: RSCode
- Resolve conflicts can open in any editor
- Split view changes and search bug fix
- Syntax-colored code viewing
