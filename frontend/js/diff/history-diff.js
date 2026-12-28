import { gitState } from '../state.js';
import { openFilePathContextMenu } from '../branches-commits.js';
import {
  MAX_INITIAL_DIFF_LINES,
  COLLAPSE_FREE_THRESHOLD,
  EXPAND_ALL_FRAME_LINE_BUDGET,
  getDiffWrapLines,
  getDiffSplitView,
  getActiveDiffMenuCleanup,
  setActiveDiffMenuCleanup,
  setActiveHistorySplitRerender,
  closeDiffOptionsMenu,
  toggleDiffWrapLines,
  toggleDiffSplitView,
} from './state.js';
import { parseCommitDiff, parseCommitPreamble } from './commit-parser.js';
import { buildCommitDetailCard } from './commit-card.js';
import { getMediaCategory, renderMediaPreview } from './media.js';
import { renderDiffContentChunked } from './split-view.js';

export function renderHistoryCommitDiff(headEl, bodyEl, titleText, diffText, options = {}) {
  const loadMediaPreview = options && typeof options.loadMediaPreview === 'function' ? options.loadMediaPreview : null;
  closeDiffOptionsMenu();
  setActiveHistorySplitRerender(null);
  if (bodyEl && bodyEl.classList) {
    bodyEl.classList.toggle('wrap-lines', getDiffWrapLines());
    bodyEl.classList.toggle('git-diff-split', getDiffSplitView());
  }
  headEl.innerHTML = '';
  const titleSpan = document.createElement('span');
  titleSpan.className = 'git-diff-head-title';
  titleSpan.textContent = titleText;
  titleSpan.title = titleText;
  headEl.appendChild(titleSpan);

  if (!diffText || !/\S/.test(diffText)) {
    bodyEl.innerHTML = '<div class="git-empty">No diff output to display.</div>';
    return;
  }

  const { preambleLines, files } = parseCommitDiff(diffText);
  const preambleMeta = preambleLines.length ? parseCommitPreamble(preambleLines) : null;
  const commitHeadRev = (options && options.headRev) || (preambleMeta && preambleMeta.sha) || null;
  const commitBaseRev = (options && options.baseRev) || (commitHeadRev ? commitHeadRev + '^' : null);
  bodyEl.innerHTML = '';

  if (preambleLines.length) {
    bodyEl.appendChild(buildCommitDetailCard(preambleLines, files));
  }

  if (!files.length) {
    /* v8 ignore next 3 */
    if (!preambleLines.length) {
      bodyEl.innerHTML = '<div class="git-empty">No file changes to display.</div>';
    }
    return;
  }

  const actionsWrap = document.createElement('div');
  actionsWrap.className = 'git-diff-head-actions';

  const countSpan = document.createElement('span');
  countSpan.className = 'git-diff-file-count';
  countSpan.textContent = files.length + (files.length === 1 ? ' file' : ' files');
  actionsWrap.appendChild(countSpan);

  const splitBtn = document.createElement('button');
  splitBtn.type = 'button';
  splitBtn.className = 'git-btn git-btn-sm git-diff-split-btn' + (getDiffSplitView() ? ' active' : '');
  splitBtn.textContent = 'Split';
  splitBtn.title = 'Toggle split (side-by-side) diff view';
  splitBtn.setAttribute('aria-pressed', getDiffSplitView() ? 'true' : 'false');
  splitBtn.onclick = toggleDiffSplitView;
  actionsWrap.appendChild(splitBtn);

  const wrapBtn = document.createElement('button');
  wrapBtn.type = 'button';
  wrapBtn.className = 'git-btn git-btn-sm git-diff-wrap-btn' + (getDiffWrapLines() ? ' active' : '');
  wrapBtn.textContent = 'Wrap';
  wrapBtn.title = 'Toggle line wrapping';
  wrapBtn.setAttribute('aria-pressed', getDiffWrapLines() ? 'true' : 'false');
  wrapBtn.onclick = toggleDiffWrapLines;
  actionsWrap.appendChild(wrapBtn);

  const expandAllBtn = document.createElement('button');
  expandAllBtn.type = 'button';
  expandAllBtn.id = 'gitHistoryExpandAllBtn';
  expandAllBtn.className = 'git-btn git-btn-sm';
  expandAllBtn.textContent = '↕ Expand All';
  expandAllBtn.title = 'Expand all file diffs / context';
  actionsWrap.appendChild(expandAllBtn);

  const diffGearBtn = document.createElement('button');
  diffGearBtn.type = 'button';
  diffGearBtn.className = 'git-btn git-btn-sm git-diff-gear-btn';
  diffGearBtn.textContent = '⚙ ▾';
  diffGearBtn.title = 'Diff display options';
  diffGearBtn.onclick = (e) => {
    e.stopPropagation();
    if (document.getElementById('gitDiffOptionsMenu')) {
      closeDiffOptionsMenu();
      return;
    }
    closeDiffOptionsMenu();
    const rect = diffGearBtn.getBoundingClientRect();
    const menu = document.createElement('div');
    menu.id = 'gitDiffOptionsMenu';
    menu.className = 'ghd-dropdown-menu';
    menu.style.position = 'fixed';
    menu.style.top = (rect.bottom + 4) + 'px';
    menu.style.right = (window.innerWidth - rect.right) + 'px';
    menu.style.zIndex = '1000';
    const menuOptions = [
      { label: 'Wrap Lines', key: 'wrapLines' },
      { label: 'Hide Whitespace Changes', key: 'hideWhitespace' },
      { label: 'Show Side-by-Side (Split)', key: 'splitDiff' },
    ];
    menuOptions.forEach((opt) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'ghd-dropdown-item';
      const active = opt.key === 'wrapLines'
        ? getDiffWrapLines()
        : opt.key === 'splitDiff'
          ? getDiffSplitView()
          : bodyEl.dataset[opt.key] === '1';
      btn.textContent = (active ? '✓ ' : '  ') + opt.label;
      btn.onclick = () => {
        if (opt.key === 'wrapLines') {
          toggleDiffWrapLines();
        } else if (opt.key === 'splitDiff') {
          toggleDiffSplitView();
        } else {
          bodyEl.dataset[opt.key] = active ? '0' : '1';
        }
        closeDiffOptionsMenu();
      };
      menu.appendChild(btn);
    });
    document.body.appendChild(menu);
    const closeMenu = (ev) => {
      if (!menu.contains(ev.target) && ev.target !== diffGearBtn) {
        closeDiffOptionsMenu();
      }
    };
    const timerId = setTimeout(() => {
      /* v8 ignore next */
      if (getActiveDiffMenuCleanup()) document.addEventListener('click', closeMenu);
    }, 0);
    setActiveDiffMenuCleanup(() => {
      clearTimeout(timerId);
      document.removeEventListener('click', closeMenu);
      menu.remove();
    });
  };
  actionsWrap.appendChild(diffGearBtn);

  headEl.appendChild(actionsWrap);

  const filesWrap = document.createElement('div');
  filesWrap.className = 'git-diff-files';

  const cards = [];
  let expandAllToken = 0;

  function renderCardContent(card) {
    const token = card.renderToken;
    const expandCtx = (gitState.repoRoot && card.path && !card.isBinary)
      ? {
          repoPath: gitState.repoRoot,
          filePath: card.path,
          rev: card.status === 'D' ? commitBaseRev : commitHeadRev,
        }
      : null;
    if (loadMediaPreview && card.isBinary && getMediaCategory(card.path)) {
      card.bodyEl.innerHTML = '<div class="git-empty">Loading preview...</div>';
      Promise.resolve()
        .then(() => loadMediaPreview(card))
        .then((preview) => {
          if (!card.expanded || card.renderToken !== token || !card.bodyEl.isConnected) return;
          if (preview) {
            renderMediaPreview(card.bodyEl, preview, card.path);
          } else {
            renderDiffContentChunked(card.bodyEl, card.lines, () => card.expanded && card.renderToken === token, card.path, expandCtx);
          }
        })
        .catch(() => {
          if (!card.expanded || card.renderToken !== token || !card.bodyEl.isConnected) return;
          renderDiffContentChunked(card.bodyEl, card.lines, () => card.expanded && card.renderToken === token, card.path, expandCtx);
        });
      return;
    }
    renderDiffContentChunked(card.bodyEl, card.lines, () => card.expanded && card.renderToken === token, card.path, expandCtx);
  }

  function setCardExpanded(card, expanded) {
    /* v8 ignore next */
    if (card.expanded === expanded) return;
    card.expanded = expanded;
    card.renderToken += 1;
    card.el.classList.toggle('expanded', expanded);
    card.toggleBtn.textContent = expanded ? '−' : '+';
    card.toggleBtn.setAttribute('aria-expanded', expanded ? 'true' : 'false');
    card.toggleBtn.title = expanded ? 'Collapse file diff' : 'Expand file diff';
    if (expanded && !card.rendered) {
      renderCardContent(card);
      card.rendered = true;
    } else if (!expanded && card.rendered && card.lines.length > COLLAPSE_FREE_THRESHOLD) {
      card.bodyEl.textContent = '';
      card.rendered = false;
    }
  }

  setActiveHistorySplitRerender(() => {
    if (!filesWrap.isConnected) return;
    cards.forEach((card) => {
      card.renderToken += 1;
      card.bodyEl.textContent = '';
      card.rendered = false;
      if (card.expanded) {
        renderCardContent(card);
        card.rendered = true;
      }
    });
  });

  function updateExpandAllButton() {
    const allExpanded = cards.length > 0 && cards.every((c) => c.expanded);
    expandAllBtn.textContent = allExpanded ? '− Collapse All' : '＋ Expand All';
    expandAllBtn.title = allExpanded ? 'Collapse all file diffs' : 'Expand all file diffs';
  }

  const frag = document.createDocumentFragment();
  files.forEach((file) => {
    const cardEl = document.createElement('div');
    cardEl.className = 'git-diff-file';

    const fileHead = document.createElement('div');
    fileHead.className = 'git-diff-file-head';

    const toggleBtn = document.createElement('button');
    toggleBtn.type = 'button';
    toggleBtn.className = 'git-diff-file-toggle';
    toggleBtn.textContent = '+';
    toggleBtn.setAttribute('aria-expanded', 'false');
    toggleBtn.title = 'Expand file diff';

    const statusBadge = document.createElement('span');
    statusBadge.className = 'git-diff-status status-' + file.status.toLowerCase();
    statusBadge.textContent = file.status;

    const pathSpan = document.createElement('span');
    pathSpan.className = 'git-diff-file-path';
    pathSpan.textContent = file.path;
    pathSpan.title = file.path;

    fileHead.oncontextmenu = (e) => {
      e.preventDefault();
      e.stopPropagation();
      openFilePathContextMenu(e.clientX, e.clientY, file.path);
    };

    const statsSpan = document.createElement('span');
    statsSpan.className = 'git-diff-file-stats';
    if (file.isBinary) {
      const binSpan = document.createElement('span');
      binSpan.className = 'git-diff-stat-bin';
      binSpan.textContent = 'Binary';
      statsSpan.appendChild(binSpan);
    } else {
      if (file.additions > 0) {
        const addSpan = document.createElement('span');
        addSpan.className = 'git-diff-stat-add';
        addSpan.textContent = '+' + file.additions;
        statsSpan.appendChild(addSpan);
      }
      if (file.deletions > 0) {
        const delSpan = document.createElement('span');
        delSpan.className = 'git-diff-stat-del';
        delSpan.textContent = '-' + file.deletions;
        statsSpan.appendChild(delSpan);
      }
    }

    fileHead.appendChild(toggleBtn);
    fileHead.appendChild(statusBadge);
    fileHead.appendChild(pathSpan);
    fileHead.appendChild(statsSpan);

    const fileBody = document.createElement('div');
    fileBody.className = 'git-diff-file-body';

    cardEl.appendChild(fileHead);
    cardEl.appendChild(fileBody);
    frag.appendChild(cardEl);

    const card = {
      el: cardEl,
      toggleBtn,
      bodyEl: fileBody,
      path: file.path,
      status: file.status,
      isBinary: file.isBinary,
      lines: file.lines,
      expanded: false,
      rendered: false,
      renderToken: 0,
    };
    cards.push(card);

    const onToggle = (ev) => {
      ev.stopPropagation();
      expandAllToken += 1;
      setCardExpanded(card, !card.expanded);
      updateExpandAllButton();
    };
    toggleBtn.onclick = onToggle;
    fileHead.onclick = onToggle;
  });
  filesWrap.appendChild(frag);

  expandAllBtn.onclick = () => {
    expandAllToken += 1;
    const token = expandAllToken;
    const allExpanded = cards.every((c) => c.expanded);
    if (allExpanded) {
      cards.forEach((card) => setCardExpanded(card, false));
      updateExpandAllButton();
      return;
    }

    let pendingLines = 0;
    const toExpand = [];
    for (let i = 0; i < cards.length; i++) {
      if (!cards[i].expanded) {
        toExpand.push(cards[i]);
        pendingLines += Math.min(cards[i].lines.length, MAX_INITIAL_DIFF_LINES);
      }
    }

    if (pendingLines <= EXPAND_ALL_FRAME_LINE_BUDGET) {
      toExpand.forEach((card) => setCardExpanded(card, true));
      updateExpandAllButton();
      return;
    }

    let idx = 0;
    const expandBatch = () => {
      if (token !== expandAllToken || !filesWrap.isConnected) return;
      let budget = 0;
      while (idx < toExpand.length && (budget === 0 || budget < EXPAND_ALL_FRAME_LINE_BUDGET)) {
        const card = toExpand[idx++];
        setCardExpanded(card, true);
        budget += Math.min(card.lines.length, MAX_INITIAL_DIFF_LINES);
      }
      updateExpandAllButton();
      if (idx < toExpand.length) {
        requestAnimationFrame(expandBatch);
      }
    };
    expandBatch();
  };

  bodyEl.appendChild(filesWrap);
}
