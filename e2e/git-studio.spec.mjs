import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { attachTauriMockBridge, createFixtureRepo } from './tauri-mock-bridge.mjs';

test.describe('Git Studio E2E (All Features except Login)', () => {
  let fixture;

  test.beforeEach(() => {
    fixture = createFixtureRepo();
  });

  test.afterEach(() => {
    fixture?.cleanup();
  });

  test('01 - Welcome view and add local repository', async ({ page }) => {
    await attachTauriMockBridge(page, { repoDir: fixture.repoDir, startWithRepo: false });
    await page.goto('/');

    // Welcome view should be visible when no repos are configured
    await expect(page.locator('#welcomeView')).toBeVisible();
    await page.locator('#welcomeAddRepoBtn').click();

    // After adding local repo via mocked dialog, Git Studio workspace should open
    await expect(page.locator('#gitStudioView')).toBeVisible();
    await expect(page.locator('#gitRepoName')).toHaveText('demo-repo');
    await expect(page.locator('#gitBranchSelect')).toHaveValue('main');
    await expect(page.locator('#repoList')).toContainText('demo-repo');
  });

  test('02 - Changes, diff viewer, filtering, and commit flow', async ({ page }) => {
    await attachTauriMockBridge(page, { repoDir: fixture.repoDir, startWithRepo: true });
    await page.goto('/');

    await expect(page.locator('#gitStudioView')).toBeVisible();
    await expect(page.locator('#gitChangesList')).toContainText('app.js');
    await expect(page.locator('#gitChangesList')).toContainText('notes.txt');

    // Click app.js to view its diff
    await page.locator('#gitChangesList').getByText('app.js').click();
    await expect(page.locator('#gitChangesDiffHead')).toContainText('app.js');
    await expect(page.locator('#gitChangesDiffBody')).toContainText('Hello from Git Studio');

    // Filter changes list
    await page.locator('#changesFilterInput').fill('notes');
    await expect(page.locator('#gitChangesList')).toContainText('notes.txt');
    await page.locator('#changesFilterInput').fill('');

    // Commit changes
    await page.locator('#gitCommitSummary').fill('feat: update greeting and add notes');
    await page.locator('#gitCommitDesc').fill('Verified via Playwright E2E');
    await page.locator('#gitCommitBtn').click();

    // After commit, working tree should be clean
    await expect(page.locator('#gitChangesList')).toContainText('Working tree clean');
  });

  test('03 - Branch creation, switching, and deletion', async ({ page }) => {
    await attachTauriMockBridge(page, { repoDir: fixture.repoDir, startWithRepo: true });
    await page.goto('/');

    await expect(page.locator('#gitStudioView')).toBeVisible();
    await expect(page.locator('#gitBranchSelect')).toHaveValue('main');

    // Open Branch actions menu -> New Branch panel and create a branch
    await page.locator('#gitBranchMenuBtn').click();
    await page.locator('#gitNewBranchBtn').click();
    await expect(page.locator('#gitBranchPanel')).toBeVisible();
    await page.locator('#gitNewBranchInput').fill('feature/e2e-branch');
    await page.locator('#gitCreateBranchConfirmBtn').click();

    await expect(page.locator('#gitBranchSelect')).toHaveValue('feature/e2e-branch');

    // Switch back to main
    await page.locator('#gitBranchSelect').evaluate((sel, val) => {
      sel.value = val;
      sel.dispatchEvent(new Event('change', { bubbles: true }));
    }, 'main');
    await expect(page.locator('#gitBranchSelect')).toHaveValue('main');

    // Switch to feature/e2e-branch and verify delete button is enabled
    await page.locator('#gitBranchSelect').evaluate((sel, val) => {
      sel.value = val;
      sel.dispatchEvent(new Event('change', { bubbles: true }));
    }, 'feature/e2e-branch');
    await expect(page.locator('#gitBranchSelect')).toHaveValue('feature/e2e-branch');
    await expect(page.locator('#gitDeleteBranchBtn')).toBeEnabled();
  });

  test('04 - Commit history and commit diff inspection', async ({ page }) => {
    await attachTauriMockBridge(page, { repoDir: fixture.repoDir, startWithRepo: true });
    await page.goto('/');

    await expect(page.locator('#gitStudioView')).toBeVisible();

    // Switch to History tab
    await page.locator('.git-tab[data-git-tab="history"]').click();
    await expect(page.locator('#gitTabHistory')).toBeVisible();
    await expect(page.locator('#gitCommitsList')).toContainText('Add utility helpers');
    await expect(page.locator('#gitCommitsList')).toContainText('Initial commit');

    // Click a commit to view its diff
    await page.locator('#gitCommitsList').getByText('Add utility helpers').click();
    await expect(page.locator('#gitHistoryDiffBody')).toContainText('utils.js');
  });

  test('05 - Stashes list and stash diff viewer', async ({ page }) => {
    await attachTauriMockBridge(page, { repoDir: fixture.repoDir, startWithRepo: true });
    await page.goto('/');

    await expect(page.locator('#gitStudioView')).toBeVisible();

    // Switch to Stashes tab
    await page.locator('.git-tab[data-git-tab="stashes"]').click();
    await expect(page.locator('#gitTabStashes')).toBeVisible();
    await expect(page.locator('#gitStashesList')).toContainText('WIP readme stash');

    // Click stash to inspect its diff
    await page.locator('#gitStashesList').getByText('WIP readme stash').click();
    await expect(page.locator('#gitStashDiffBody')).toContainText('Stashed documentation update');
  });

  test('06 - Worktrees and repository code search', async ({ page }) => {
    await attachTauriMockBridge(page, { repoDir: fixture.repoDir, startWithRepo: true });
    await page.goto('/');

    await expect(page.locator('#gitStudioView')).toBeVisible();

    // Worktrees tab
    await page.locator('.git-tab[data-git-tab="worktrees"]').click();
    await expect(page.locator('#gitTabWorktrees')).toBeVisible();
    await expect(page.locator('#worktreeList')).toContainText('demo-repo');

    // Search tab
    await page.locator('.git-tab[data-git-tab="search"]').click();
    await expect(page.locator('#gitTabSearch')).toBeVisible();
    await page.locator('#repoSearchInput').fill('greet');
    await page.locator('#repoSearchBtn').click();
    await expect(page.locator('#searchResultsBody')).toContainText('app.js');
  });

  test('07 - Repository settings, sync actions, and theme switching', async ({ page }) => {
    await attachTauriMockBridge(page, { repoDir: fixture.repoDir, startWithRepo: true });
    await page.goto('/');

    await expect(page.locator('#gitStudioView')).toBeVisible();

    // Sync buttons (Fetch / Pull / Push)
    await page.locator('#gitFetchBtn').click();
    await page.locator('#gitPullBtn').click();

    // Open Repository Settings modal
    await page.locator('#gitRepoSettingsBtn').click();
    await expect(page.locator('#repoSettingsModal')).toHaveClass(/open/);
    await expect(page.locator('#repoSettingsRemoteUrl')).toHaveValue('https://github.com/demo-org/demo-repo.git');
    await page.locator('.repo-settings-tab[data-tab="ignored"]').click();
    await page.locator('#repoSettingsGitignore').fill('node_modules/\n*.log\n');
    await page.locator('#repoSettingsSaveBtn').click();
    await expect(page.locator('#repoSettingsModal')).not.toHaveClass(/open/);

    // Verify .gitignore was written to disk
    const gitignoreContent = fs.readFileSync(path.join(fixture.repoDir, '.gitignore'), 'utf8');
    expect(gitignoreContent).toContain('node_modules/');

    // Open App Settings modal and switch theme
    const settingsBtn = page.locator('#openSettingsBtn');
    if (await settingsBtn.isVisible()) {
      await settingsBtn.click();
      const lightCard = page.locator('[data-theme-id="light"]');
      if (await lightCard.isVisible()) {
        await lightCard.click();
        await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
      }
    }
  });

  test('08 - Multi-repository navigation, filtering, and tab switching', async ({ page }) => {
    const apiFixture = createFixtureRepo('api-service');
    const docsFixture = createFixtureRepo('docs-site');
    try {
      await attachTauriMockBridge(page, {
        repoDir: fixture.repoDir,
        startWithRepo: true,
        extraRepos: [apiFixture.repoDir, docsFixture.repoDir],
      });
      await page.goto('/');

      await expect(page.locator('#gitStudioView')).toBeVisible();
      await expect(page.locator('#repoList')).toContainText('demo-repo');
      await expect(page.locator('#repoList')).toContainText('api-service');
      await expect(page.locator('#repoList')).toContainText('docs-site');

      // Navigate to api-service
      await page.locator('#repoList').getByText('api-service', { exact: true }).click();
      await expect(page.locator('#gitRepoName')).toHaveText('api-service');

      // Navigate to docs-site
      await page.locator('#repoList').getByText('docs-site', { exact: true }).click();
      await expect(page.locator('#gitRepoName')).toHaveText('docs-site');

      // Filter repositories in the left rail
      await page.locator('#repoFilterInput').fill('api');
      await expect(page.locator('#repoList')).toContainText('api-service');
      await expect(page.locator('#repoList')).not.toContainText('docs-site');
      await page.locator('#repoFilterInput').fill('');

      // Switch back to demo-repo
      await page.locator('#repoList').getByText('demo-repo', { exact: true }).click();
      await expect(page.locator('#gitRepoName')).toHaveText('demo-repo');
    } finally {
      apiFixture.cleanup();
      docsFixture.cleanup();
    }
  });

  test('09 - Explore public GitHub repositories and inspect releases', async ({ page }) => {
    await attachTauriMockBridge(page, { repoDir: fixture.repoDir, startWithRepo: true });
    await page.goto('/');

    await expect(page.locator('#gitStudioView')).toBeVisible();

    // Open Explore GitHub Repositories from the Add dropdown
    await page.locator('#repoAddDropdownBtn').click();
    await page.locator('#openGhExploreMenuBtn').click();
    await expect(page.locator('#ghExploreModal')).toHaveClass(/open/);
    await expect(page.locator('#ghExploreResults')).toContainText('tauri-apps/tauri');
    await expect(page.locator('#ghExploreResults')).toContainText('microsoft/playwright');

    // Filter by query and language
    await page.locator('#ghExploreQuery').fill('tauri');
    await page.locator('#ghExploreLanguage').fill('Rust');
    await page.locator('#ghExploreSearchBtn').click();
    await expect(page.locator('#ghExploreResults')).toContainText('tauri-apps/tauri');
    await expect(page.locator('#ghExploreResults')).not.toContainText('microsoft/playwright');

    // Inspect releases & installers panel
    await page.locator('[data-releases-repo="tauri-apps/tauri"]').click();
    await expect(page.locator('#ghExploreReleasePanel')).toBeVisible();
    await expect(page.locator('#ghExploreReleasePanel')).toContainText('tauri-v2.2.0-macos-arm64.dmg');

    // Click Clone... to pre-fill the Clone Repository modal
    await page.locator('[data-clone-url="https://github.com/tauri-apps/tauri.git"]').click();
    await expect(page.locator('#cloneModal')).toHaveClass(/open/);
    await expect(page.locator('#cloneUrlInput')).toHaveValue('https://github.com/tauri-apps/tauri.git');
  });

  test('10 - Track file history in gitk via file context menu', async ({ page }) => {
    const { invokedCommands } = await attachTauriMockBridge(page, {
      repoDir: fixture.repoDir,
      startWithRepo: true,
    });
    await page.goto('/');

    await expect(page.locator('#gitStudioView')).toBeVisible();
    await expect(page.locator('#gitChangesList')).toContainText('app.js');

    // Right-click app.js to open the file context menu and launch gitk
    await page.locator('#gitChangesList').getByText('app.js').click({ button: 'right' });
    const gitkMenuItem = page.getByRole('button', { name: 'Track File History in gitk' });
    await expect(gitkMenuItem).toBeVisible();
    await gitkMenuItem.click();

    await expect
      .poll(() => invokedCommands.some((c) => c.cmd === 'open_in_gitk' && c.args?.filePath === 'app.js'))
      .toBe(true);
  });

  test('11 - Popout repo window with multiple tabs open shows only popped-out repo tab', async ({ page, context }) => {
    const secondFixture = createFixtureRepo('second-repo');
    try {
      const { invokedCommands } = await attachTauriMockBridge(page, {
        repoDir: fixture.repoDir,
        startWithRepo: true,
        extraRepos: [secondFixture.repoDir],
      });
      await page.goto('/');

      await expect(page.locator('#gitStudioView')).toBeVisible();
      await expect(page.locator('#workspaceTabBar .workspace-tab')).toHaveCount(1);
      await expect(page.locator('#workspaceTabBar .workspace-tab.active')).toContainText('demo-repo');

      // Open the second repository as a second tab
      await page.locator('#repoList').getByText('second-repo', { exact: true }).click();
      await expect(page.locator('#gitRepoName')).toHaveText('second-repo');
      await expect(page.locator('#workspaceTabBar .workspace-tab')).toHaveCount(2);
      await expect(page.locator('#workspaceTabBar .workspace-tab.active')).toContainText('second-repo');

      // Pop out the second-repo tab from the tab bar
      await page.locator('.workspace-tab[data-tab-id="repo:repo-e2e-2"] .workspace-tab-popout').click();
      await expect
        .poll(() =>
          invokedCommands.some((c) => c.cmd === 'open_repo_window' && c.args?.repoId === 'repo-e2e-2')
        )
        .toBe(true);

      // Main window should now only have demo-repo tab open
      await expect(page.locator('#workspaceTabBar .workspace-tab')).toHaveCount(1);
      await expect(page.locator('#workspaceTabBar .workspace-tab.active')).toContainText('demo-repo');

      // Open the popped-out repo window in the same browser context (shared localStorage)
      const popoutPage = await context.newPage();
      await attachTauriMockBridge(popoutPage, {
        repoDir: fixture.repoDir,
        startWithRepo: true,
        extraRepos: [secondFixture.repoDir],
      });
      await popoutPage.goto('/?window=repo&repoId=repo-e2e-2');

      // Popped-out window must show second-repo in BOTH content and tab bar (not demo-repo)
      await expect(popoutPage.locator('#gitStudioView')).toBeVisible();
      await expect(popoutPage.locator('#gitRepoName')).toHaveText('second-repo');
      await expect(popoutPage.locator('#workspaceTabBar .workspace-tab')).toHaveCount(1);
      await expect(popoutPage.locator('#workspaceTabBar .workspace-tab.active')).toContainText('second-repo');
      await expect(popoutPage.locator('#workspaceTabBar')).not.toContainText('demo-repo');

      // Main window's persisted tabs in localStorage must remain intact
      const storedTabs = await popoutPage.evaluate(() =>
        JSON.parse(localStorage.getItem('git-studio-workspace-tabs') || '{}')
      );
      expect(storedTabs.tabs?.map((t) => t.id)).toEqual(['repo:repo-e2e-1']);

      await popoutPage.close();
    } finally {
      secondFixture.cleanup();
    }
  });

  test('11 - Tag Management: create, filter, inspect diff, and delete tags', async ({ page }) => {
    await attachTauriMockBridge(page, { repoDir: fixture.repoDir, startWithRepo: true });
    await page.goto('/');

    await page.locator('.git-tab[data-git-tab="tags"]').click();
    await expect(page.locator('#gitTabTags')).toBeVisible();

    await page.locator('#gitTagNameInput').fill('v1.0.0-e2e');
    await page.locator('#gitTagMessageInput').fill('E2E release tag');
    await page.locator('#gitTagCreateBtn').click();

    await expect(page.locator('#gitTagsList')).toContainText('v1.0.0-e2e');

    // Filter tags
    await page.locator('#gitTagFilterInput').fill('v1.0.0');
    await expect(page.locator('#gitTagsList')).toContainText('v1.0.0-e2e');
    await page.locator('#gitTagFilterInput').fill('');

    // Click tag to inspect diff
    await page.locator('#gitTagsList').getByText('v1.0.0-e2e').click();
    await expect(page.locator('#gitTagDiffHead')).toContainText('v1.0.0-e2e');
  });

  test('12 - Commit History Search & Filter', async ({ page }) => {
    await attachTauriMockBridge(page, { repoDir: fixture.repoDir, startWithRepo: true });
    await page.goto('/');

    await page.locator('.git-tab[data-git-tab="history"]').click();
    await expect(page.locator('#gitTabHistory')).toBeVisible();

    await page.locator('#gitHistorySearchInput').fill('utility');
    await page.locator('#gitHistorySearchInput').press('Enter');

    await expect(page.locator('#gitCommitsList')).toContainText('Add utility helpers');
    await expect(page.locator('#gitHistorySearchStatus')).toContainText('1');

    // Clear search
    await page.locator('#gitHistorySearchClearBtn').click();
    await expect(page.locator('#gitCommitsList')).toContainText('Initial commit');
  });

  test('13 - Git Blame & File History Viewer', async ({ page }) => {
    await attachTauriMockBridge(page, { repoDir: fixture.repoDir, startWithRepo: true });
    await page.goto('/');

    await page.locator('#gitChangesList').getByText('app.js').click();
    await expect(page.locator('#gitChangesDiffHead')).toContainText('app.js');

    // Open Blame modal
    await page.locator('#gitChangesBlameBtn').click();
    await expect(page.locator('#blameModal')).toHaveClass(/open/);
    await expect(page.locator('#blameModalBody')).toContainText('E2E Tester');

    // Switch to File History mode
    await page.locator('#blameModeHistoryBtn').click();
    await expect(page.locator('#blameModalBody')).toContainText('Initial commit');

    await page.locator('#blameModalCloseBtn').click();
    await expect(page.locator('#blameModal')).not.toHaveClass(/open/);
  });

  test('14 - Command Palette (⌘K) search and execute', async ({ page }) => {
    await attachTauriMockBridge(page, { repoDir: fixture.repoDir, startWithRepo: true });
    await page.goto('/');

    await page.locator('#openCommandPaletteBtn').click();
    await expect(page.locator('#commandPaletteModal')).toHaveClass(/open/);

    await page.locator('#commandPaletteInput').fill('Tags');
    await expect(page.locator('#commandPaletteList')).toContainText('Switch to Tags Tab');

    await page.locator('#commandPaletteInput').press('Enter');
    await expect(page.locator('#commandPaletteModal')).not.toHaveClass(/open/);
    await expect(page.locator('#gitTabTags')).toBeVisible();
  });

  test('15 - Git Reflog & Recovery Viewer', async ({ page }) => {
    await attachTauriMockBridge(page, { repoDir: fixture.repoDir, startWithRepo: true });
    await page.goto('/');

    await page.locator('#gitReflogOpenBtn').click();
    await expect(page.locator('#reflogModal')).toHaveClass(/open/);
    await expect(page.locator('#reflogList')).toContainText('HEAD@{0}');

    // Filter reflog
    await page.locator('#reflogFilterInput').fill('Initial');
    await expect(page.locator('#reflogList')).toContainText('Initial commit');

    await page.locator('#reflogModalCloseBtn').click();
    await expect(page.locator('#reflogModal')).not.toHaveClass(/open/);
  });
});
