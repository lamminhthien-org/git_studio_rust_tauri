import { parseCommitPreamble } from './commit-parser.js';

function getAuthorInitials(name) {
  /* v8 ignore next */
  const parts = String(name || '?').trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
  }
  /* v8 ignore next */
  return (parts[0] || '?').slice(0, 2).toUpperCase();
}

function getAvatarColor(name) {
  const palette = ['#2563eb', '#7c3aed', '#db2777', '#059669', '#d97706', '#0891b2', '#4f46e5'];
  let hash = 0;
  for (let i = 0; i < name.length; i += 1) {
    hash = ((hash << 5) - hash + name.charCodeAt(i)) | 0;
  }
  return palette[Math.abs(hash) % palette.length];
}

export function buildCommitDetailCard(preambleLines, files) {
  const meta = parseCommitPreamble(preambleLines);
  const totalAdded = files.reduce((sum, f) => sum + (f.additions || 0), 0);
  const totalRemoved = files.reduce((sum, f) => sum + (f.deletions || 0), 0);

  const card = document.createElement('div');
  card.className = 'git-commit-detail-card';

  const headerRow = document.createElement('div');
  headerRow.className = 'git-commit-detail-header';

  const titleEl = document.createElement('div');
  titleEl.className = 'git-commit-detail-title';
  titleEl.textContent = meta.subject || 'Commit details';
  headerRow.appendChild(titleEl);

  const collapseBtn = document.createElement('button');
  collapseBtn.type = 'button';
  collapseBtn.className = 'git-commit-detail-collapse-btn';
  collapseBtn.title = 'Toggle commit details';
  collapseBtn.innerHTML =
    '<svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">' +
      '<path d="M8 1.5l-2.5 2.5h1.75v2h1.5V4h1.75L8 1.5zm0 13l2.5-2.5H8.75v-2h-1.5v2H5.5L8 14.5zM2 7.5h12v1H2v-1z"/>' +
    '</svg>';
  collapseBtn.onclick = () => {
    card.classList.toggle('collapsed');
  };
  headerRow.appendChild(collapseBtn);
  card.appendChild(headerRow);

  const detailsWrap = document.createElement('div');
  detailsWrap.className = 'git-commit-detail-rows';

  if (meta.authorName || meta.authorEmail) {
    const authorRow = document.createElement('div');
    authorRow.className = 'git-commit-detail-row';

    const avatar = document.createElement('span');
    avatar.className = 'git-commit-avatar';
    avatar.style.backgroundColor = getAvatarColor(meta.authorName || meta.authorEmail);
    avatar.textContent = getAuthorInitials(meta.authorName || meta.authorEmail);
    authorRow.appendChild(avatar);

    const authorText = document.createElement('span');
    authorText.className = 'git-commit-author-text';
    authorText.textContent = meta.authorEmail
      ? meta.authorName + ' <' + meta.authorEmail + '>'
      : meta.authorName;
    authorRow.appendChild(authorText);

    detailsWrap.appendChild(authorRow);
  }

  if (meta.sha) {
    const shaRow = document.createElement('div');
    shaRow.className = 'git-commit-detail-row';

    const shaIcon = document.createElement('span');
    shaIcon.className = 'git-commit-detail-icon';
    shaIcon.innerHTML =
      '<svg width="15" height="15" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">' +
        '<path d="M10.5 7.75a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0Zm1.43.75a4.002 4.002 0 0 1-7.86 0H.75a.75.75 0 1 1 0-1.5h3.32a4.002 4.002 0 0 1 7.86 0h3.32a.75.75 0 1 1 0 1.5Zm-1.43-.75a2.5 2.5 0 1 0-5 0 2.5 2.5 0 0 0 5 0Z"/>' +
      '</svg>';
    shaRow.appendChild(shaIcon);

    const shaText = document.createElement('span');
    shaText.className = 'git-commit-sha-text';
    shaText.textContent = meta.sha;
    shaRow.appendChild(shaText);

    const copyBtn = document.createElement('button');
    copyBtn.type = 'button';
    copyBtn.className = 'git-commit-copy-btn';
    copyBtn.title = 'Copy commit SHA';
    const copyIconSvg =
      '<svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">' +
        '<path d="M0 6.75C0 5.784.784 5 1.75 5h1.5a.75.75 0 0 1 0 1.5h-1.5a.25.25 0 0 0-.25.25v7.5c0 .138.112.25.25.25h7.5a.25.25 0 0 0 .25-.25v-1.5a.75.75 0 0 1 1.5 0v1.5A1.75 1.75 0 0 1 9.25 16h-7.5A1.75 1.75 0 0 1 0 14.25Z"/>' +
        '<path d="M5 1.75C5 .784 5.784 0 6.75 0h7.5C15.216 0 16 .784 16 1.75v7.5A1.75 1.75 0 0 1 14.25 11h-7.5A1.75 1.75 0 0 1 5 9.25Zm1.75-.25a.25.25 0 0 0-.25.25v7.5c0 .138.112.25.25.25h7.5a.25.25 0 0 0 .25-.25v-7.5a.25.25 0 0 0-.25-.25Z"/>' +
      '</svg>';
    const checkIconSvg =
      '<svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">' +
        '<path d="M13.78 4.22a.75.75 0 0 1 0 1.06l-7.25 7.25a.75.75 0 0 1-1.06 0L2.22 9.28a.751.751 0 0 1 .018-1.042.751.751 0 0 1 1.042-.018L6 10.94l6.72-6.72a.75.75 0 0 1 1.06 0Z"/>' +
      '</svg>';
    copyBtn.innerHTML = copyIconSvg;
    copyBtn.onclick = () => {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(meta.sha).catch(() => {});
      }
      copyBtn.innerHTML = checkIconSvg;
      copyBtn.classList.add('copied');
      setTimeout(() => {
        copyBtn.innerHTML = copyIconSvg;
        copyBtn.classList.remove('copied');
      }, 1500);
    };
    shaRow.appendChild(copyBtn);

    detailsWrap.appendChild(shaRow);
  }

  const statsRow = document.createElement('div');
  statsRow.className = 'git-commit-detail-row';

  const statsIcon = document.createElement('span');
  statsIcon.className = 'git-commit-detail-icon';
  statsIcon.textContent = '±';
  statsRow.appendChild(statsIcon);

  const addedSpan = document.createElement('span');
  addedSpan.className = 'git-commit-stat-added';
  addedSpan.textContent = totalAdded + (totalAdded === 1 ? ' added line' : ' added lines');
  statsRow.appendChild(addedSpan);

  const removedSpan = document.createElement('span');
  removedSpan.className = 'git-commit-stat-removed';
  removedSpan.textContent = totalRemoved + (totalRemoved === 1 ? ' removed line' : ' removed lines');
  statsRow.appendChild(removedSpan);

  detailsWrap.appendChild(statsRow);

  if (meta.bodyLines.length) {
    const bodyMsg = document.createElement('div');
    bodyMsg.className = 'git-commit-detail-body';
    bodyMsg.textContent = meta.bodyLines.join('\n');
    detailsWrap.appendChild(bodyMsg);
  }

  card.appendChild(detailsWrap);

  const filesBar = document.createElement('div');
  filesBar.className = 'git-commit-files-bar';
  const filesCount = document.createElement('span');
  filesCount.className = 'git-commit-files-bar-count';
  filesCount.textContent = files.length + (files.length === 1 ? ' changed file' : ' changed files');
  filesBar.appendChild(filesCount);

  if (files.length) {
    const firstFile = document.createElement('span');
    firstFile.className = 'git-commit-files-bar-path';
    firstFile.textContent = files[0].path;
    firstFile.title = files[0].path;
    filesBar.appendChild(firstFile);
  }

  card.appendChild(filesBar);
  return card;
}

export function buildHistoryDiffHeaderActions(fileCount, bodyEl, {
  diffState,
  toggleDiffSplitView,
  toggleDiffWrapLines,
  openDiffOptionsMenu,
}) {
  const actionsWrap = document.createElement('div');
  actionsWrap.className = 'git-diff-head-actions';

  const countSpan = document.createElement('span');
  countSpan.className = 'git-diff-file-count';
  countSpan.textContent = fileCount + (fileCount === 1 ? ' file' : ' files');
  actionsWrap.appendChild(countSpan);

  const splitBtn = document.createElement('button');
  splitBtn.type = 'button';
  splitBtn.className = 'git-btn git-btn-sm git-diff-split-btn' + (diffState.splitView ? ' active' : '');
  splitBtn.textContent = 'Split';
  splitBtn.title = 'Toggle split (side-by-side) diff view';
  splitBtn.setAttribute('aria-pressed', diffState.splitView ? 'true' : 'false');
  splitBtn.onclick = toggleDiffSplitView;
  actionsWrap.appendChild(splitBtn);

  const wrapBtn = document.createElement('button');
  wrapBtn.type = 'button';
  wrapBtn.className = 'git-btn git-btn-sm git-diff-wrap-btn' + (diffState.wrapLines ? ' active' : '');
  wrapBtn.textContent = 'Wrap';
  wrapBtn.title = 'Toggle line wrapping';
  wrapBtn.setAttribute('aria-pressed', diffState.wrapLines ? 'true' : 'false');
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
    openDiffOptionsMenu(diffGearBtn, bodyEl);
  };
  actionsWrap.appendChild(diffGearBtn);

  return { actionsWrap, expandAllBtn };
}
