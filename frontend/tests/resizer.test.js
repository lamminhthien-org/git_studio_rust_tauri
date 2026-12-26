import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  COLUMN_CONFIGS,
  COLUMN_WIDTHS_STORAGE_KEY,
  applyColumnWidth,
  clampWidth,
  initColumnResizers,
  loadColumnWidths,
  resetColumnWidth,
  saveColumnWidths,
} from '../js/resizer.js';

function createLayoutDom() {
  document.body.innerHTML = `
    <div class="app-shell">
      <aside class="repo-rail"></aside>
      <div class="col-resizer col-resizer-rail" data-resizer="repo-rail" role="separator" tabindex="0">
        <span class="col-resizer-grip"></span>
      </div>
      <main class="main-area">
        <div id="gitTabChanges" class="git-workspace">
          <div class="git-sidebar"></div>
          <div class="col-resizer col-resizer-workspace" data-resizer="git-sidebar" role="separator" tabindex="0">
            <span class="col-resizer-grip"></span>
          </div>
          <div class="git-diff-pane"></div>
        </div>
      </main>
    </div>
  `;
}

describe('resizer', () => {
  beforeEach(() => {
    localStorage.clear();
    document.documentElement.style.removeProperty('--repo-rail-width');
    document.documentElement.style.removeProperty('--git-sidebar-width');
    document.body.classList.remove('is-resizing-columns');
    document.body.innerHTML = '';
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('clamps widths to min/max bounds and handles non-finite inputs', () => {
    expect(clampWidth(100, 180, 480)).toBe(180);
    expect(clampWidth(600, 180, 480)).toBe(480);
    expect(clampWidth(299.6, 180, 480)).toBe(300);
    expect(clampWidth(Number.NaN, 180, 480)).toBe(180);
  });

  it('persists and loads clamped column widths from localStorage', () => {
    saveColumnWidths({ 'repo-rail': 310, 'git-sidebar': 420 });
    expect(loadColumnWidths()).toEqual({
      'repo-rail': 310,
      'git-sidebar': 420,
    });

    // Out-of-range values in localStorage are clamped on load
    localStorage.setItem(
      COLUMN_WIDTHS_STORAGE_KEY,
      JSON.stringify({ repoRail: 50, gitSidebar: 9999 })
    );
    expect(loadColumnWidths()).toEqual({
      'repo-rail': COLUMN_CONFIGS['repo-rail'].minWidth,
      'git-sidebar': COLUMN_CONFIGS['git-sidebar'].maxWidth,
    });

    // Malformed JSON returns empty object safely
    localStorage.setItem(COLUMN_WIDTHS_STORAGE_KEY, '{bad-json');
    expect(loadColumnWidths()).toEqual({});
  });

  it('restores saved widths on initColumnResizers', () => {
    createLayoutDom();
    saveColumnWidths({ 'repo-rail': 320, 'git-sidebar': 410 });

    const count = initColumnResizers();
    expect(count).toBe(2);
    expect(document.documentElement.style.getPropertyValue('--repo-rail-width')).toBe('320px');
    expect(document.documentElement.style.getPropertyValue('--git-sidebar-width')).toBe('410px');
  });

  it('falls back to CSS variable and stored/default width when sibling rect width is 0', () => {
    createLayoutDom();
    const handle = document.querySelector('[data-resizer="repo-rail"]');
    const rail = document.querySelector('.repo-rail');
    vi.spyOn(rail, 'getBoundingClientRect').mockReturnValue({ width: 0 });

    initColumnResizers();

    // Fallback to inline CSS var
    document.documentElement.style.setProperty('--repo-rail-width', '280px');
    handle.dispatchEvent(new MouseEvent('mousedown', { button: 0, clientX: 280, bubbles: true }));
    document.dispatchEvent(new MouseEvent('mousemove', { clientX: 300, bubbles: true }));
    document.dispatchEvent(new MouseEvent('mouseup', { clientX: 300, bubbles: true }));
    expect(document.documentElement.style.getPropertyValue('--repo-rail-width')).toBe('300px');

    // Fallback to stored/default width when CSS var is cleared
    document.documentElement.style.removeProperty('--repo-rail-width');
    localStorage.clear();
    handle.dispatchEvent(new MouseEvent('mousedown', { button: 0, clientX: 200, bubbles: true }));
    document.dispatchEvent(new MouseEvent('mousemove', { clientX: 210, bubbles: true }));
    document.dispatchEvent(new MouseEvent('mouseup', { clientX: 210, bubbles: true }));
    expect(document.documentElement.style.getPropertyValue('--repo-rail-width')).toBe(
      `${COLUMN_CONFIGS['repo-rail'].defaultWidth + 10}px`
    );
  });

  it('resizes repo-rail via mouse drag, toggles active classes, and persists on mouseup', () => {
    createLayoutDom();
    const rail = document.querySelector('.repo-rail');
    const handle = document.querySelector('[data-resizer="repo-rail"]');
    vi.spyOn(rail, 'getBoundingClientRect').mockReturnValue({ width: 260 });

    initColumnResizers();

    // Right-click should be ignored
    handle.dispatchEvent(new MouseEvent('mousedown', { button: 2, clientX: 260, bubbles: true }));
    expect(handle.classList.contains('dragging')).toBe(false);

    // Left-click drag
    handle.dispatchEvent(new MouseEvent('mousedown', { button: 0, clientX: 260, bubbles: true }));
    expect(handle.classList.contains('dragging')).toBe(true);
    expect(document.body.classList.contains('is-resizing-columns')).toBe(true);

    document.dispatchEvent(new MouseEvent('mousemove', { clientX: 340, bubbles: true }));
    expect(document.documentElement.style.getPropertyValue('--repo-rail-width')).toBe('340px');

    // Dragging beyond max clamps to maxWidth
    document.dispatchEvent(new MouseEvent('mousemove', { clientX: 900, bubbles: true }));
    expect(document.documentElement.style.getPropertyValue('--repo-rail-width')).toBe(
      `${COLUMN_CONFIGS['repo-rail'].maxWidth}px`
    );

    // Drag back to 310 and release
    document.dispatchEvent(new MouseEvent('mousemove', { clientX: 310, bubbles: true }));
    document.dispatchEvent(new MouseEvent('mouseup', { clientX: 310, bubbles: true }));

    expect(handle.classList.contains('dragging')).toBe(false);
    expect(document.body.classList.contains('is-resizing-columns')).toBe(false);
    expect(loadColumnWidths()['repo-rail']).toBe(310);
  });

  it('resizes git-sidebar via mouse drag and resets on double-click', () => {
    createLayoutDom();
    const sidebar = document.querySelector('.git-sidebar');
    const handle = document.querySelector('[data-resizer="git-sidebar"]');
    vi.spyOn(sidebar, 'getBoundingClientRect').mockReturnValue({ width: 330 });

    initColumnResizers();

    handle.dispatchEvent(new MouseEvent('mousedown', { button: 0, clientX: 400, bubbles: true }));
    document.dispatchEvent(new MouseEvent('mousemove', { clientX: 470, bubbles: true }));
    document.dispatchEvent(new MouseEvent('mouseup', { clientX: 470, bubbles: true }));

    expect(document.documentElement.style.getPropertyValue('--git-sidebar-width')).toBe('400px');
    expect(loadColumnWidths()['git-sidebar']).toBe(400);

    // Double-click resets to default width
    handle.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    expect(document.documentElement.style.getPropertyValue('--git-sidebar-width')).toBe(
      `${COLUMN_CONFIGS['git-sidebar'].defaultWidth}px`
    );
    expect(loadColumnWidths()['git-sidebar']).toBe(COLUMN_CONFIGS['git-sidebar'].defaultWidth);
  });

  it('supports keyboard resizing with ArrowLeft, ArrowRight, and Home', () => {
    createLayoutDom();
    const sidebar = document.querySelector('.git-sidebar');
    const handle = document.querySelector('[data-resizer="git-sidebar"]');
    vi.spyOn(sidebar, 'getBoundingClientRect').mockReturnValue({ width: 330 });

    initColumnResizers();

    handle.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    expect(document.documentElement.style.getPropertyValue('--git-sidebar-width')).toBe('340px');

    handle.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', shiftKey: true, bubbles: true }));
    expect(document.documentElement.style.getPropertyValue('--git-sidebar-width')).toBe('300px');

    handle.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true }));
    expect(document.documentElement.style.getPropertyValue('--git-sidebar-width')).toBe('330px');
  });

  it('returns null for unknown column keys in applyColumnWidth and resetColumnWidth', () => {
    expect(applyColumnWidth('unknown', 300)).toBeNull();
    expect(resetColumnWidth('unknown')).toBeNull();
  });
});
