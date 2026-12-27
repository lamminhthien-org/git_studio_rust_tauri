import { confirmDialog, escapeHtml, invoke, parseRustError, showToast } from './utils.js';
import { appState, getActiveRepo, gitState } from './state.js';
import { el } from './dom.js';
import { applyAppState } from './rail.js';
import { hasOrigin } from './repository.js';
import { openAccountsModal } from './accounts.js';
import { renderUnifiedDiff, getMediaCategory, renderMediaPreview } from './diff.js';
import { copyWithToast, joinRepoPath, openFilePathContextMenu, openSimpleContextMenu } from './branches-commits.js';
import { runRevertAction } from './history-actions.js';
import { openConflictModal } from './conflicts.js';
import { refreshGitStatus, runCherryPickAction, runRebaseAction } from './stashes-sync.js';

let lastCredSig = null;
let lastInProgressSig = null;
let changesListDelegated = false;
let changesDiffReqId = 0;
let changesCounts = { total: 0, included: 0, excluded: 0 };
let lastCtrlContextMenuAt = 0;

function renderCredentialsBanner(cred) {
  const activeRepo = getActiveRepo();
  if (!cred || !activeRepo) {
    if (lastCredSig === '') return;
    lastCredSig = '';
    el.credBar.innerHTML = '';
    return;
  }
  const bound = cred.boundAccount;
  const accountsSig = (appState.accounts || [])
    .map((a) => a.id + ':' + a.login + ':' + a.host)
    .join(',');
  const sig = [
    activeRepo.id || '',
    activeRepo.accountId || '',
    cred.userName || '',
    cred.userEmail || '',
    bound ? (bound.id || '') + ':' + (bound.login || '') : '',
    accountsSig,
  ].join('\u0001');
  if (sig === lastCredSig) return;
  lastCredSig = sig;

  const identity = cred.userName || '';

  el.credBar.className = bound ? 'git-cred-bar ok' : 'git-cred-bar warn';
  const accountOptions = [
    '<option value="">System Default / SSH</option>',
    ...(appState.accounts || []).map(
      (a) =>
        '<option value="' + escapeHtml(a.id) + '"' + (activeRepo.accountId === a.id ? ' selected' : '') + '>' +
          '@' + escapeHtml(a.login) + ' (' + escapeHtml(a.host) + ')' +
        '</option>'
    ),
  ].join('');

  el.credBar.innerHTML =
    '<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">' +
      '<span>🔑 Account:</span>' +
      '<select id="repoAccountBindSelect" class="git-select" style="padding:3px 7px;font-size:11.5px">' + accountOptions + '</select>' +
      (bound ? '<button id="syncRepoIdentityBtn" class="git-btn git-btn-sm" title="Set local git user.name & user.email to match this account">Sync Git Identity</button>' : '') +
      '<span style="opacity:0.85">git: ' + escapeHtml(identity || 'not configured') + '</span>' +
    '</div>' +
    '<div>' +
      '<button id="credManageAcctsBtn" class="git-btn git-btn-sm">👤 Manage Accounts</button>' +
    '</div>';

  document.getElementById('repoAccountBindSelect').onchange = async (e) => {
    const newAcctId = e.target.value || null;
    try {
      const updated = await invoke('bind_repo_account', {
        repoId: activeRepo.id,
        accountId: newAcctId,
        applyIdentity: false,
      });
      applyAppState(updated);
      await refreshGitStatus();
      showToast(newAcctId ? 'Bound GitHub account to ' + activeRepo.name : 'Using System Default / SSH for ' + activeRepo.name);
    } catch (err) {
      showToast('Failed to bind account: ' + parseRustError(err).message);
    }
  };

  const syncBtn = document.getElementById('syncRepoIdentityBtn');
  if (syncBtn) {
    syncBtn.onclick = async () => {
      try {
        const updated = await invoke('bind_repo_account', {
          repoId: activeRepo.id,
          accountId: activeRepo.accountId,
          applyIdentity: true,
        });
        applyAppState(updated);
        await refreshGitStatus();
        showToast('Updated local git user.name & user.email to match @' + bound.login);
      } catch (err) {
        showToast('Failed to sync identity: ' + parseRustError(err).message);
      }
    };
  }
  document.getElementById('credManageAcctsBtn').onclick = openAccountsModal;
}

function renderInProgressBanner(status) {
  const ip = (status && status.inProgress) || {};
  const conflictCount = status && status.conflicts ? status.conflicts.length : 0;
  const activeKind = ip.rebase
    ? 'rebase'
    : ip.cherryPick
      ? 'cherryPick'
      : ip.revert
        ? 'revert'
        : ip.merge
          ? 'merge'
          : 'none';
  const sig = activeKind + ':' + conflictCount;
  if (sig === lastInProgressSig) return;
  lastInProgressSig = sig;

  if (activeKind === 'none') {
    el.inProgressBar.classList.remove('visible');
    el.inProgressBar.innerHTML = '';
    return;
  }
  el.inProgressBar.classList.add('visible');
  const resolveBtnHtml = '<button id="gitOpenConflictPopupBtn" class="git-btn git-btn-primary git-btn-sm">⚠️ Resolve Conflicts' + (conflictCount ? ' (' + conflictCount + ')' : '') + '…</button>';
  if (ip.rebase) {
    el.inProgressBar.innerHTML =
      '<div>⚠️ <strong>Rebase in progress</strong> — resolve any conflicts, then continue or abort.</div>' +
      '<div style="display:flex;gap:6px;flex-wrap:wrap">' +
        resolveBtnHtml +
        '<button id="gitRebaseContBtn" class="git-btn git-btn-success git-btn-sm">Continue Rebase</button>' +
        '<button id="gitRebaseSkipBtn" class="git-btn git-btn-sm">Skip</button>' +
        '<button id="gitRebaseAbortBtn" class="git-btn git-btn-danger git-btn-sm">Abort Rebase</button>' +
      '</div>';
    document.getElementById('gitOpenConflictPopupBtn').onclick = () => openConflictModal('rebase');
    document.getElementById('gitRebaseContBtn').onclick = () => runRebaseAction('continue');
    document.getElementById('gitRebaseSkipBtn').onclick = () => runRebaseAction('skip');
    document.getElementById('gitRebaseAbortBtn').onclick = () => runRebaseAction('abort');
  } else if (ip.cherryPick) {
    el.inProgressBar.innerHTML =
      '<div>⚠️ <strong>Cherry-pick in progress</strong> — resolve any conflicts, then continue or abort.</div>' +
      '<div style="display:flex;gap:6px;flex-wrap:wrap">' +
        resolveBtnHtml +
        '<button id="gitCpContBtn" class="git-btn git-btn-success git-btn-sm">Continue Cherry-pick</button>' +
        '<button id="gitCpAbortBtn" class="git-btn git-btn-danger git-btn-sm">Abort Cherry-pick</button>' +
      '</div>';
    document.getElementById('gitOpenConflictPopupBtn').onclick = () => openConflictModal('cherry-pick');
    document.getElementById('gitCpContBtn').onclick = () => runCherryPickAction({ action: 'continue' });
    document.getElementById('gitCpAbortBtn').onclick = () => runCherryPickAction({ action: 'abort' });
  } else if (ip.revert) {
    el.inProgressBar.innerHTML =
      '<div>⚠️ <strong>Revert in progress</strong> — resolve any conflicts, then continue or abort.</div>' +
      '<div style="display:flex;gap:6px;flex-wrap:wrap">' +
        resolveBtnHtml +
        '<button id="gitRevertContBtn" class="git-btn git-btn-success git-btn-sm">Continue Revert</button>' +
        '<button id="gitRevertSkipBtn" class="git-btn git-btn-sm">Skip</button>' +
        '<button id="gitRevertAbortBtn" class="git-btn git-btn-danger git-btn-sm">Abort Revert</button>' +
      '</div>';
    document.getElementById('gitOpenConflictPopupBtn').onclick = () => openConflictModal('revert');
    document.getElementById('gitRevertContBtn').onclick = () => runRevertAction({ action: 'continue' });
    document.getElementById('gitRevertSkipBtn').onclick = () => runRevertAction({ action: 'skip' });
    document.getElementById('gitRevertAbortBtn').onclick = () => runRevertAction({ action: 'abort' });
  } else {
    el.inProgressBar.innerHTML =
      '<div>⚠️ <strong>Merge in progress</strong> — resolve conflicts before committing.</div>' +
      '<div style="display:flex;gap:6px;flex-wrap:wrap">' + resolveBtnHtml + '</div>';
    document.getElementById('gitOpenConflictPopupBtn').onclick = () => openConflictModal('merge');
  }
}

function updatePushButtons(status) {
  if (!status) return;
  const setBtnLabel = (btn, text) => {
    if (!btn) return;
    const span = typeof btn.querySelector === 'function' ? btn.querySelector('.git-btn-label') : null;
    if (span) {
      span.textContent = text;
    } else {
      btn.textContent = text;
    }
  };
  const origin = hasOrigin();
  const canPush = origin || !!status.upstream;
  document.getElementById('publishRepositoryBtn').style.display = origin ? 'none' : '';
  el.pushHeaderBtn.style.display = canPush ? '' : 'none';
  const pushMenuBtn = document.getElementById('gitPushMenuBtn');
  if (pushMenuBtn) pushMenuBtn.style.display = canPush ? '' : 'none';
  el.publishBtn.style.display = canPush ? '' : 'none';
  el.forcePushHeaderBtn.disabled = !canPush;
  el.forcePushBtn.disabled = !canPush;
  const needsPublish = !status.upstream;
  const aheadText = status.ahead > 0 ? ' (' + status.ahead + '↑)' : '';
  const label = needsPublish ? 'Publish Branch' : 'Push' + aheadText;
  setBtnLabel(el.pushHeaderBtn, label);
  setBtnLabel(el.publishBtn, label);
  setBtnLabel(el.pullBtn, status.behind > 0 ? 'Pull (' + status.behind + '↓)' : 'Pull');
}

function classifyFileStatus(item) {
  if (item.untracked || item.status === 'A' || item.status === '??') return 'added';
  if (item.status && item.status[0] === 'D') return 'deleted';
  return 'modified';
}

function getUnifiedChangedFiles(status) {
  const staged = (status && status.staged) || [];
  const unstaged = (status && status.unstaged) || [];
  const byPath = new Map();
  staged.forEach((item) => {
    byPath.set(item.path, {
      ...item,
      staged: true,
      kind: classifyFileStatus(item),
      pathLower: item.path.toLowerCase(),
    });
  });
  unstaged.forEach((item) => {
    if (!byPath.has(item.path)) {
      byPath.set(item.path, {
        ...item,
        staged: false,
        kind: classifyFileStatus(item),
        pathLower: item.path.toLowerCase(),
      });
    }
  });
  return Array.from(byPath.values());
}

function getIncludedFiles(status) {
  const files = getUnifiedChangedFiles(status);
  return files.filter((item) => !gitState.excludedPaths.has(item.path));
}

function updateCommitButtonState(statusOrTotal, includedCountArg) {
  let total;
  let includedCount;
  if (typeof statusOrTotal === 'number') {
    total = statusOrTotal;
    includedCount = typeof includedCountArg === 'number' ? includedCountArg : 0;
  } else {
    const files = getUnifiedChangedFiles(statusOrTotal);
    total = files.length;
    includedCount = files.filter((f) => !gitState.excludedPaths.has(f.path)).length;
  }

  if (el.commitBtn) {
    el.commitBtn.disabled = includedCount === 0;
  }
  if (el.changesSelectAllCheckbox) {
    el.changesSelectAllCheckbox.disabled = total === 0;
    el.changesSelectAllCheckbox.checked = total > 0 && includedCount === total;
    el.changesSelectAllCheckbox.indeterminate = includedCount > 0 && includedCount < total;
  }
  if (el.changesSelectAllText) {
    el.changesSelectAllText.textContent = total === 1 ? '1 changed file' : total + ' changed files';
  }
}

function renderChangesList(status) {
  bindChangesListEvents();
  const conflicts = status.conflicts || [];
  const allFiles = getUnifiedChangedFiles(status);
  const total = allFiles.length + conflicts.length;

  // Prune excludedPaths and selectedFilePaths to only paths currently in status
  const currentPaths = new Set();
  for (let i = 0; i < allFiles.length; i++) currentPaths.add(allFiles[i].path);
  const allValidPaths = new Set(currentPaths);
  for (let i = 0; i < conflicts.length; i++) allValidPaths.add(conflicts[i].path);
  for (const p of Array.from(gitState.excludedPaths)) {
    if (!currentPaths.has(p)) {
      gitState.excludedPaths.delete(p);
    }
  }
  if (!Array.isArray(gitState.selectedFilePaths)) {
    gitState.selectedFilePaths = [];
  }
  gitState.selectedFilePaths = gitState.selectedFilePaths.filter((p) => allValidPaths.has(p));
  if (gitState.selectedFilePaths.length === 0) {
    gitState.fileSelectionAnchor = -1;
  }

  el.changesCount.textContent = total ? '(' + total + ')' : '';
  if (el.changesStashAllBtn) el.changesStashAllBtn.disabled = !total;

  // Update filter option counts in a single pass
  let includedCount = 0;
  let excludedCount = 0;
  let addedCount = 0;
  let modifiedCount = 0;
  let deletedCount = 0;
  for (let i = 0; i < allFiles.length; i++) {
    const item = allFiles[i];
    if (gitState.excludedPaths.has(item.path)) excludedCount += 1;
    else includedCount += 1;
    if (item.kind === 'added') addedCount += 1;
    else if (item.kind === 'deleted') deletedCount += 1;
    else modifiedCount += 1;
  }
  changesCounts = { total: allFiles.length, included: includedCount, excluded: excludedCount };

  if (el.filterCountIncluded) el.filterCountIncluded.textContent = String(includedCount);
  if (el.filterCountExcluded) el.filterCountExcluded.textContent = String(excludedCount);
  if (el.filterCountAdded) el.filterCountAdded.textContent = String(addedCount);
  if (el.filterCountModified) el.filterCountModified.textContent = String(modifiedCount);
  if (el.filterCountDeleted) el.filterCountDeleted.textContent = String(deletedCount);

  updateCommitButtonState(allFiles.length, includedCount);

  const list = el.changesList;
  list.innerHTML = '';

  if (!total) {
    list.innerHTML = '<div class="git-empty">Working tree clean — no local changes.</div>';
    clearSelectedFileDiff();
    return;
  }

  if (gitState.selectedFile) {
    const stillChanged =
      currentPaths.has(gitState.selectedFile.path) ||
      conflicts.some((item) => item.path === gitState.selectedFile.path);
    if (!stillChanged) {
      clearSelectedFileDiff();
    }
  }

  const frag = document.createDocumentFragment();
  const selectedPath = gitState.selectedFile ? gitState.selectedFile.path : null;
  const selectedPathsSet = new Set(gitState.selectedFilePaths);
  if (selectedPath) selectedPathsSet.add(selectedPath);

  if (conflicts.length) {
    const head = document.createElement('div');
    head.className = 'git-section-head';
    head.innerHTML = '<span>Conflicts (' + conflicts.length + ')</span>';
    const resolveAllBtn = document.createElement('button');
    resolveAllBtn.type = 'button';
    resolveAllBtn.className = 'git-btn git-btn-sm changes-resolve-all-btn';
    resolveAllBtn.textContent = 'Resolve Popup…';
    head.appendChild(resolveAllBtn);
    frag.appendChild(head);

    conflicts.forEach((item) => {
      const row = document.createElement('div');
      row.className =
        'git-item' +
        (selectedPath === item.path ? ' active' : '') +
        (selectedPathsSet.has(item.path) ? ' selected' : '');
      row.dataset.path = item.path;
      row.dataset.staged = '0';
      row.dataset.untracked = item.untracked ? '1' : '0';
      row.innerHTML =
        '<span class="git-badge git-badge-U">!</span>' +
        '<span class="git-item-name"></span>' +
        '<div style="display:flex;gap:4px"><button type="button" class="git-btn git-btn-primary git-btn-sm changes-resolve-btn">Resolve</button></div>';
      row.querySelector('.git-item-name').textContent = item.path;
      frag.appendChild(row);
    });
  }

  const f = gitState.changesFilter;
  const query = (f.text || '').trim().toLowerCase();
  const hasInclusionFilter = f.included || f.excluded;
  const hasStatusFilter = f.added || f.modified || f.deleted;

  const filteredFiles = allFiles.filter((item) => {
    if (query && !item.pathLower.includes(query)) return false;
    const isExcluded = gitState.excludedPaths.has(item.path);
    if (hasInclusionFilter) {
      const matchInc = f.included && !isExcluded;
      const matchExc = f.excluded && isExcluded;
      if (!matchInc && !matchExc) return false;
    }
    if (hasStatusFilter) {
      const kind = item.kind;
      const matchKind = (f.added && kind === 'added') || (f.modified && kind === 'modified') || (f.deleted && kind === 'deleted');
      if (!matchKind) return false;
    }
    return true;
  });

  if (!filteredFiles.length && !conflicts.length) {
    list.innerHTML = '<div class="git-empty">No files match current filter.</div>';
    return;
  }

  filteredFiles.forEach((item) => {
    const row = document.createElement('div');
    row.className =
      'git-item changes-file-row' +
      (selectedPath === item.path ? ' active' : '') +
      (selectedPathsSet.has(item.path) ? ' selected' : '');
    row.dataset.path = item.path;
    row.dataset.staged = item.staged ? '1' : '0';
    row.dataset.untracked = item.untracked ? '1' : '0';

    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.className = 'changes-file-checkbox';
    checkbox.checked = !gitState.excludedPaths.has(item.path);

    const nameWrap = document.createElement('span');
    nameWrap.className = 'changes-file-path';
    nameWrap.title = item.path;
    const slashIdx = item.path.lastIndexOf('/');
    if (slashIdx >= 0) {
      const dirSpan = document.createElement('span');
      dirSpan.className = 'changes-file-dir';
      dirSpan.textContent = item.path.slice(0, slashIdx + 1);
      const baseSpan = document.createElement('strong');
      baseSpan.className = 'changes-file-name';
      baseSpan.textContent = item.path.slice(slashIdx + 1);
      nameWrap.appendChild(dirSpan);
      nameWrap.appendChild(baseSpan);
    } else {
      const baseSpan = document.createElement('strong');
      baseSpan.className = 'changes-file-name';
      baseSpan.textContent = item.path;
      nameWrap.appendChild(baseSpan);
    }

    const actions = document.createElement('div');
    actions.className = 'changes-file-actions';

    const discardBtn = document.createElement('button');
    discardBtn.type = 'button';
    discardBtn.className = 'git-btn git-btn-danger git-btn-sm changes-discard-btn';
    discardBtn.textContent = '↩';
    discardBtn.title = 'Discard changes';
    actions.appendChild(discardBtn);

    const kind = item.kind;
    const statusIcon = document.createElement('span');
    statusIcon.className = 'changes-status-icon changes-status-' + kind;
    statusIcon.textContent = kind === 'added' ? '+' : kind === 'deleted' ? '−' : '•';
    statusIcon.title = kind === 'added' ? 'New file' : kind === 'deleted' ? 'Deleted file' : 'Modified file';
    actions.appendChild(statusIcon);

    row.appendChild(checkbox);
    row.appendChild(nameWrap);
    row.appendChild(actions);
    frag.appendChild(row);
  });

  list.appendChild(frag);
}

function bindChangesListEvents() {
  if (changesListDelegated || !el.changesList) return;
  changesListDelegated = true;

  el.changesList.addEventListener('click', (e) => {
    const target = e.target;
    if (target.closest('.changes-file-checkbox')) return;
    if (target.closest('.changes-resolve-all-btn')) {
      openConflictModal();
      return;
    }
    const resolveBtn = target.closest('.changes-resolve-btn');
    if (resolveBtn) {
      e.stopPropagation();
      const row = resolveBtn.closest('.git-item[data-path]');
      if (row) openConflictModal(null, row.dataset.path);
      return;
    }
    const discardBtn = target.closest('.changes-discard-btn');
    if (discardBtn) {
      e.stopPropagation();
      const row = discardBtn.closest('.changes-file-row[data-path]');
      if (row) discardFile(row.dataset.path, row.dataset.untracked === '1');
      return;
    }
    const row = target.closest('.git-item[data-path]');
    if (row) {
      if (e.ctrlKey && Date.now() - lastCtrlContextMenuAt < 100) {
        return;
      }
      handleChangedFileRowClick(row, e);
    }
  });

  el.changesList.addEventListener('change', (e) => {
    const checkbox = e.target;
    if (!checkbox || !checkbox.classList.contains('changes-file-checkbox')) return;
    const row = checkbox.closest('.changes-file-row[data-path]');
    if (!row) return;
    const filePath = row.dataset.path;
    const isChecked = checkbox.checked;
    const selectedPaths = Array.isArray(gitState.selectedFilePaths) ? gitState.selectedFilePaths : [];
    const targetPaths =
      selectedPaths.length > 1 && selectedPaths.includes(filePath)
        ? selectedPaths
        : [filePath];
    applyFileInclusionChange(targetPaths, isChecked);
  });

  el.changesList.addEventListener('contextmenu', (e) => {
    const row = e.target && e.target.closest('.git-item[data-path]');
    if (!row) return;
    // On macOS, Ctrl+Left-Click triggers `contextmenu` instead of `click`.
    // Treat Ctrl+Left-Click as multi-select toggle rather than opening the context menu.
    if (e.ctrlKey && e.button === 0) {
      e.preventDefault();
      e.stopPropagation();
      lastCtrlContextMenuAt = Date.now();
      handleChangedFileRowClick(row, e);
      return;
    }
    if (!row.classList.contains('changes-file-row')) return;
    e.preventDefault();
    e.stopPropagation();
    const filePath = row.dataset.path;
    const selectedPaths = Array.isArray(gitState.selectedFilePaths) ? gitState.selectedFilePaths : [];
    if (selectedPaths.length > 1 && selectedPaths.includes(filePath)) {
      openMultiFileContextMenu(e.clientX, e.clientY, selectedPaths);
      return;
    }
    const rows = el.changesList ? Array.from(el.changesList.querySelectorAll('.git-item[data-path]')) : [];
    gitState.selectedFilePaths = [filePath];
    gitState.fileSelectionAnchor = rows.indexOf(row);
    updateChangedFileRowSelection();
    openFilePathContextMenu(e.clientX, e.clientY, filePath);
  });
}

function clearBrowserTextSelection() {
  if (window.getSelection) {
    const sel = window.getSelection();
    if (sel && sel.removeAllRanges) sel.removeAllRanges();
  }
}

function handleChangedFileRowClick(row, e) {
  const filePath = row.dataset.path;
  const rows = el.changesList ? Array.from(el.changesList.querySelectorAll('.git-item[data-path]')) : [];
  const idx = rows.indexOf(row);
  if (!Array.isArray(gitState.selectedFilePaths)) {
    gitState.selectedFilePaths = [];
  }

  if (e && e.shiftKey && gitState.fileSelectionAnchor >= 0 && idx >= 0) {
    clearBrowserTextSelection();
    const start = Math.min(gitState.fileSelectionAnchor, idx);
    const end = Math.max(gitState.fileSelectionAnchor, idx);
    gitState.selectedFilePaths = rows.slice(start, end + 1).map((r) => r.dataset.path);
    if (gitState.selectedFilePaths.length > 1) {
      selectMultipleChangedFiles(gitState.selectedFilePaths, filePath);
    } else {
      selectChangedFile(filePath, row.dataset.staged === '1', row.dataset.untracked === '1');
    }
  } else if (e && (e.metaKey || e.ctrlKey)) {
    clearBrowserTextSelection();
    if (gitState.selectedFile && gitState.selectedFilePaths.length === 0) {
      gitState.selectedFilePaths = [gitState.selectedFile.path];
    }
    const exists = gitState.selectedFilePaths.includes(filePath);
    if (exists) {
      gitState.selectedFilePaths = gitState.selectedFilePaths.filter((p) => p !== filePath);
    } else {
      gitState.selectedFilePaths = [...gitState.selectedFilePaths, filePath];
    }
    gitState.fileSelectionAnchor = idx;
    if (gitState.selectedFilePaths.length > 1) {
      const activePath = !exists
        ? filePath
        : gitState.selectedFilePaths[gitState.selectedFilePaths.length - 1];
      selectMultipleChangedFiles(gitState.selectedFilePaths, activePath);
    } else if (gitState.selectedFilePaths.length === 1) {
      const onlyPath = gitState.selectedFilePaths[0];
      const onlyRow = rows.find((r) => r.dataset.path === onlyPath);
      if (onlyRow) {
        selectChangedFile(onlyPath, onlyRow.dataset.staged === '1', onlyRow.dataset.untracked === '1');
      } else {
        updateChangedFileRowSelection();
      }
    } else {
      clearSelectedFileDiff();
      updateChangedFileRowSelection();
    }
  } else {
    gitState.selectedFilePaths = [filePath];
    gitState.fileSelectionAnchor = idx;
    selectChangedFile(filePath, row.dataset.staged === '1', row.dataset.untracked === '1');
  }
}

function selectAllChangedFiles() {
  if (!el.changesList) return false;
  const rows = Array.from(el.changesList.querySelectorAll('.git-item[data-path]'));
  if (!rows.length) return false;
  clearBrowserTextSelection();
  gitState.selectedFilePaths = rows.map((r) => r.dataset.path);
  gitState.fileSelectionAnchor = 0;
  if (rows.length > 1) {
    const activePath =
      gitState.selectedFile && gitState.selectedFilePaths.includes(gitState.selectedFile.path)
        ? gitState.selectedFile.path
        : rows[0].dataset.path;
    selectMultipleChangedFiles(gitState.selectedFilePaths, activePath);
  } else {
    const firstRow = rows[0];
    selectChangedFile(firstRow.dataset.path, firstRow.dataset.staged === '1', firstRow.dataset.untracked === '1');
  }
  return true;
}

function applyFileInclusionChange(filePaths, isChecked) {
  const pathSet = new Set(filePaths);
  const rows = el.changesList ? Array.from(el.changesList.querySelectorAll('.changes-file-row[data-path]')) : [];
  const rowByPath = new Map();
  for (let i = 0; i < rows.length; i++) {
    rowByPath.set(rows[i].dataset.path, rows[i]);
  }

  for (const filePath of pathSet) {
    const wasExcluded = gitState.excludedPaths.has(filePath);
    if (isChecked) {
      if (wasExcluded) {
        gitState.excludedPaths.delete(filePath);
        changesCounts.included += 1;
        changesCounts.excluded = Math.max(0, changesCounts.excluded - 1);
      }
    } else if (!wasExcluded) {
      gitState.excludedPaths.add(filePath);
      changesCounts.excluded += 1;
      changesCounts.included = Math.max(0, changesCounts.included - 1);
    }
    const row = rowByPath.get(filePath);
    if (row) {
      const cb = row.querySelector('.changes-file-checkbox');
      if (cb) cb.checked = isChecked;
    }
  }

  if (el.filterCountIncluded) el.filterCountIncluded.textContent = String(changesCounts.included);
  if (el.filterCountExcluded) el.filterCountExcluded.textContent = String(changesCounts.excluded);
  updateCommitButtonState(changesCounts.total, changesCounts.included);

  const f = gitState.changesFilter;
  if (f.included || f.excluded) {
    const isExcluded = !isChecked;
    const stillMatches = (f.included && !isExcluded) || (f.excluded && isExcluded);
    if (!stillMatches) {
      for (const filePath of pathSet) {
        const row = rowByPath.get(filePath);
        if (row) row.remove();
      }
      if (el.changesList && !el.changesList.querySelector('.git-item')) {
        el.changesList.innerHTML = '<div class="git-empty">No files match current filter.</div>';
      }
    }
  }
}

function openMultiFileContextMenu(x, y, selectedPaths) {
  const count = selectedPaths.length;
  const rows = el.changesList ? Array.from(el.changesList.querySelectorAll('.changes-file-row[data-path]')) : [];
  const rowByPath = new Map();
  for (let i = 0; i < rows.length; i++) {
    rowByPath.set(rows[i].dataset.path, rows[i]);
  }
  const anyExcluded = selectedPaths.some((p) => gitState.excludedPaths.has(p));
  const anyIncluded = selectedPaths.some((p) => !gitState.excludedPaths.has(p));
  const absPaths = selectedPaths.map((p) => joinRepoPath(p)).join('\n');
  const relPaths = selectedPaths.join('\n');

  const items = [];
  if (anyExcluded) {
    items.push({
      label: 'Include ' + count + ' Files in Commit',
      onClick: () => applyFileInclusionChange(selectedPaths, true),
    });
  }
  if (anyIncluded) {
    items.push({
      label: 'Exclude ' + count + ' Files from Commit',
      onClick: () => applyFileInclusionChange(selectedPaths, false),
    });
  }
  items.push({ sep: true });
  items.push({
    label: 'Discard ' + count + ' Files…',
    danger: true,
    onClick: () => {
      const fileItems = selectedPaths.map((p) => {
        const r = rowByPath.get(p);
        return { path: p, untracked: r ? r.dataset.untracked === '1' : false };
      });
      discardMultipleFiles(fileItems);
    },
  });
  items.push({ sep: true });
  items.push({
    label: 'Copy ' + count + ' File Paths',
    onClick: () => copyWithToast(absPaths, 'Copied ' + count + ' file paths'),
  });
  items.push({
    label: 'Copy ' + count + ' Relative File Paths',
    onClick: () => copyWithToast(relPaths, 'Copied ' + count + ' relative file paths'),
  });

  openSimpleContextMenu(x, y, count + ' files selected', items);
}

function updateChangedFileRowSelection() {
  if (!el.changesList) return;
  const selectedSet = new Set(Array.isArray(gitState.selectedFilePaths) ? gitState.selectedFilePaths : []);
  const activePath = gitState.selectedFile ? gitState.selectedFile.path : null;
  const rows = el.changesList.querySelectorAll('.git-item[data-path]');
  for (let i = 0; i < rows.length; i++) {
    const p = rows[i].dataset.path;
    rows[i].classList.toggle('selected', selectedSet.has(p));
    rows[i].classList.toggle('active', activePath === p);
  }
}

function updateActiveChangeRow(filePath) {
  if (!el.changesList) return;
  if (!Array.isArray(gitState.selectedFilePaths) || gitState.selectedFilePaths.length === 0) {
    gitState.selectedFilePaths = filePath ? [filePath] : [];
  }
  updateChangedFileRowSelection();
}

const MAX_MULTI_DIFF_FILES = 30;

async function selectMultipleChangedFiles(selectedPaths, primaryPath) {
  const reqId = ++changesDiffReqId;
  const repoRoot = gitState.repoRoot;
  const rows = el.changesList ? Array.from(el.changesList.querySelectorAll('.git-item[data-path]')) : [];
  const rowByPath = new Map();
  for (let i = 0; i < rows.length; i++) {
    rowByPath.set(rows[i].dataset.path, rows[i]);
  }

  const items = selectedPaths.map((p) => {
    const r = rowByPath.get(p);
    return {
      path: p,
      staged: r ? r.dataset.staged === '1' : false,
      untracked: r ? r.dataset.untracked === '1' : false,
    };
  });

  const activeItem = items.find((it) => it.path === primaryPath) || items[0] || null;
  gitState.selectedFile = activeItem
    ? { path: activeItem.path, staged: activeItem.staged, untracked: activeItem.untracked }
    : null;
  updateChangedFileRowSelection();

  const count = items.length;
  if (el.changesDiffHead) {
    el.changesDiffHead.textContent = count + ' files selected';
  }
  if (!el.changesDiffBody) return;

  const summary = document.createElement('div');
  summary.className = 'git-multi-summary changes-multi-summary';

  const renderSummaryHeader = () => {
    const anyExcluded = selectedPaths.some((p) => gitState.excludedPaths.has(p));
    const anyIncluded = selectedPaths.some((p) => !gitState.excludedPaths.has(p));
    let head = summary.querySelector('.git-multi-summary-head');
    if (!head) {
      head = document.createElement('div');
      head.className = 'git-multi-summary-head';
      summary.insertBefore(head, summary.firstChild);
    }
    head.innerHTML =
      '<span>' + count + ' files selected</span>' +
      '<div class="changes-multi-summary-actions">' +
        (anyExcluded ? '<button type="button" class="git-btn git-btn-sm changes-multi-include-btn">Include All</button>' : '') +
        (anyIncluded ? '<button type="button" class="git-btn git-btn-sm changes-multi-exclude-btn">Exclude All</button>' : '') +
        '<button type="button" class="git-btn git-btn-danger git-btn-sm changes-multi-discard-btn">Discard ' + count + ' Files…</button>' +
      '</div>';

    const incBtn = head.querySelector('.changes-multi-include-btn');
    if (incBtn) {
      incBtn.onclick = () => {
        applyFileInclusionChange(selectedPaths, true);
        renderSummaryHeader();
      };
    }
    const excBtn = head.querySelector('.changes-multi-exclude-btn');
    if (excBtn) {
      excBtn.onclick = () => {
        applyFileInclusionChange(selectedPaths, false);
        renderSummaryHeader();
      };
    }
    const discBtn = head.querySelector('.changes-multi-discard-btn');
    if (discBtn) {
      discBtn.onclick = () => discardMultipleFiles(items);
    }
  };

  renderSummaryHeader();

  const summaryList = document.createElement('div');
  summaryList.className = 'git-multi-summary-list';
  items.forEach((item, index) => {
    const rowEl = document.createElement('div');
    rowEl.className = 'git-multi-summary-row changes-multi-summary-row';
    const stateLabel = item.staged ? 'staged' : item.untracked ? 'untracked' : 'unstaged';
    rowEl.innerHTML =
      '<span class="git-multi-summary-sha">' + escapeHtml(stateLabel) + '</span>' +
      '<span class="changes-multi-summary-path">' + escapeHtml(item.path) + '</span>';
    rowEl.onclick = () => {
      const targetSection = el.changesDiffBody && el.changesDiffBody.querySelector('[data-multi-diff-idx="' + index + '"]');
      if (targetSection && typeof targetSection.scrollIntoView === 'function') {
        targetSection.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    };
    summaryList.appendChild(rowEl);
  });
  summary.appendChild(summaryList);

  const diffsWrap = document.createElement('div');
  diffsWrap.className = 'changes-multi-diffs';
  diffsWrap.innerHTML = '<div class="git-empty">Loading diffs for ' + count + ' files...</div>';

  el.changesDiffBody.innerHTML = '';
  el.changesDiffBody.appendChild(summary);
  el.changesDiffBody.appendChild(diffsWrap);

  const diffItems = items.slice(0, MAX_MULTI_DIFF_FILES);
  const results = await Promise.all(
    diffItems.map(async (item) => {
      try {
        const mediaCat = getMediaCategory(item.path);
        if (mediaCat) {
          try {
            const preview = await invoke('git_read_media_preview', {
              repoPath: repoRoot,
              filePath: item.path,
              rev: item.staged ? ':0' : null,
            });
            return { item, preview, diff: null, error: null };
          } catch (_) {
            // Fall back to unified diff
          }
        }
        const diff = await invoke('git_diff', {
          repoPath: repoRoot,
          filePath: item.path,
          staged: item.staged,
          untracked: item.untracked,
        });
        return { item, preview: null, diff, error: null };
      } catch (err) {
        return { item, preview: null, diff: null, error: parseRustError(err).message };
      }
    })
  );

  if (reqId !== changesDiffReqId || gitState.repoRoot !== repoRoot) return;

  diffsWrap.innerHTML = '';
  if (items.length > MAX_MULTI_DIFF_FILES) {
    const notice = document.createElement('div');
    notice.className = 'git-empty';
    notice.textContent = 'Showing diffs for first ' + MAX_MULTI_DIFF_FILES + ' of ' + items.length + ' selected files.';
    diffsWrap.appendChild(notice);
  }

  results.forEach((res, index) => {
    const section = document.createElement('div');
    section.className = 'changes-multi-file-section';
    section.dataset.multiDiffIdx = String(index);

    const fileHead = document.createElement('div');
    fileHead.className = 'changes-multi-file-head';
    const stateLabel = res.item.staged ? ' (staged)' : res.item.untracked ? ' (untracked)' : ' (unstaged)';
    fileHead.textContent = res.item.path + stateLabel;

    const fileBody = document.createElement('div');
    fileBody.className = 'changes-multi-file-body';

    if (res.error) {
      fileBody.innerHTML = '<div class="git-empty error">' + escapeHtml(res.error) + '</div>';
    } else if (res.preview) {
      renderMediaPreview(fileBody, res.preview, res.item.path);
    } else {
      renderUnifiedDiff(fileBody, res.diff, res.item.path, {
        repoPath: repoRoot,
        filePath: res.item.path,
        rev: res.item.staged ? ':0' : null,
      });
    }

    section.appendChild(fileHead);
    section.appendChild(fileBody);
    diffsWrap.appendChild(section);
  });
}

async function selectChangedFile(filePath, staged, untracked) {
  const reqId = ++changesDiffReqId;
  const repoRoot = gitState.repoRoot;
  gitState.selectedFile = { path: filePath, staged, untracked };
  updateActiveChangeRow(filePath);
  el.changesDiffHead.textContent = filePath + (staged ? ' (staged)' : untracked ? ' (untracked)' : ' (unstaged)');
  el.changesDiffBody.innerHTML = '<div class="git-empty">Loading diff...</div>';
  try {
    const mediaCat = getMediaCategory(filePath);
    if (mediaCat) {
      try {
        const preview = await invoke('git_read_media_preview', {
          repoPath: repoRoot,
          filePath,
          rev: staged ? ':0' : null,
        });
        if (reqId !== changesDiffReqId || gitState.repoRoot !== repoRoot) return;
        renderMediaPreview(el.changesDiffBody, preview, filePath);
        return;
      } catch (_) {
        // Fall back to unified diff (e.g. deleted file or >25MB)
      }
    }
    const diff = await invoke('git_diff', {
      repoPath: repoRoot,
      filePath,
      staged,
      untracked,
    });
    if (reqId !== changesDiffReqId || gitState.repoRoot !== repoRoot) return;
    renderUnifiedDiff(el.changesDiffBody, diff, filePath, {
      repoPath: repoRoot,
      filePath,
      rev: staged ? ':0' : null,
    });
  } catch (err) {
    if (reqId !== changesDiffReqId || gitState.repoRoot !== repoRoot) return;
    el.changesDiffBody.innerHTML = '<div class="git-empty error">' + escapeHtml(parseRustError(err).message) + '</div>';
  }
}

function clearSelectedFileDiff() {
  changesDiffReqId += 1;
  gitState.selectedFile = null;
  if (el.changesDiffHead) {
    el.changesDiffHead.textContent = 'Select a file to view code changes';
  }
  if (el.changesDiffBody) {
    el.changesDiffBody.innerHTML = '<div class="git-empty">Select a changed file on the left.</div>';
  }
}

async function discardFile(filePath, untracked) {
  if (!(await confirmDialog('Discard changes to ' + filePath + '?', { title: 'Discard Changes' }))) return;
  try {
    await invoke('git_discard', { repoPath: gitState.repoRoot, filePath, untracked });
    if (gitState.selectedFile && gitState.selectedFile.path === filePath) {
      clearSelectedFileDiff();
    }
    await refreshGitStatus();
    showToast('Discarded changes in ' + filePath);
  } catch (err) {
    showToast('Error: ' + parseRustError(err).message);
  }
}

async function discardMultipleFiles(fileItems) {
  if (!fileItems || !fileItems.length) return;
  if (!(await confirmDialog('Discard changes to ' + fileItems.length + ' files?', { title: 'Discard Changes' }))) return;
  try {
    for (let i = 0; i < fileItems.length; i++) {
      const item = fileItems[i];
      await invoke('git_discard', {
        repoPath: gitState.repoRoot,
        filePath: item.path,
        untracked: !!item.untracked,
      });
    }
    const discardedSet = new Set(fileItems.map((item) => item.path));
    if (gitState.selectedFile && discardedSet.has(gitState.selectedFile.path)) {
      clearSelectedFileDiff();
    }
    gitState.selectedFilePaths = (gitState.selectedFilePaths || []).filter((p) => !discardedSet.has(p));
    await refreshGitStatus();
    showToast('Discarded changes in ' + fileItems.length + ' files');
  } catch (err) {
    showToast('Error: ' + parseRustError(err).message);
  }
}

export { getIncludedFiles, getUnifiedChangedFiles, renderChangesList, renderCredentialsBanner, renderInProgressBanner, selectAllChangedFiles, updateCommitButtonState, updatePushButtons };
