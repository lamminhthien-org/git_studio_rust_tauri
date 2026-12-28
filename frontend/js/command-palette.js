/**
 * @module command-palette
 * Fuzzy-searchable Command Palette (⌘K / Ctrl+K) for Git Studio.
 *
 * Expects the following DOM elements to exist:
 * - `#commandPaletteModal` (backdrop container; `.open` class toggles visibility)
 * - `#commandPaletteInput` (search input)
 * - `#commandPaletteList` (results container)
 */

import { fuzzyScore, filterCommands } from './command-palette/fuzzy.js';
import { getElements, renderCommandList, updateActiveClass } from './command-palette/render.js';

export { fuzzyScore };

let getCommandsFn = () => [];
let allCommands = [];
let filteredCommands = [];
let activeIndex = 0;
let cleanupListeners = null;

function executeCommand(cmd) {
  if (!cmd || typeof cmd.run !== 'function') return;
  closeCommandPalette();
  try {
    const result = cmd.run();
    if (result && typeof result.catch === 'function') {
      result.catch((err) => {
        console.error('[command-palette] command failed:', cmd.id, err);
      });
    }
  } catch (err) {
    console.error('[command-palette] command failed:', cmd.id, err);
  }
}

function renderList() {
  renderCommandList({
    filteredCommands,
    getActiveIndex: () => activeIndex,
    setActiveIndex: (val) => {
      activeIndex = val;
    },
    onExecute: executeCommand,
  });
}

/**
 * Opens the command palette, refreshes commands, resets search, and focuses input.
 */
export function openCommandPalette() {
  const { modal, input } = getElements();
  if (!modal) return;

  allCommands = Array.isArray(getCommandsFn()) ? getCommandsFn() : [];
  filteredCommands = [...allCommands];
  activeIndex = 0;

  if (input) {
    input.value = '';
  }

  modal.classList.add('open');
  renderList();

  if (input && typeof input.focus === 'function') {
    input.focus();
  }
}

/**
 * Closes the command palette.
 */
export function closeCommandPalette() {
  const { modal } = getElements();
  if (!modal) return;
  modal.classList.remove('open');
}

/**
 * Toggles the command palette open or closed.
 */
export function toggleCommandPalette() {
  const { modal } = getElements();
  if (!modal) return;
  if (modal.classList.contains('open')) {
    closeCommandPalette();
  } else {
    openCommandPalette();
  }
}

/**
 * Initializes the command palette event listeners and registers the command provider.
 *
 * @param {() => Array<{id: string, title: string, category?: string, shortcut?: string, keywords?: string[]|string, run: () => void|Promise<void>}>} getCommands
 */
export function initCommandPalette(getCommands) {
  if (typeof cleanupListeners === 'function') {
    cleanupListeners();
    cleanupListeners = null;
  }

  getCommandsFn = typeof getCommands === 'function' ? getCommands : () => [];

  const { modal, input } = getElements();

  const onInput = () => {
    filteredCommands = filterCommands(allCommands, input ? input.value : '');
    activeIndex = 0;
    renderList();
  };

  const onInputKeydown = (e) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (filteredCommands.length > 0) {
        activeIndex = (activeIndex + 1) % filteredCommands.length;
        updateActiveClass(activeIndex);
      }
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (filteredCommands.length > 0) {
        activeIndex = (activeIndex - 1 + filteredCommands.length) % filteredCommands.length;
        updateActiveClass(activeIndex);
      }
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const activeCmd = filteredCommands[activeIndex];
      if (activeCmd) {
        executeCommand(activeCmd);
      }
    } else if (e.key === 'Escape') {
      e.preventDefault();
      closeCommandPalette();
    }
  };

  const onModalClick = (e) => {
    if (e.target === modal) {
      closeCommandPalette();
    }
  };

  const onGlobalKeydown = (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      toggleCommandPalette();
      return;
    }
    if (e.key === 'Escape' && modal && modal.classList.contains('open')) {
      e.preventDefault();
      closeCommandPalette();
    }
  };

  if (input) {
    input.addEventListener('input', onInput);
    input.addEventListener('keydown', onInputKeydown);
  }
  if (modal) {
    modal.addEventListener('click', onModalClick);
  }
  document.addEventListener('keydown', onGlobalKeydown);

  cleanupListeners = () => {
    if (input) {
      input.removeEventListener('input', onInput);
      input.removeEventListener('keydown', onInputKeydown);
    }
    if (modal) {
      modal.removeEventListener('click', onModalClick);
    }
    document.removeEventListener('keydown', onGlobalKeydown);
  };
}
