export function getElements() {
  return {
    modal: document.getElementById('commandPaletteModal'),
    input: document.getElementById('commandPaletteInput'),
    list: document.getElementById('commandPaletteList'),
  };
}

export function updateActiveClass(activeIndex) {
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

export function renderCommandList({ filteredCommands, getActiveIndex, setActiveIndex, onExecute }) {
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

  let activeIndex = getActiveIndex();
  if (activeIndex < 0) activeIndex = 0;
  if (activeIndex >= filteredCommands.length) activeIndex = filteredCommands.length - 1;
  setActiveIndex(activeIndex);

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
      onExecute(cmd);
    });

    item.addEventListener('mouseenter', () => {
      if (getActiveIndex() !== idx) {
        setActiveIndex(idx);
        updateActiveClass(idx);
      }
    });

    list.appendChild(item);
  });
}
