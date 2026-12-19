import { describe, it, expect, vi, beforeEach } from 'vitest';

describe('state', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.resetModules();
  });

  it('initializes appState with default theme and zoom when localStorage is empty', async () => {
    const { appState, gitState, GITHUB_THEMES, getActiveRepo, getAccountById } = await import(
      '../js/state.js'
    );
    expect(appState.theme).toBe('dark');
    expect(appState.zoom).toBe(1.0);
    expect(GITHUB_THEMES.length).toBeGreaterThan(0);
    expect(gitState.activeTab).toBe('changes');
    expect(getActiveRepo()).toBeNull();
    expect(getAccountById(null)).toBeNull();
    expect(getAccountById('missing')).toBeNull();
  });

  it('initializes appState from localStorage and looks up active repo and accounts', async () => {
    localStorage.setItem('git-studio-theme', 'dracula');
    localStorage.setItem('git-studio-zoom', '1.5');

    const { appState, getActiveRepo, getAccountById } = await import('../js/state.js');
    expect(appState.theme).toBe('dracula');
    expect(appState.zoom).toBe(1.5);

    appState.repositories = [{ id: 'r1', name: 'repo1' }, { id: 'r2', name: 'repo2' }];
    appState.activeRepoId = 'r2';
    expect(getActiveRepo()).toEqual({ id: 'r2', name: 'repo2' });

    appState.activeRepoId = 'unknown';
    expect(getActiveRepo()).toBeNull();

    appState.accounts = [{ id: 'a1', login: 'alice' }];
    expect(getAccountById('a1')).toEqual({ id: 'a1', login: 'alice' });
    expect(getAccountById('a2')).toBeNull();
  });
});
