import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const mockInvoke = vi.fn();
const mockParseRustError = vi.fn((err) => ({ message: err?.message || String(err) }));
const mockShowToast = vi.fn();

vi.mock('../js/utils.js', () => ({
  invoke: (...args) => mockInvoke(...args),
  parseRustError: (...args) => mockParseRustError(...args),
  showToast: (...args) => mockShowToast(...args),
}));

describe('updater.js', () => {
  beforeEach(() => {
    vi.resetModules();
    document.body.innerHTML = '';
    mockInvoke.mockReset();
    mockShowToast.mockReset();
    mockParseRustError.mockClear();
    window.__TAURI__ = {
      core: { invoke: vi.fn() },
      event: { listen: vi.fn(async () => () => {}) },
    };
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('checkForUpdates handles up-to-date, error, silent mode, and re-entrancy', async () => {
    const { checkForUpdates } = await import('../js/updater.js');

    // Up to date (non-silent) with version
    let resolveCheck;
    mockInvoke.mockReturnValueOnce(new Promise((r) => { resolveCheck = r; }));
    const p1 = checkForUpdates({ silent: false });
    const modal = document.getElementById('appUpdaterModal');
    expect(modal.classList.contains('open')).toBe(true);
    expect(modal.textContent).toContain('Checking GitHub Releases');

    // Re-entrant call while checking -> ignored
    await checkForUpdates({ silent: false });
    expect(mockInvoke).toHaveBeenCalledTimes(1);

    // Close button during checking
    modal.querySelector('#updaterLaterBtn').click();
    expect(modal.classList.contains('open')).toBe(false);

    resolveCheck({ available: false, currentVersion: '1.2.3' });
    await p1;
    expect(modal.textContent).toContain("You're up to date!");
    expect(modal.textContent).toContain('v1.2.3');

    // OK button closes modal
    modal.classList.add('open');
    modal.querySelector('#updaterOkBtn').click();
    expect(modal.classList.contains('open')).toBe(false);

    // Check Again button triggers checkForUpdates; return without version
    mockInvoke.mockResolvedValueOnce({ available: false });
    modal.querySelector('#updaterCheckAgainBtn').click();
    await vi.waitFor(() => expect(mockInvoke).toHaveBeenCalledTimes(2));

    // Silent up-to-date does not open modal
    modal.classList.remove('open');
    mockInvoke.mockResolvedValueOnce({ available: false, currentVersion: '1.2.3' });
    await checkForUpdates({ silent: true });
    expect(modal.classList.contains('open')).toBe(false);

    // Error non-silent
    mockInvoke.mockRejectedValueOnce(new Error('network down'));
    await checkForUpdates();
    expect(modal.textContent).toContain('Update check failed');
    expect(modal.textContent).toContain('network down');

    // Dismiss error
    modal.querySelector('#updaterDismissBtn').click();
    expect(modal.classList.contains('open')).toBe(false);

    // Retry from error -> empty message hits 'Unknown error' fallback
    mockParseRustError.mockReturnValueOnce({ message: '' });
    mockInvoke.mockRejectedValueOnce(new Error(''));
    modal.querySelector('#updaterRetryBtn').click();
    await vi.waitFor(() => expect(modal.textContent).toContain('Unknown error'));

    // Silent error -> ignored
    mockInvoke.mockRejectedValueOnce(new Error('silent fail'));
    await checkForUpdates({ silent: true });
  });

  it('handles available update, download progress events, install, relaunch, and modal close guards', async () => {
    let progressCb = null;
    window.__TAURI__.event.listen = vi.fn(async (_evt, cb) => {
      progressCb = cb;
      return () => {};
    });

    const { checkForUpdates, openUpdaterModal, startDownloadAndInstall } = await import('../js/updater.js');

    // Available with release notes
    mockInvoke.mockResolvedValueOnce({
      available: true,
      currentVersion: '1.0.0',
      version: '2.0.0',
      body: 'Fixes & <improvements>',
    });
    await checkForUpdates({ silent: true });
    const modal = document.getElementById('appUpdaterModal');
    expect(modal.classList.contains('open')).toBe(true);
    expect(modal.textContent).toContain('v2.0.0');
    expect(modal.textContent).toContain('Fixes & <improvements>');

    // Header close button closes modal when not downloading
    modal.querySelector('#updaterCloseBtn').click();
    expect(modal.classList.contains('open')).toBe(false);

    // Reopen and backdrop click closes modal when not downloading
    openUpdaterModal({ autoCheck: false });
    modal.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(modal.classList.contains('open')).toBe(false);

    // openUpdaterModal with autoCheck: false when update is available
    openUpdaterModal({ autoCheck: false });
    expect(modal.classList.contains('open')).toBe(true);

    // Later button closes modal
    modal.querySelector('#updaterLaterBtn').click();
    expect(modal.classList.contains('open')).toBe(false);

    // Reopen and click Download & Update
    openUpdaterModal({ autoCheck: false });
    let resolveDownload;
    mockInvoke.mockReturnValueOnce(new Promise((r) => { resolveDownload = r; }));
    modal.querySelector('#updaterDownloadBtn').click();

    await vi.waitFor(() => expect(progressCb).toBeTypeOf('function'));

    // While downloading: backdrop click, close btn, openUpdaterModal, startDownloadAndInstall, checkForUpdates are guarded
    modal.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    modal.querySelector('#updaterCloseBtn').click();
    expect(modal.classList.contains('open')).toBe(true);
    openUpdaterModal({ autoCheck: true });
    await startDownloadAndInstall();
    await checkForUpdates({ silent: false });

    // Progress events: downloading with percent & bytes (B, KB, MB, GB), downloading without percent, installing, unknown, installed
    progressCb({ payload: { status: 'downloading', downloaded: 512, total: 2048, percent: 25 } });
    expect(modal.textContent).toContain('512 B / 2.0 KB');

    progressCb({ payload: { status: 'downloading', downloaded: 1024 * 1024 * 2, total: 0 } });
    expect(modal.textContent).toContain('2.0 MB');

    progressCb({ payload: { status: 'downloading', downloaded: 1024 ** 3 * 2, total: -5, percent: 50 } });
    expect(modal.textContent).toContain('2.0 GB / 0 B');

    progressCb({ payload: { status: 'downloading' } });
    expect(modal.textContent).toContain('0 B');

    progressCb({ payload: { status: 'installing' } });
    expect(modal.textContent).toContain('Installing Update');

    progressCb({});
    progressCb({ payload: { status: 'other' } });

    progressCb({ payload: { status: 'installed' } });
    expect(modal.textContent).toContain('Update installed!');

    resolveDownload();
    await Promise.resolve();
    await Promise.resolve();

    // Restart Now invokes relaunch_app
    mockInvoke.mockResolvedValueOnce(undefined);
    modal.querySelector('#updaterRestartBtn').click();
    expect(mockInvoke).toHaveBeenCalledWith('relaunch_app');

    // Later closes modal
    modal.querySelector('#updaterLaterBtn').click();
    expect(modal.classList.contains('open')).toBe(false);

    // openUpdaterModal when already installed shows installed state
    openUpdaterModal();
    expect(modal.textContent).toContain('Update installed!');
  });

  it('handles download error, missing/throwing listener, openUpdaterModal autoCheck, and initAutoUpdater', async () => {
    const { startDownloadAndInstall, openUpdaterModal } = await import('../js/updater.js');

    // Missing listen function (before progressUnlisten is set -> hits line 175)
    window.__TAURI__ = {};
    mockInvoke.mockRejectedValueOnce(new Error('fail no listen'));
    await startDownloadAndInstall();

    // Throwing listen function
    window.__TAURI__ = { event: { listen: vi.fn().mockRejectedValueOnce(new Error('no tauri')) } };
    mockInvoke.mockRejectedValueOnce(new Error('fail throw listen'));
    await startDownloadAndInstall();

    // Download fails (sets up listener; second call hits progressUnlisten early return)
    window.__TAURI__.event.listen = vi.fn(async () => () => {});
    mockInvoke.mockRejectedValueOnce(new Error('download boom'));
    await startDownloadAndInstall();
    expect(mockShowToast).toHaveBeenCalledWith('Update failed: download boom');

    // Remove closeBtn to cover if (closeBtn) false branch, then retry download (hits if (progressUnlisten) return)
    document.getElementById('updaterCloseBtn').remove();
    mockInvoke.mockRejectedValueOnce(new Error('download boom 2'));
    await startDownloadAndInstall();

    // openUpdaterModal with autoCheck: true and autoCheck: false (no update info)
    mockInvoke.mockResolvedValueOnce({ available: true, currentVersion: '1.0.0', version: '1.1.0' });
    openUpdaterModal({ autoCheck: true });
    await vi.waitFor(() => expect(mockInvoke).toHaveBeenCalledWith('check_for_update'));

    // Re-import for clean state to test openUpdaterModal({ autoCheck: false }) with no currentUpdateInfo
    vi.resetModules();
    document.body.innerHTML = '';
    const mod2 = await import('../js/updater.js');
    mockInvoke.mockResolvedValueOnce({ available: false, currentVersion: '1.0.0' });
    mod2.openUpdaterModal({ autoCheck: false });
    await vi.waitFor(() => expect(mockInvoke).toHaveBeenCalledWith('check_for_update'));

    // initAutoUpdater schedules silent check after 3000ms
    vi.useFakeTimers();
    mockInvoke.mockResolvedValueOnce({ available: false, currentVersion: '1.0.0' });
    mod2.initAutoUpdater();
    vi.advanceTimersByTime(3000);
    expect(mockInvoke).toHaveBeenCalledWith('check_for_update');
  });
});
