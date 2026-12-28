/**
 * @module command-palette
 * Fuzzy-searchable Command Palette (⌘K / Ctrl+K) for Git Studio.
 *
 * Expects the following DOM elements to exist:
 * - `#commandPaletteModal` (backdrop container; `.open` class toggles visibility)
 * - `#commandPaletteInput` (search input)
 * - `#commandPaletteList` (results container)
 */

let getCommandsFn = () => [];
let allCommands = [];
let filteredCommands = [];
let activeIndex = 0;
let cleanupListeners = null;

/**
 * Computes a fuzzy match score for `query` against `text`.
 * Returns `0` when `query` does not match `text`, and a positive number
 * (higher = better match) when it does.
 *
 * @param {string} query
 * @param {string} text
 * @returns {number}
 */
export function fuzzyScore(query, text) {
  const q = String(query ?? '').trim().toLowerCase();
  if (!q) return 1;
  const t = String(text ?? '').toLowerCase();
  if (!t) return 0;

  if (t === q) return 1000;

  let score = 0;
  if (t.startsWith(q)) {
    score += 200;
  } else {
    const subIdx = t.indexOf(q);
    if (subIdx !== -1) {
      score += 100 - Math.min(subIdx, 50);
    }
  }

  let qi = 0;
  let consecutive = 0;
  let lastMatchIdx = -1;

  for (let ti = 0; ti < t.length && qi < q.length; ti++) {
    if (t[ti] === q[qi]) {
      score += 10;

      // Bonus for consecutive character matches
      if (lastMatchIdx === ti - 1) {
        consecutive += 1;
        score += consecutive * 8;
      } else {
        consecutive = 0;
      }

      // Bonus for matching at start or word boundary
      if (ti === 0 || /[\s\-_/.:]/.test(t[ti - 1])) {
        score += 15;
      }

      // Slight preference for earlier matches
      score += Math.max(0, 10 - ti) * 0.5;

      lastMatchIdx = ti;
      qi += 1;
    }
  }

  if (qi < q.length) {
    return 0;
  }

  // Slight preference for tighter (shorter) target strings
  score += Math.max(0, 20 - (t.length - q.length) * 0.25);

  return score;
}

function getElements() {
  return {
    modal: document.getElementById('commandPaletteModal'),
    input: document.getElementById('commandPaletteInput'),
    list: document.getElementById('commandPaletteList'),
  };
}

function scoreCommand(query, cmd) {
  const q = String(query ?? '').trim();
  if (!q) return 1;

  const titleScore = fuzzyScore(q, cmd.title || '');
  const categoryScore = fuzzyScore(q, cmd.category || '') * 0.7;

  let keywordScore = 0;
  if (Array.isArray(cmd.keywords)) {
    for (const kw of cmd.keywords) {
      keywordScore = Math.max(keywordScore, fuzzyScore(q, kw) * 0.85);
    }
  } else if (typeof cmd.keywords === 'string') {
    keywordScore = fuzzyScore(q, cmd.keywords) * 0.85;
  }

  const combined = [
    cmd.category || '',
    cmd.title || '',
    Array.isArray(cmd.keywords) ? cmd.keywords.join(' ') : cmd.keywords || '',
  ]
    .filter(Boolean)
    .join(' ');
  const combinedScore = fuzzyScore(q, combined) * 0.6;

  return Math.max(titleScore, categoryScore, keywordScore, combinedScore);
}

function filterCommands(query) {
  const q = String(query ?? '').trim();
  if (!q) {
    return [...allCommands];
  }

  const scored = [];
  for (let i = 0; i < allCommands.length; i++) {
    const cmd = allCommands[i];
    const score = scoreCommand(q, cmd);
    if (score > 0) {
      scored.push({ cmd, score, index: i });
    }
  }

  scored.sort((a, b) => b.score - a.score || a.index - b.index);
  return scored.map((entry) => entry.cmd);
}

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
  const { list } = getElements();
  if (!list) return;

  list.innerHTML = '';

  if (filteredCommands.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'command-palette-empty';
    empty.textContent = 'No matching commands';
    list.appendChild(empty);
    return;
  }

  if (activeIndex < 0) activeIndex = 0;
  if (activeIndex >= filteredCommands.length) activeIndex = filteredCommands.length - 1;

  filteredCommands.forEach((cmd, idx) => {
    const item = document.createElement('button');
    item.type = 'button';
    item.className = 'command-palette-item' + (idx === activeIndex ? ' active' : '');
    item.setAttribute('role', 'option');
    item.setAttribute('aria-selected', idx === activeIndex ? 'true' : 'false');
    item.dataset.commandId = cmd.id || '';
    item.dataset.index = String(idx);

    const left = document.createElement('span');
    left.className = 'command-palette-item-main';

    if (cmd.category) {
      const cat = document.createElement('span');
      cat.className = 'command-palette-category';
      cat.textContent = cmd.category;
      left.appendChild(cat);
    }

    const title = document.createElement('span');
    title.className = 'command-palette-title';
    title.textContent = cmd.title || cmd.id || '';
    left.appendChild(title);

    item.appendChild(left);

    if (cmd.shortcut) {
      const kbd = document.createElement('kbd');
      kbd.className = 'command-palette-shortcut';
      kbd.textContent = cmd.shortcut;
      item.appendChild(kbd);
    }

    item.addEventListener('click', () => {
      executeCommand(cmd);
    });

    item.addEventListener('mouseenter', () => {
      if (activeIndex !== idx) {
        activeIndex = idx;
        updateActiveClass();
      }
    });

    list.appendChild(item);
  });
}

function updateActiveClass() {
  const { list } = getElements();
  if (!list) return;
  const items = list.querySelectorAll('.command-palette-item');
  items.forEach((el, idx) => {
    const isActive = idx === activeIndex;
    el.classList.toggle('active', isActive);
    el.setAttribute('aria-selected', isActive ? 'true' : 'false');
    if (isActive && typeof el.scrollIntoView === 'function') {
      el.scrollIntoView({ block: 'nearest' });
    }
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
    filteredCommands = filterCommands(input ? input.value : '');
    activeIndex = 0;
    renderList();
  };

  const onInputKeydown = (e) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (filteredCommands.length > 0) {
        activeIndex = (activeIndex + 1) % filteredCommands.length;
        updateActiveClass();
      }
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (filteredCommands.length > 0) {
        activeIndex = (activeIndex - 1 + filteredCommands.length) % filteredCommands.length;
        updateActiveClass();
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
