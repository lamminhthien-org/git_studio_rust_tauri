import { gitState } from '../state.js';
import { el } from '../dom.js';

let resolverHunksDelegated = false;
let currentConflictHunks = [];

export function resetConflictHunks() {
  currentConflictHunks = [];
}

export function parseConflictHunks(text) {
  if (!text) return [];
  const hunks = [];
  const len = text.length;
  let pos = 0;
  let state = 0; // 0 = outside, 1 = ours, 2 = theirs
  let hunkStart = 0;
  let oursStart = 0;
  let oursEnd = 0;
  let theirsStart = 0;

  while (pos < len) {
    const nl = text.indexOf('\n', pos);
    const lineEnd = nl === -1 ? len : nl;
    const nextPos = nl === -1 ? len : nl + 1;
    const lineLen = lineEnd > pos && text.charCodeAt(lineEnd - 1) === 13 ? lineEnd - 1 - pos : lineEnd - pos;

    if (state === 0) {
      if (nl !== -1 && lineLen >= 7 && text.startsWith('<<<<<<<', pos)) {
        hunkStart = pos;
        oursStart = nextPos;
        state = 1;
      }
    } else if (state === 1) {
      if (nl !== -1 && lineLen === 7 && text.startsWith('=======', pos)) {
        oursEnd = pos;
        theirsStart = nextPos;
        state = 2;
      } else if (nl !== -1 && lineLen >= 7 && text.startsWith('<<<<<<<', pos)) {
        hunkStart = pos;
        oursStart = nextPos;
      }
    } else {
      if (lineLen >= 7 && text.startsWith('>>>>>>>', pos)) {
        hunks.push({
          index: hunks.length,
          start: hunkStart,
          end: nextPos,
          ours: text.slice(oursStart, oursEnd),
          theirs: text.slice(theirsStart, pos),
        });
        state = 0;
      }
    }
    pos = nextPos;
  }

  return hunks;
}

export function truncateHunkPreview(str) {
  if (!str) return '';
  const MAX_CHARS = 2000;
  const MAX_LINES = 40;
  let end = str.length > MAX_CHARS ? MAX_CHARS : str.length;
  let lines = 0;
  let idx = 0;
  while (idx < end) {
    const nl = str.indexOf('\n', idx);
    if (nl === -1 || nl >= end) break;
    lines += 1;
    if (lines >= MAX_LINES) {
      end = nl;
      break;
    }
    idx = nl + 1;
  }
  if (end < str.length) {
    return str.slice(0, end) + '\n… (preview truncated — full block will be applied)';
  }
  return str;
}

export function countConflictMarkerLines(text) {
  if (!text) return 0;
  let count = 0;
  let pos = 0;
  const len = text.length;
  while (pos < len) {
    if (text.startsWith('<<<<<<<', pos)) count += 1;
    const nl = text.indexOf('\n', pos);
    if (nl === -1) break;
    pos = nl + 1;
  }
  return count;
}

function applyHunkChoice(hunk, replacement) {
  const current = el.resolverTextarea.value;
  const updated = current.slice(0, hunk.start) + replacement + current.slice(hunk.end);
  el.resolverTextarea.value = updated;
  gitState.conflictModal.editingContent = updated;
  renderConflictHunks(updated);
}

function bindResolverHunksEvents() {
  if (resolverHunksDelegated || !el.resolverHunks) return;
  resolverHunksDelegated = true;

  el.resolverHunks.addEventListener('click', (e) => {
    const btn = e.target && e.target.closest('button[data-choice]');
    if (!btn) return;
    const card = btn.closest('.ghd-hunk-card');
    if (!card) return;
    const hunk = currentConflictHunks[Number(card.dataset.hunkIdx)];
    if (!hunk) return;
    const choice = btn.dataset.choice;
    const replacement = choice === 'ours' ? hunk.ours : choice === 'theirs' ? hunk.theirs : hunk.ours + hunk.theirs;
    applyHunkChoice(hunk, replacement);
  });
}

export function renderConflictHunks(text) {
  bindResolverHunksEvents();
  const hunks = parseConflictHunks(text);
  currentConflictHunks = hunks;
  el.resolverHunks.innerHTML = '';
  el.resolverMarkerStatus.textContent =
    hunks.length === 0
      ? '✅ 0 conflict markers remaining'
      : '⚠️ ' + hunks.length + (hunks.length === 1 ? ' conflict block remaining' : ' conflict blocks remaining');

  if (!hunks.length) return;

  const frag = document.createDocumentFragment();
  hunks.forEach((hunk, i) => {
    const card = document.createElement('div');
    card.className = 'ghd-hunk-card';
    card.dataset.hunkIdx = String(i);
    card.innerHTML =
      '<div class="ghd-hunk-bar">' +
        '<strong>Conflict #' + (i + 1) + '</strong>' +
        '<div style="display:flex;gap:5px;flex-wrap:wrap">' +
          '<button type="button" class="ghd-btn ghd-btn-sm accept-ours" data-choice="ours">Accept Current</button>' +
          '<button type="button" class="ghd-btn ghd-btn-sm accept-theirs" data-choice="theirs">Accept Incoming</button>' +
          '<button type="button" class="ghd-btn ghd-btn-sm accept-both" data-choice="both">Accept Both</button>' +
        '</div>' +
      '</div>' +
      '<div class="ghd-hunk-ours"></div>' +
      '<div class="ghd-hunk-theirs"></div>';
    card.querySelector('.ghd-hunk-ours').textContent = truncateHunkPreview(hunk.ours) || '(empty — current)';
    card.querySelector('.ghd-hunk-theirs').textContent = truncateHunkPreview(hunk.theirs) || '(empty — incoming)';
    frag.appendChild(card);
  });
  el.resolverHunks.appendChild(frag);
}
