import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  initCommandPalette,
  openCommandPalette,
  closeCommandPalette,
  toggleCommandPalette,
  fuzzyScore,
} from '../js/command-palette.js';

function setupDom() {
  document.body.innerHTML = `
    <div id="commandPaletteModal" class="modal-backdrop">
      <div class="command-palette-dialog">
        <input id="commandPaletteInput" type="text" />
        <div id="commandPaletteList" role="listbox"></div>
      </div>
    </div>
  `;
}

function makeSampleCommands() {
  return [
    {
      id: 'git.fetch',
      title: 'Fetch All Remotes',
      category: 'Git',
      shortcut: '⌘⇧F',
      keywords: ['remote', 'sync', 'update'],
      run: vi.fn(),
    },
    {
      id: 'git.push',
      title: 'Push Current Branch',
      category: 'Git',
      shortcut: '⌘⇧P',
      keywords: ['upload', 'remote'],
      run: vi.fn(),
    },
    {
      id: 'view.zoomIn',
      title: 'Zoom In',
      category: 'View',
      shortcut: '⌘+',
      keywords: ['scale', 'bigger'],
      run: vi.fn(),
    },
    {
      id: 'branch.create',
      title: 'Create New Branch',
      category: 'Branch',
      keywords: ['checkout', 'new'],
      run: vi.fn(),
    },
  ];
}

describe('fuzzyScore', () => {
  it('returns positive score for empty query', () => {
    expect(fuzzyScore('', 'Fetch All Remotes')).toBeGreaterThan(0);
    expect(fuzzyScore('   ', 'Fetch All Remotes')).toBeGreaterThan(0);
  });

  it('returns 0 when text is empty or does not match query', () => {
    expect(fuzzyScore('abc', '')).toBe(0);
    expect(fuzzyScore('xyz', 'Fetch All Remotes')).toBe(0);
  });

  it('scores exact and prefix matches higher than loose subsequence matches', () => {
    const exact = fuzzyScore('push', 'push');
    const prefix = fuzzyScore('push', 'Push Current Branch');
    const loose = fuzzyScore('push', 'Pull Stash Helper');

    expect(exact).toBeGreaterThan(prefix);
    expect(prefix).toBeGreaterThan(loose);
    expect(loose).toBeGreaterThan(0);
  });

  it('matches case-insensitively', () => {
    expect(fuzzyScore('FETCH', 'fetch all remotes')).toBeGreaterThan(0);
  });
});

describe('command-palette', () => {
  let commands;

  beforeEach(() => {
    setupDom();
    commands = makeSampleCommands();
    initCommandPalette(() => commands);
  });

  it('opens, closes, and toggles the modal', () => {
    const modal = document.getElementById('commandPaletteModal');
    const input = document.getElementById('commandPaletteInput');

    expect(modal.classList.contains('open')).toBe(false);

    openCommandPalette();
    expect(modal.classList.contains('open')).toBe(true);
    expect(document.activeElement).toBe(input);
    expect(document.querySelectorAll('.command-palette-item')).toHaveLength(4);

    closeCommandPalette();
    expect(modal.classList.contains('open')).toBe(false);

    toggleCommandPalette();
    expect(modal.classList.contains('open')).toBe(true);

    toggleCommandPalette();
    expect(modal.classList.contains('open')).toBe(false);
  });

  it('filters commands across title, category, and keywords', () => {
    const input = document.getElementById('commandPaletteInput');
    openCommandPalette();

    // Filter by keyword
    input.value = 'upload';
    input.dispatchEvent(new Event('input'));
    let items = document.querySelectorAll('.command-palette-item');
    expect(items).toHaveLength(1);
    expect(items[0].dataset.commandId).toBe('git.push');

    // Filter by category
    input.value = 'View';
    input.dispatchEvent(new Event('input'));
    items = document.querySelectorAll('.command-palette-item');
    expect(items).toHaveLength(1);
    expect(items[0].dataset.commandId).toBe('view.zoomIn');

    // Non-matching query shows empty state
    input.value = 'zzzz-no-match';
    input.dispatchEvent(new Event('input'));
    expect(document.querySelectorAll('.command-palette-item')).toHaveLength(0);
    expect(document.querySelector('.command-palette-empty')?.textContent).toContain('No matching commands');
  });

  it('supports ArrowDown, ArrowUp, Enter, and Escape navigation', () => {
    const modal = document.getElementById('commandPaletteModal');
    const input = document.getElementById('commandPaletteInput');
    openCommandPalette();

    const getActiveId = () =>
      document.querySelector('.command-palette-item.active')?.dataset.commandId;

    expect(getActiveId()).toBe('git.fetch');

    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    expect(getActiveId()).toBe('git.push');

    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    expect(getActiveId()).toBe('view.zoomIn');

    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
    expect(getActiveId()).toBe('git.push');

    // Wrap around from first to last
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
    expect(getActiveId()).toBe('git.fetch');
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
    expect(getActiveId()).toBe('branch.create');

    // Enter executes active command and closes palette
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(commands[3].run).toHaveBeenCalledTimes(1);
    expect(modal.classList.contains('open')).toBe(false);

    // Escape closes palette
    openCommandPalette();
    expect(modal.classList.contains('open')).toBe(true);
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(modal.classList.contains('open')).toBe(false);
  });

  it('executes command on item click and closes on backdrop click', () => {
    const modal = document.getElementById('commandPaletteModal');
    openCommandPalette();

    const items = document.querySelectorAll('.command-palette-item');
    items[1].click();
    expect(commands[1].run).toHaveBeenCalledTimes(1);
    expect(modal.classList.contains('open')).toBe(false);

    // Backdrop click closes palette
    openCommandPalette();
    modal.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(modal.classList.contains('open')).toBe(false);
  });

  it('toggles palette on ⌘K and Ctrl+K global shortcuts', () => {
    const modal = document.getElementById('commandPaletteModal');
    expect(modal.classList.contains('open')).toBe(false);

    const metaK = new KeyboardEvent('keydown', {
      key: 'k',
      metaKey: true,
      bubbles: true,
      cancelable: true,
    });
    document.dispatchEvent(metaK);
    expect(metaK.defaultPrevented).toBe(true);
    expect(modal.classList.contains('open')).toBe(true);

    const ctrlK = new KeyboardEvent('keydown', {
      key: 'K',
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    });
    document.dispatchEvent(ctrlK);
    expect(ctrlK.defaultPrevented).toBe(true);
    expect(modal.classList.contains('open')).toBe(false);
  });
});
