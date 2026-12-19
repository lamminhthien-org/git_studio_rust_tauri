import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  FEATURE_FLAGS,
  getFeatureFlags,
  isFeatureEnabled,
  setFeatureEnabled,
} from '../js/feature-flags.js';

describe('feature-flags', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('returns default flag values when storage is empty', () => {
    expect(FEATURE_FLAGS.length).toBeGreaterThan(0);
    expect(getFeatureFlags()).toEqual({ tabs: true });
    expect(isFeatureEnabled('tabs')).toBe(true);
    expect(isFeatureEnabled('nonexistent')).toBe(false);
  });

  it('reads stored boolean flags and ignores non-boolean values', () => {
    localStorage.setItem('git-studio-feature-flags', JSON.stringify({ tabs: false }));
    expect(getFeatureFlags()).toEqual({ tabs: false });
    expect(isFeatureEnabled('tabs')).toBe(false);

    localStorage.setItem('git-studio-feature-flags', JSON.stringify({ tabs: 'invalid' }));
    expect(getFeatureFlags()).toEqual({ tabs: true });
  });

  it('handles non-object JSON and invalid JSON in localStorage', () => {
    localStorage.setItem('git-studio-feature-flags', 'null');
    expect(getFeatureFlags()).toEqual({ tabs: true });

    localStorage.setItem('git-studio-feature-flags', '"string"');
    expect(getFeatureFlags()).toEqual({ tabs: true });

    localStorage.setItem('git-studio-feature-flags', '{broken-json');
    expect(getFeatureFlags()).toEqual({ tabs: true });
  });

  it('persists flag changes and dispatches custom event', () => {
    const listener = vi.fn();
    window.addEventListener('git-studio:feature-flag-changed', listener);

    setFeatureEnabled('tabs', false);

    expect(JSON.parse(localStorage.getItem('git-studio-feature-flags'))).toEqual({ tabs: false });
    expect(listener).toHaveBeenCalledTimes(1);
    expect(listener.mock.calls[0][0].detail).toEqual({ flagId: 'tabs', enabled: false });

    window.removeEventListener('git-studio:feature-flag-changed', listener);
  });

  it('ignores localStorage.setItem errors and handles missing dispatchEvent', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('QuotaExceeded');
    });

    const origDispatch = window.dispatchEvent;
    window.dispatchEvent = null;
    try {
      expect(() => setFeatureEnabled('tabs', true)).not.toThrow();
    } finally {
      window.dispatchEvent = origDispatch;
    }
  });
});
