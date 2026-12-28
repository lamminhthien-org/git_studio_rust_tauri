import { debounce } from '../utils.js';
import { isPrViewOpen, prState, prUI } from './state.js';

// ---- PR Detail Find Bar (Cmd+F / Ctrl+F) ----
export const prFindState = { open: false, query: '', matches: [], index: -1, bar: null, input: null, count: null };

export function isPrDetailVisible() {
  return isPrViewOpen() && prState.detail != null && prUI.detailView && prUI.detailView.style.display !== 'none';
}

export function clearPrFindMarks() {
  if (!prUI.detailView) return;
  const marks = prUI.detailView.querySelectorAll('mark.pr-find-mark');
  const parents = new Set();
  marks.forEach((m) => {
    const parent = m.parentNode;
    parent.replaceChild(document.createTextNode(m.textContent), m);
    parents.add(parent);
  });
  parents.forEach((p) => p.normalize());
  prFindState.matches = [];
  prFindState.index = -1;
}

export function updatePrFindCount() {
  const total = prFindState.matches.length;
  if (!prFindState.query) {
    prFindState.count.textContent = '';
  } else if (total === 0) {
    prFindState.count.textContent = '0 / 0';
  } else {
    prFindState.count.textContent = (prFindState.index + 1) + ' / ' + total;
  }
}

export function focusPrFindMatch(index, scroll = true) {
  const total = prFindState.matches.length;
  if (!total) {
    prFindState.index = -1;
    updatePrFindCount();
    return;
  }
  if (prFindState.index >= 0 && prFindState.matches[prFindState.index]) {
    prFindState.matches[prFindState.index].classList.remove('active');
  }
  prFindState.index = ((index % total) + total) % total;
  const active = prFindState.matches[prFindState.index];
  active.classList.add('active');
  if (scroll) active.scrollIntoView({ block: 'center', behavior: 'smooth' });
  updatePrFindCount();
}

export function applyPrFind(query, { preserveIndex = false, scroll = true } = {}) {
  const prevIndex = prFindState.index;
  clearPrFindMarks();
  prFindState.query = query;
  if (!query || !prUI.detailView) {
    updatePrFindCount();
    return;
  }
  const needle = query.toLowerCase();
  const walker = document.createTreeWalker(prUI.detailView, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      if (!node.nodeValue || !node.nodeValue.trim()) return NodeFilter.FILTER_REJECT;
      const p = node.parentElement;
      const tag = p.tagName;
      if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'TEXTAREA' || tag === 'INPUT' || tag === 'MARK') {
        return NodeFilter.FILTER_REJECT;
      }
      return node.nodeValue.toLowerCase().includes(needle) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
    },
  });
  const textNodes = [];
  let cur;
  while ((cur = walker.nextNode())) textNodes.push(cur);

  const matches = [];
  for (const node of textNodes) {
    const text = node.nodeValue;
    const lower = text.toLowerCase();
    let start = 0;
    let idx = lower.indexOf(needle, start);
    const frag = document.createDocumentFragment();
    while (idx !== -1) {
      if (idx > start) frag.appendChild(document.createTextNode(text.slice(start, idx)));
      const mark = document.createElement('mark');
      mark.className = 'pr-find-mark';
      mark.textContent = text.slice(idx, idx + query.length);
      frag.appendChild(mark);
      matches.push(mark);
      start = idx + query.length;
      idx = lower.indexOf(needle, start);
    }
    if (start < text.length) frag.appendChild(document.createTextNode(text.slice(start)));
    node.parentNode.replaceChild(frag, node);
  }
  prFindState.matches = matches;
  if (matches.length > 0) {
    const nextIdx = preserveIndex && prevIndex >= 0 ? Math.min(prevIndex, matches.length - 1) : 0;
    focusPrFindMatch(nextIdx, scroll);
  } else {
    updatePrFindCount();
  }
}

export function ensurePrFindBar() {
  if (prFindState.bar) return prFindState.bar;
  const bar = document.createElement('div');
  bar.id = 'prFindBar';
  bar.className = 'pr-find-bar';
  bar.innerHTML =
    '<input type="text" class="pr-find-input" placeholder="Find in PR…" autocomplete="off" spellcheck="false" />' +
    '<span class="pr-find-count"></span>' +
    '<button type="button" class="pr-find-btn" data-pr-find="prev" title="Previous match (Shift+Enter)">↑</button>' +
    '<button type="button" class="pr-find-btn" data-pr-find="next" title="Next match (Enter)">↓</button>' +
    '<button type="button" class="pr-find-btn" data-pr-find="close" title="Close (Esc)">✕</button>';
  document.body.appendChild(bar);
  const input = bar.querySelector('.pr-find-input');
  const count = bar.querySelector('.pr-find-count');
  const runSearch = debounce(() => applyPrFind(input.value), 80);
  input.addEventListener('input', runSearch);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      if (prFindState.matches.length === 0 && input.value) {
        applyPrFind(input.value);
      } else {
        focusPrFindMatch(prFindState.index + (e.shiftKey ? -1 : 1));
      }
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      closePrFindBar();
    }
  });
  bar.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-pr-find]');
    if (!btn) return;
    const act = btn.getAttribute('data-pr-find');
    if (act === 'prev') focusPrFindMatch(prFindState.index - 1);
    else if (act === 'next') focusPrFindMatch(prFindState.index + 1);
    else if (act === 'close') closePrFindBar();
  });
  prFindState.bar = bar;
  prFindState.input = input;
  prFindState.count = count;
  return bar;
}

export function openPrFindBar() {
  const bar = ensurePrFindBar();
  prFindState.open = true;
  bar.classList.add('open');
  const sel = (window.getSelection ? window.getSelection().toString() : '').trim();
  if (sel && !sel.includes('\n') && sel.length <= 120 && document.activeElement !== prFindState.input) {
    prFindState.input.value = sel;
  }
  prFindState.input.focus();
  prFindState.input.select();
  if (prFindState.input.value) {
    applyPrFind(prFindState.input.value);
  }
}

export function closePrFindBar() {
  if (!prFindState.open) return false;
  prFindState.open = false;
  prFindState.bar.classList.remove('open');
  clearPrFindMarks();
  updatePrFindCount();
  return true;
}

document.addEventListener('keydown', (e) => {
  if (!isPrDetailVisible()) return;
  if ((e.metaKey || e.ctrlKey) && !e.altKey && (e.key === 'f' || e.key === 'F')) {
    e.preventDefault();
    e.stopPropagation();
    openPrFindBar();
    return;
  }
  if (prFindState.open && (e.metaKey || e.ctrlKey) && !e.altKey && (e.key === 'g' || e.key === 'G')) {
    e.preventDefault();
    e.stopPropagation();
    focusPrFindMatch(prFindState.index + (e.shiftKey ? -1 : 1));
    return;
  }
  if (prFindState.open && e.key === 'Escape') {
    e.preventDefault();
    e.stopPropagation();
    closePrFindBar();
  }
}, true);
