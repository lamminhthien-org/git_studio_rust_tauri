import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  ZOOM_STEP,
  clampZoom,
  confirmDialog,
  debounce,
  escapeHtml,
  invoke,
  openFolderDialog,
  openUrlInBrowser,
  parseRustError,
  runWithToast,
  showToast,
} from '../js/utils.js';

describe('utils', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('exports invoke and ZOOM_STEP', () => {
    expect(typeof invoke).toBe('function');
    expect(ZOOM_STEP).toBe(0.1);
  });

  describe('debounce', () => {
    it('delays invocation and cancels pending timer on repeated calls', () => {
      const fn = vi.fn();
      const debounced = debounce(fn, 100);
      const ctx = { tag: 'ctx' };

      debounced.call(ctx, 'first');
      vi.advanceTimersByTime(50);
      expect(fn).not.toHaveBeenCalled();

      debounced.call(ctx, 'second');
      vi.advanceTimersByTime(99);
      expect(fn).not.toHaveBeenCalled();

      vi.advanceTimersByTime(1);
      expect(fn).toHaveBeenCalledTimes(1);
      expect(fn).toHaveBeenCalledWith('second');
      expect(fn.mock.instances[0]).toBe(ctx);
    });
  });

  describe('openFolderDialog', () => {
    it('calls Tauri dialog.open with directory options', async () => {
      window.__TAURI__.dialog.open.mockResolvedValue('/tmp/repo');
      const result = await openFolderDialog('Select Repo');
      expect(window.__TAURI__.dialog.open).toHaveBeenCalledWith({
        directory: true,
        multiple: false,
        title: 'Select Repo',
      });
      expect(result).toBe('/tmp/repo');
    });
  });

  describe('confirmDialog', () => {
    it('uses Tauri dialog.confirm with default and custom options', async () => {
      window.__TAURI__.dialog.confirm = vi.fn().mockResolvedValue(true);
      const ok = await confirmDialog('Proceed?');
      expect(window.__TAURI__.dialog.confirm).toHaveBeenCalledWith('Proceed?', {
        title: 'Git Studio',
        kind: 'warning',
      });
      expect(ok).toBe(true);

      window.__TAURI__.dialog.confirm.mockResolvedValue(false);
      const custom = await confirmDialog('Delete?', {
        title: 'Confirm',
        kind: 'error',
        okLabel: 'Yes',
        cancelLabel: 'No',
      });
      expect(window.__TAURI__.dialog.confirm).toHaveBeenCalledWith('Delete?', {
        title: 'Confirm',
        kind: 'error',
        okLabel: 'Yes',
        cancelLabel: 'No',
      });
      expect(custom).toBe(false);
    });

    it('falls back to window.confirm when Tauri confirm is unavailable', async () => {
      delete window.__TAURI__.dialog.confirm;
      const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true);
      expect(await confirmDialog('Fallback?')).toBe(true);
      expect(confirmSpy).toHaveBeenCalledWith('Fallback?');
    });
  });

  describe('openUrlInBrowser', () => {
    it('uses Tauri opener.openUrl when available', () => {
      window.__TAURI__.opener.openUrl.mockReturnValue('opened');
      const res = openUrlInBrowser('https://github.com');
      expect(window.__TAURI__.opener.openUrl).toHaveBeenCalledWith('https://github.com');
      expect(res).toBe('opened');
    });

    it('falls back to window.open when opener is unavailable', () => {
      const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null);
      window.__TAURI__.opener = null;
      openUrlInBrowser('https://example.com');
      expect(openSpy).toHaveBeenCalledWith('https://example.com', '_blank');
    });
  });

  describe('escapeHtml', () => {
    it('escapes special HTML characters', () => {
      expect(escapeHtml(`<a href="x" title='y'>&</a>`)).toBe(
        '&lt;a href=&quot;x&quot; title=&#39;y&#39;&gt;&amp;&lt;/a&gt;'
      );
    });

    it('handles falsy values', () => {
      expect(escapeHtml(null)).toBe('');
      expect(escapeHtml(undefined)).toBe('');
      expect(escapeHtml('')).toBe('');
    });
  });

  describe('showToast', () => {
    it('does nothing when #toast element is missing', () => {
      expect(() => showToast('hello')).not.toThrow();
    });

    it('shows toast, resets timer on subsequent call, and hides after 3600ms', () => {
      const toast = document.createElement('div');
      toast.id = 'toast';
      document.body.appendChild(toast);

      showToast('First message');
      expect(toast.textContent).toBe('First message');
      expect(toast.classList.contains('show')).toBe(true);

      vi.advanceTimersByTime(2000);
      showToast('Second message');
      expect(toast.textContent).toBe('Second message');
      expect(toast.classList.contains('show')).toBe(true);

      vi.advanceTimersByTime(2000);
      expect(toast.classList.contains('show')).toBe(true);

      vi.advanceTimersByTime(1600);
      expect(toast.classList.contains('show')).toBe(false);
    });
  });

  describe('parseRustError', () => {
    it('parses JSON string with string message field', () => {
      const parsed = parseRustError(
        JSON.stringify({ message: 'Merge conflict', hasConflicts: true, operation: 'merge' })
      );
      expect(parsed).toEqual({
        message: 'Merge conflict',
        hasConflicts: true,
        operation: 'merge',
      });
    });

    it('falls back when JSON has no string message', () => {
      const raw = JSON.stringify({ code: 42 });
      expect(parseRustError(raw)).toEqual({
        message: raw,
        hasConflicts: false,
        operation: null,
      });
    });

    it('falls back on plain string error', () => {
      expect(parseRustError('plain error')).toEqual({
        message: 'plain error',
        hasConflicts: false,
        operation: null,
      });
    });

    it('extracts message from Error object', () => {
      expect(parseRustError(new Error('boom'))).toEqual({
        message: 'boom',
        hasConflicts: false,
        operation: null,
      });
    });

    it('stringifies non-string, non-Error values', () => {
      expect(parseRustError(404)).toEqual({
        message: '404',
        hasConflicts: false,
        operation: null,
      });
      expect(parseRustError(null)).toEqual({
        message: 'null',
        hasConflicts: false,
        operation: null,
      });
    });
  });

  describe('clampZoom', () => {
    it('returns 1.0 for non-finite values', () => {
      expect(clampZoom(NaN)).toBe(1.0);
      expect(clampZoom(Infinity)).toBe(1.0);
      expect(clampZoom('not-a-number')).toBe(1.0);
    });

    it('clamps to [0.5, 2.5] and rounds to 2 decimals', () => {
      expect(clampZoom(0.1)).toBe(0.5);
      expect(clampZoom(5.0)).toBe(2.5);
      expect(clampZoom(1.236)).toBe(1.24);
    });
  });

  describe('runWithToast', () => {
    it('returns resolved value on success', async () => {
      const result = await runWithToast(async () => 'ok', 'Failed');
      expect(result).toBe('ok');
    });

    it('shows toast with parsed error message on failure', async () => {
      const toast = document.createElement('div');
      toast.id = 'toast';
      document.body.appendChild(toast);

      const result = await runWithToast(async () => {
        throw new Error('kaboom');
      }, 'Operation failed');
      expect(result).toBeUndefined();
      expect(toast.textContent).toBe('Operation failed: kaboom');
    });
  });
});
