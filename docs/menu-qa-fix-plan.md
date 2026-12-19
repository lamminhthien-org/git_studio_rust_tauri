# Menu QA findings & fix plan
Method: static audit of menu ids in `src-tauri/src/menu.rs` vs `case` handlers in `frontend/js/menu-actions.js` (GUI click-through not automated; verify manually with the QA skill).

## Broken (fall to default -> toast "Menu action: <id>")
| Menu id | Menu | Fix |
|---|---|---|
| update-from-main | Branch | Call existing merge/pull backend with default branch (main/master) into current; toast result |
| compare-to-branch | Branch | Open branch picker, then show diff/compare view (or GitHub compare URL fallback) |
| merge-into-current-branch | Branch | Branch picker modal -> invoke git merge command; handle conflicts |
| show-user-guides | Help | openUrlInBrowser to docs/README URL |
| report-issue | Help | openUrlInBrowser to project issues URL |
| contact-github-support | Help | openUrlInBrowser https://support.github.com/contact |

## Weak / verify
- new-worktree only switches to Worktrees tab; should open the create-worktree form.
- toggle-devtools handled in Rust only (also emits toast via default) -> add no-op case.
- Menu items acting on repo should be no-ops with a toast when no repo is open.

## Steps
1. Add cases in menu-actions.js for the 6 ids (+ devtools no-op).
2. Add branch-picker UI reuse for compare/merge.
3. Add vitest tests in frontend/tests asserting no id hits default.
4. Add a test that parses menu.rs ids and checks each has a case (prevents regressions).
5. Re-run QA skill against built app.
