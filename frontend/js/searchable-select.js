import { el } from './dom.js';

const MAX_VISIBLE_ROWS = 150;
const FILTER_DEBOUNCE_MS = 80;

let openPopup = null;

function closePopup() {
  if (!openPopup) return false;
  if (openPopup.filterTimer) clearTimeout(openPopup.filterTimer);
  openPopup.popup.remove();
  document.removeEventListener('mousedown', openPopup.onDocDown, true);
  document.removeEventListener('keydown', openPopup.onKey, true);
  window.removeEventListener('resize', closePopup);
  window.removeEventListener('blur', closePopup);
  openPopup = null;
  return true;
}

function collectItems(selectEl) {
  const items = [];
  Array.from(selectEl.children).forEach((child) => {
    if (child.tagName === 'OPTGROUP') {
      items.push({ group: child.label });
      Array.from(child.children).forEach((o) => {
        const text = o.textContent;
        items.push({ value: o.value, text, textLower: text.toLowerCase() });
      });
    } else {
      const text = child.textContent;
      items.push({ value: child.value, text, textLower: text.toLowerCase() });
    }
  });
  return items;
}

function openFor(selectEl, btn) {
  closePopup();

  // Measure button geometry BEFORE mutating DOM / rendering list to avoid forced reflow
  const r = btn.getBoundingClientRect();
  const width = Math.max(r.width, 300);
  const left = Math.max(8, Math.min(r.left, window.innerWidth - width - 8));
  const below = window.innerHeight - r.bottom - 12;
  const above = r.top - 12;
  const useAbove = below < 200 && above > below;
  const maxH = Math.max(160, Math.min(380, useAbove ? above : below));

  const popup = document.createElement('div');
  popup.className = 'ss-popup';
  popup.style.width = width + 'px';
  popup.style.left = left + 'px';
  popup.style.maxHeight = maxH + 'px';
  if (useAbove) popup.style.bottom = window.innerHeight - r.top + 4 + 'px';
  else popup.style.top = r.bottom + 4 + 'px';

  const input = document.createElement('input');
  input.className = 'ss-filter';
  input.type = 'text';
  input.placeholder = 'Filter branches';
  input.autocomplete = 'off';
  input.spellcheck = false;

  const list = document.createElement('div');
  list.className = 'ss-list';
  list.style.maxHeight = maxH - 44 + 'px';

  popup.append(input, list);
  document.body.appendChild(popup);

  const items = collectItems(selectEl);
  let visible = [];
  let active = -1;
  let prevActive = -1;

  const choose = (value) => {
    closePopup();
    if (selectEl.value !== value) {
      selectEl.value = value;
      selectEl.dispatchEvent(new Event('change', { bubbles: true }));
      syncLabel(selectEl, btn);
    }
  };

  list.addEventListener('click', (e) => {
    const row = e.target && e.target.closest('.ss-row[data-idx]');
    if (!row) return;
    const item = visible[Number(row.dataset.idx)];
    if (item) choose(item.value);
  });

  const highlight = (scroll) => {
    if (prevActive >= 0 && prevActive !== active && visible[prevActive]) {
      visible[prevActive].row.classList.remove('active');
    }
    if (active >= 0 && visible[active]) {
      visible[active].row.classList.add('active');
      if (scroll) visible[active].row.scrollIntoView({ block: 'nearest' });
    }
    prevActive = active;
  };

  const render = () => {
    const q = input.value.trim().toLowerCase();
    list.innerHTML = '';
    visible = [];
    prevActive = -1;
    const frag = document.createDocumentFragment();
    let pendingGroup = null;
    let totalMatches = 0;

    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      if (it.group !== undefined) {
        pendingGroup = it.group;
        continue;
      }
      if (q && !it.textLower.includes(q)) continue;
      totalMatches += 1;
      if (visible.length >= MAX_VISIBLE_ROWS) continue;

      if (pendingGroup !== null) {
        const g = document.createElement('div');
        g.className = 'ss-group';
        g.textContent = pendingGroup;
        frag.appendChild(g);
        pendingGroup = null;
      }
      const row = document.createElement('div');
      row.className = 'ss-row' + (it.value === selectEl.value ? ' selected' : '');
      row.dataset.idx = String(visible.length);
      row.textContent = it.text;
      row.title = it.text;
      frag.appendChild(row);
      visible.push({ row, value: it.value });
    }

    if (!visible.length) {
      const empty = document.createElement('div');
      empty.className = 'ss-empty';
      empty.textContent = 'No matching branches';
      frag.appendChild(empty);
    } else if (totalMatches > MAX_VISIBLE_ROWS) {
      const hint = document.createElement('div');
      hint.className = 'ss-empty';
      hint.textContent = 'Showing ' + MAX_VISIBLE_ROWS + ' of ' + totalMatches + ' — type to filter';
      frag.appendChild(hint);
    }

    list.appendChild(frag);
    active = visible.findIndex((v) => v.value === selectEl.value);
    if (q || active < 0) active = visible.length ? 0 : -1;
    highlight(true);
  };

  const onDocDown = (e) => { if (!popup.contains(e.target) && !btn.contains(e.target)) closePopup(); };
  const onKey = (e) => {
    if (e.key === 'Escape' || ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && (e.key === 'w' || e.key === 'W'))) {
      e.preventDefault();
      e.stopPropagation();
      closePopup();
      btn.focus();
    }
    else if (e.key === 'ArrowDown') { e.preventDefault(); if (visible.length) { active = (active + 1) % visible.length; highlight(true); } }
    else if (e.key === 'ArrowUp') { e.preventDefault(); if (visible.length) { active = (active - 1 + visible.length) % visible.length; highlight(true); } }
    else if (e.key === 'Enter') { e.preventDefault(); if (visible[active]) choose(visible[active].value); }
  };

  const state = { popup, onDocDown, onKey, filterTimer: null };
  openPopup = state;

  input.oninput = () => {
    if (state.filterTimer) clearTimeout(state.filterTimer);
    state.filterTimer = setTimeout(() => {
      state.filterTimer = null;
      render();
    }, FILTER_DEBOUNCE_MS);
  };

  render();

  document.addEventListener('mousedown', onDocDown, true);
  document.addEventListener('keydown', onKey, true);
  window.addEventListener('resize', closePopup);
  window.addEventListener('blur', closePopup);
  input.focus();
}

function syncLabel(selectEl, btn) {
  const opt = selectEl.options[selectEl.selectedIndex];
  const text = opt ? opt.textContent : '';
  btn.querySelector('.ss-btn-label').textContent = text || 'Select branch…';
  btn.title = text || selectEl.title || '';
}

function enhance(selectEl) {
  if (!selectEl) return;
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'git-select ss-btn';
  btn.style.cssText = selectEl.style.cssText;
  btn.innerHTML = '<span class="ss-btn-label"></span><span class="ss-caret">▾</span>';
  selectEl.style.display = 'none';
  selectEl.after(btn);
  btn.onclick = () => (openPopup ? closePopup() : openFor(selectEl, btn));
  btn.oncontextmenu = (e) => { if (selectEl.oncontextmenu) selectEl.oncontextmenu(e); };
  new MutationObserver(() => syncLabel(selectEl, btn)).observe(selectEl, { childList: true });
  selectEl.addEventListener('change', () => syncLabel(selectEl, btn));
  syncLabel(selectEl, btn);
}

[el.branchSelect, el.newBranchBase, el.rebaseTargetSelect, el.historyBranchSelect].forEach(enhance);

export function closeSearchableSelectPopup() {
  return closePopup();
}

export function toggleSearchableSelect(selectEl) {
  if (!selectEl) return false;
  const next = selectEl.nextElementSibling;
  if (next && next.classList && next.classList.contains('ss-btn')) {
    next.click();
    return true;
  }
  selectEl.focus();
  return true;
}
