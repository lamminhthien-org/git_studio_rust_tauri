---
name: git-studio-qa
description: QA the Git Studio Tauri app menu bar and features; finds menu items with no working handler and records a fix plan.
---
# Git Studio QA

1. Static audit: list ids in `src-tauri/src/menu.rs` (`with_id("...")`) and confirm each has a `case` in `frontend/js/menu-actions.js` (or Rust handling in `handle_menu_event`). Anything reaching `default:` is broken (shows "Menu action: id" toast).
   ```
   grep -o 'with_id(\s*"[a-z-]*"' src-tauri/src/menu.rs | grep -o '"[a-z-]*"' | tr -d '"' | sort -u
   ```
2. Run tests: `npm test` (vitest).
3. Manual: open /Applications/Git Studio.app (or `cd src-tauri && cargo tauri dev`), open a test repo, click every menu in File, Edit, View, Repository, Branch, Help, plus shortcuts. With no repo open, confirm graceful toast, not a crash.
4. Record each failing item (menu, id, expected, actual) in `docs/menu-qa-fix-plan.md` with a fix step.
5. Re-test after fixes; add vitest coverage for any new case.
