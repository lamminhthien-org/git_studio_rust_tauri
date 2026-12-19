import { describe, it, expect, vi } from 'vitest';

describe('dom', () => {
  it('queries and exports DOM element references', async () => {
    document.body.innerHTML = '<div class="app-shell"><div id="welcomeView"></div></div>';
    vi.resetModules();
    const { el } = await import('../js/dom.js');
    expect(el.appShell).toBeInstanceOf(HTMLElement);
    expect(el.welcomeView).toBeInstanceOf(HTMLElement);
    expect(el.themeModal).toBeNull();
  });
});
