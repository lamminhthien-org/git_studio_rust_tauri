# Release v1.1.7

## What's New
- **Syntax Highlighting in Code Search**: Added syntax highlighting alongside search match highlights in code search results.
- **Cross-Window Clone Sync**: Cloning a repository (including from standalone Explore windows) now emits a `repositories-changed` event so the main window automatically refreshes its repository list and opens the cloned repo tab.

## Improvements & Fixes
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
