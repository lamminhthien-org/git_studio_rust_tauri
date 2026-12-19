import { describe, it, expect, vi } from 'vitest';
import { registerRefreshAllGit, triggerRefreshAllGit } from '../js/refresh-bus.js';

describe('refresh-bus', () => {
  it('resolves when no handler is registered and delegates when registered', async () => {
    registerRefreshAllGit(null);
    await expect(triggerRefreshAllGit('a')).resolves.toBeUndefined();

    const handler = vi.fn(async (arg) => `refreshed:${arg}`);
    registerRefreshAllGit(handler);
    await expect(triggerRefreshAllGit('b')).resolves.toBe('refreshed:b');
    expect(handler).toHaveBeenCalledWith('b');

    registerRefreshAllGit(null);
  });
});
