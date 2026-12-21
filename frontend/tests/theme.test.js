import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

function createThemeDom() {
  document.body.innerHTML = `
    <button id="openThemeModalBtn"><span id="themeBtnIcon"></span></button>
    <div id="themeModal">
      <div id="themeGrid"></div>
      <div id="themeActiveSummary"></div>
    </div>
    <div id="toast"></div>
  `;
}

describe('theme', () => {
  beforeEach(() => {
    localStorage.clear();
    document.documentElement.removeAttribute('data-theme');
    document.documentElement.removeAttribute('data-font-theme');
    document.documentElement.style.cssText = '';
    vi.resetModules();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('handles matchMedia with addEventListener, system theme, modal, grid, and zoom', async () => {
    createThemeDom();
    let changeHandler = null;
    const mql = {
      matches: true,
      addEventListener: vi.fn((ev, cb) => {
        if (ev === 'change') changeHandler = cb;
      }),
    };
    window.matchMedia = vi.fn(() => mql);
    window.__TAURI__.core.invoke = vi.fn().mockRejectedValue(new Error('ignore'));

    const { GITHUB_THEMES, appState } = await import('../js/state.js');
    const { el } = await import('../js/dom.js');
    const {
      applyTheme,
      applyZoom,
      closeThemeModal,
      openThemeModal,
      resetZoom,
      zoomIn,
      zoomOut,
    } = await import('../js/theme.js');

    expect(mql.addEventListener).toHaveBeenCalledWith('change', expect.any(Function));

    // Apply system theme when prefers-color-scheme: light is true
    applyTheme('system');
    expect(document.documentElement.dataset.theme).toBe('light');
    expect(el.themeActiveSummary.textContent).toBe('Active: System (GitHub Light)');

    // System scheme changes to dark while appState.theme === 'system'
    mql.matches = false;
    changeHandler();
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(el.themeActiveSummary.textContent).toBe('Active: System (GitHub Dark)');

    // System scheme changes when theme is not 'system' (no-op)
    applyTheme('dracula', { persist: true });
    expect(document.documentElement.dataset.theme).toBe('dracula');
    expect(el.themeActiveSummary.textContent).toBe('Active: Dracula');
    expect(window.__TAURI__.core.invoke).toHaveBeenCalledWith('set_theme', { theme: 'dracula' });
    changeHandler();
    expect(appState.theme).toBe('dracula');

    // Unknown theme falls back to dark
    applyTheme('does-not-exist');
    expect(appState.theme).toBe('dark');
    expect(document.documentElement.dataset.theme).toBe('dark');

    // Non-svg icon branch
    const darkMeta = GITHUB_THEMES.find((t) => t.id === 'dark');
    const origIcon = darkMeta.icon;
    darkMeta.icon = '🌙';
    applyTheme('dark');
    expect(el.themeBtnIcon.textContent).toBe('🌙');
    darkMeta.icon = origIcon;

    // Open modal renders grid and sets open class
    openThemeModal();
    expect(el.themeModal.classList.contains('open')).toBe(true);
    const cards = el.themeGrid.querySelectorAll('.theme-card');
    expect(cards.length).toBe(GITHUB_THEMES.length);

    // Apply theme while modal is open syncs grid selection
    applyTheme('light');
    const lightCard = el.themeGrid.querySelector('[data-theme-id="light"]');
    expect(lightCard.classList.contains('active')).toBe(true);
    expect(lightCard.getAttribute('aria-checked')).toBe('true');

    // Sync grid selection when grid is empty triggers renderThemeGrid
    el.themeGrid.innerHTML = '';
    applyTheme('tokyo-night');
    expect(el.themeGrid.querySelectorAll('.theme-card').length).toBe(GITHUB_THEMES.length);

    // Clicking a card applies theme with persist and shows toast
    const draculaCard = el.themeGrid.querySelector('[data-theme-id="dracula"]');
    draculaCard.click();
    expect(appState.theme).toBe('dracula');
    expect(document.getElementById('toast').textContent).toBe('Theme switched to Dracula');

    closeThemeModal();
    expect(el.themeModal.classList.contains('open')).toBe(false);

    // localStorage error in applyTheme and applyZoom
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('denied');
    });
    expect(() => applyTheme('light')).not.toThrow();
    expect(() => applyZoom(1.2)).not.toThrow();
    vi.restoreAllMocks();

    // Zoom functions
    applyZoom(1.0);
    applyZoom(1.0); // same value in localStorage branch
    zoomIn();
    expect(appState.zoom).toBe(1.1);
    expect(window.__TAURI__.core.invoke).toHaveBeenCalledWith('set_zoom', { zoom: 1.1 });
    expect(document.getElementById('toast').textContent).toBe('Zoom: 110%');

    zoomOut();
    expect(appState.zoom).toBe(1.0);

    applyZoom(1.5, { persist: false, notify: false });
    resetZoom();
    expect(appState.zoom).toBe(1.0);
  });

  it('handles legacy matchMedia.addListener and missing DOM elements', async () => {
    document.body.innerHTML = '';
    const mql = {
      matches: false,
      addListener: vi.fn(),
    };
    window.matchMedia = vi.fn(() => mql);

    const { applyTheme } = await import('../js/theme.js');
    expect(mql.addListener).toHaveBeenCalledWith(expect.any(Function));
    expect(() => applyTheme('system')).not.toThrow();
  });

  it('handles missing window.matchMedia, open modal with null themeGrid, and fallback theme meta', async () => {
    document.body.innerHTML = '<div id="themeModal" class="open"></div>';
    window.matchMedia = vi.fn(() => ({ matches: false }));

    const { GITHUB_THEMES } = await import('../js/state.js');
    const { applyTheme, openThemeModal } = await import('../js/theme.js');
    applyTheme('system');
    expect(document.documentElement.dataset.theme).toBe('dark');
    openThemeModal();
    expect(document.getElementById('themeModal').classList.contains('open')).toBe(true);

    // Exercise resolveEffectiveTheme and getThemeMeta fallback branches when 'dark' is absent
    const saved = GITHUB_THEMES.splice(0);
    GITHUB_THEMES.push(
      { id: 'only-a', name: 'A', icon: '' },
      { id: 'only-b', name: 'B', icon: '' }
    );
    try {
      applyTheme('missing');
      expect(document.documentElement.dataset.theme).toBe('dark');
    } finally {
      GITHUB_THEMES.splice(0, GITHUB_THEMES.length, ...saved);
    }
  });

  it('handles undefined window.matchMedia', async () => {
    document.body.innerHTML = '';
    window.matchMedia = undefined;
    const { applyTheme } = await import('../js/theme.js');
    applyTheme('system');
    expect(document.documentElement.dataset.theme).toBe('dark');
  });

  it('supports popular developer color themes and developer font themes', async () => {
    createThemeDom();
    window.matchMedia = vi.fn(() => ({ matches: false }));

    const { DEV_FONT_THEMES, GITHUB_THEMES, appState } = await import('../js/state.js');
    const { applyFontTheme, applyTheme, getFontThemeMeta } = await import('../js/theme.js');

    const expectedDevThemes = [
      'dracula',
      'tokyo-night',
      'catppuccin-mocha',
      'nord',
      'one-dark-pro',
      'gruvbox-dark',
      'solarized-dark',
      'rose-pine',
      'monokai-pro',
      'ayu-dark',
      'kanagawa',
      'midnight',
      'oled',
      'dusk',
      'night-owl',
      'ayu-mirage',
      'catppuccin-latte',
      'ember',
      'ayu-light',
      'gruvbox-light',
      'night-owl-light',
      'rose-pine-dawn',
      'solarized-light',
      'tokyo-night-light',
    ];
    for (const id of expectedDevThemes) {
      expect(GITHUB_THEMES.some((t) => t.id === id)).toBe(true);
      applyTheme(id);
      expect(appState.theme).toBe(id);
      expect(document.documentElement.dataset.theme).toBe(id);
    }

    const expectedFonts = [
      'system',
      'jetbrains-mono',
      'fira-code',
      'cascadia-code',
      'hack',
      'menlo',
      'source-code-pro',
      'ibm-plex-mono',
      'geist-mono',
    ];
    for (const fontId of expectedFonts) {
      expect(DEV_FONT_THEMES.some((f) => f.id === fontId)).toBe(true);
      applyFontTheme(fontId);
      expect(appState.fontTheme).toBe(fontId);
      expect(document.documentElement.dataset.fontTheme).toBe(fontId);
      expect(localStorage.getItem('git-studio-font-theme')).toBe(fontId);
      expect(document.documentElement.style.getPropertyValue('--font-mono')).toBe(
        getFontThemeMeta(fontId).monoStack
      );
    }

    // Unknown font theme falls back to system
    applyFontTheme('non-existent-font');
    expect(appState.fontTheme).toBe('system');
    expect(document.documentElement.dataset.fontTheme).toBe('system');

    // localStorage error in applyFontTheme does not throw
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('denied');
    });
    expect(() => applyFontTheme('fira-code')).not.toThrow();
  });
});
