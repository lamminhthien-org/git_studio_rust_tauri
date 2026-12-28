import { confirmDialog, debounce, invoke, parseRustError, showToast } from '../utils.js';
import { getActiveRepo, gitState } from '../state.js';
import { el } from '../dom.js';
import { withLoading } from '../repository.js';
import { getIncludedFiles, getUnifiedChangedFiles, renderChangesList } from '../changes.js';
import { refreshAllGit } from '../stashes-sync.js';

async function runWithToast(fn, errorPrefix) {
  try {
    return await fn();
  } catch (err) {
    showToast(`${errorPrefix}: ${parseRustError(err).message}`);
  }
}

const commitGearBtn = document.getElementById('gitCommitGearBtn');
const commitGearMenu = document.getElementById('gitCommitGearMenu');
const coAuthorsToggleBtn = document.getElementById('gitCoAuthorsToggleBtn');
const coAuthorsRow = document.getElementById('gitCoAuthorsRow');
const coAuthorsInput = document.getElementById('gitCoAuthorsInput');
const coAuthorsPopover = document.getElementById('gitCoAuthorsPopover');

export function closeCommitGearMenu() {
  if (!commitGearMenu || commitGearMenu.style.display === 'none') return false;
  commitGearMenu.style.display = 'none';
  if (commitGearBtn) commitGearBtn.setAttribute('aria-expanded', 'false');
  return true;
}

export function closeCoAuthorsPopover() {
  if (!coAuthorsPopover || coAuthorsPopover.style.display === 'none') return false;
  coAuthorsPopover.style.display = 'none';
  return true;
}

export function isCoAuthorsInput(target) {
  return Boolean(coAuthorsInput && target === coAuthorsInput);
}

if (commitGearBtn && commitGearMenu) {
  commitGearBtn.onclick = (e) => {
    e.stopPropagation();
    const isOpen = commitGearMenu.style.display !== 'none';
    commitGearMenu.style.display = isOpen ? 'none' : 'block';
    commitGearBtn.setAttribute('aria-expanded', isOpen ? 'false' : 'true');
  };
  document.addEventListener('click', (e) => {
    if (commitGearMenu.style.display !== 'none' && !commitGearMenu.contains(e.target) && e.target !== commitGearBtn) {
      commitGearMenu.style.display = 'none';
      commitGearBtn.setAttribute('aria-expanded', 'false');
    }
  });
}

function getCoAuthorSuggestions(query) {
  const q = (query || '').replace(/^@/, '').trim().toLowerCase();
  const list = [];
  const seen = new Set();
  (gitState.commits || []).forEach((c) => {
    const email = (c.authorEmail || c.email || '').trim();
    const name = (c.author || c.authorName || '').trim();
    if (email && !seen.has(email.toLowerCase())) {
      seen.add(email.toLowerCase());
      list.push({ name: name || email, email });
    }
  });
  return list.filter((item) => !q || item.name.toLowerCase().includes(q) || item.email.toLowerCase().includes(q)).slice(0, 8);
}

function addCoAuthorToken(author) {
  const trailer = `${author.name} <${author.email}>`;
  const existing = coAuthorsInput.value.split(',').map((s) => s.trim()).filter(Boolean);
  if (!existing.includes(trailer)) {
    existing.push(trailer);
    coAuthorsInput.value = existing.join(', ');
  }
  coAuthorsPopover.style.display = 'none';
}

function renderCoAuthorsPopover() {
  if (!coAuthorsPopover || !coAuthorsInput) return;
  const lastPart = coAuthorsInput.value.split(',').pop() || '';
  const suggestions = getCoAuthorSuggestions(lastPart);
  if (!suggestions.length) {
    coAuthorsPopover.style.display = 'none';
    return;
  }
  coAuthorsPopover.innerHTML = '';
  suggestions.forEach((s) => {
    const item = document.createElement('button');
    item.type = 'button';
    item.className = 'ghd-dropdown-item';
    item.textContent = `${s.name} <${s.email}>`;
    item.onclick = () => addCoAuthorToken(s);
    coAuthorsPopover.appendChild(item);
  });
  coAuthorsPopover.style.display = 'block';
}

if (coAuthorsToggleBtn && coAuthorsRow) {
  coAuthorsToggleBtn.onclick = () => {
    const open = coAuthorsRow.style.display !== 'none';
    coAuthorsRow.style.display = open ? 'none' : 'block';
    if (!open && coAuthorsInput) {
      coAuthorsInput.focus();
      renderCoAuthorsPopover();
    }
  };
}

if (coAuthorsInput) {
  coAuthorsInput.oninput = debounce(renderCoAuthorsPopover, 100);
  coAuthorsInput.onfocus = renderCoAuthorsPopover;
  document.addEventListener('click', (e) => {
    if (coAuthorsPopover && coAuthorsPopover.style.display !== 'none' && !coAuthorsRow.contains(e.target)) {
      coAuthorsPopover.style.display = 'none';
    }
  });
}

el.commitBtn.onclick = () => withLoading(el.commitBtn, async () => {
  const message = el.commitSummary.value.trim();
  if (!message) { showToast('Please enter a commit summary'); return; }
  const includedFiles = getIncludedFiles(gitState.status);
  if (!includedFiles.length) { showToast('Please select at least one file to commit'); return; }
  const pushAfter = Boolean(document.getElementById('gitOptPushAfter')?.checked);
  const noVerify = Boolean(el.skipHuskyCheck.checked);
  const signoff = Boolean(document.getElementById('gitOptSignoff')?.checked);
  const allowEmpty = Boolean(document.getElementById('gitOptAllowEmpty')?.checked);
  const coAuthors = coAuthorsInput && coAuthorsInput.value.trim()
    ? coAuthorsInput.value.split(',').map((s) => s.trim()).filter(Boolean)
    : [];
  try {
    const staged = (gitState.status && gitState.status.staged) || [];
    const unstaged = (gitState.status && gitState.status.unstaged) || [];
    const toStage = unstaged.filter((f) => !gitState.excludedPaths.has(f.path)).map((f) => f.path);
    const toUnstage = staged.filter((f) => gitState.excludedPaths.has(f.path)).map((f) => f.path);
    if (toStage.length) {
      await invoke('git_stage', { repoPath: gitState.repoRoot, files: toStage, stage: true, all: false });
    }
    if (toUnstage.length) {
      await invoke('git_stage', { repoPath: gitState.repoRoot, files: toUnstage, stage: false, all: false });
    }
    await invoke('git_commit', {
      repoPath: gitState.repoRoot,
      message,
      description: el.commitDesc.value.trim(),
      skipHusky: noVerify,
      no_verify: noVerify,
      signoff,
      allow_empty: allowEmpty,
      co_authors: coAuthors,
      push_after: pushAfter,
      stageAll: false,
    });
    el.commitSummary.value = '';
    el.commitDesc.value = '';
    if (coAuthorsInput) coAuthorsInput.value = '';
    if (pushAfter) {
      await doPushOrPublish({ force: false });
    } else {
      await refreshAllGit();
    }
    showToast('Committed changes' + (noVerify ? ' (bypassed hooks)' : ''));
  } catch (err) {
    showToast('Commit failed: ' + parseRustError(err).message);
  }
});

// Changes filter & select-all events
if (el.changesFilterBtn && el.changesFilterPopover) {
  el.changesFilterBtn.onclick = (e) => {
    e.stopPropagation();
    const isHidden = el.changesFilterPopover.hidden;
    el.changesFilterPopover.hidden = !isHidden;
    el.changesFilterBtn.setAttribute('aria-expanded', String(isHidden));
  };
  if (el.changesFilterCloseBtn) {
    el.changesFilterCloseBtn.onclick = () => {
      el.changesFilterPopover.hidden = true;
      el.changesFilterBtn.setAttribute('aria-expanded', 'false');
    };
  }
  el.changesFilterPopover.querySelectorAll('input[data-filter-key]').forEach((cb) => {
    cb.onchange = () => {
      gitState.changesFilter[cb.dataset.filterKey] = cb.checked;
      const anyActive = Object.entries(gitState.changesFilter).some(([k, v]) => k !== 'text' && v);
      el.changesFilterBtn.classList.toggle('has-active-filters', anyActive);
      if (gitState.status) renderChangesList(gitState.status);
    };
  });
  document.addEventListener('click', (e) => {
    if (!el.changesFilterPopover.hidden && !el.changesFilterPopover.contains(e.target) && !el.changesFilterBtn.contains(e.target)) {
      el.changesFilterPopover.hidden = true;
      el.changesFilterBtn.setAttribute('aria-expanded', 'false');
    }
  });
}

if (el.changesFilterInput) {
  el.changesFilterInput.oninput = debounce(() => {
    gitState.changesFilter.text = el.changesFilterInput.value;
    if (gitState.status) renderChangesList(gitState.status);
  }, 120);
}

if (el.changesSelectAllCheckbox) {
  el.changesSelectAllCheckbox.onchange = () => {
    const files = getUnifiedChangedFiles(gitState.status);
    if (el.changesSelectAllCheckbox.checked) {
      gitState.excludedPaths.clear();
    } else {
      files.forEach((f) => gitState.excludedPaths.add(f.path));
    }
    if (gitState.status) renderChangesList(gitState.status);
  };
}

async function doPushOrPublish({ force = false } = {}) {
  const isForce = force === true;
  const active = getActiveRepo();
  const branchName = (gitState.status && gitState.status.branch) || 'current branch';
  const destination = (gitState.status && gitState.status.upstream) || ('origin/' + branchName);
  if (
    isForce &&
    !(await confirmDialog(
      'Force push "' +
        branchName +
        '" to "' +
        destination +
        '"?\n\nThis uses a lease-protected push and will be rejected if the remote branch changed since it was last fetched.',
      { title: 'Force Push' }
    ))
  ) {
    return;
  }
  try {
    const publish = !(gitState.status && gitState.status.upstream);
    const skipHusky = el.skipHuskyCheck.checked;
    const res = await invoke('git_push', {
      repoPath: gitState.repoRoot,
      publish,
      skipHusky,
      forceWithLease: isForce,
      accountId: active ? active.accountId : null,
    });
    await refreshAllGit();
    const actionLabel = isForce
      ? res.published
        ? 'Force published '
        : 'Force pushed '
      : res.published
        ? 'Published '
        : 'Pushed ';
    showToast(actionLabel + res.branch + (skipHusky ? ' (skipped Husky)' : ''));
  } catch (err) {
    showToast((isForce ? 'Force push failed: ' : 'Push failed: ') + parseRustError(err).message);
  }
}
const pushBtns = () => [el.pushHeaderBtn, el.publishBtn, el.forcePushHeaderBtn, el.forcePushBtn];
el.pushHeaderBtn.onclick = () => withLoading(pushBtns(), () => doPushOrPublish());
el.publishBtn.onclick = () => withLoading(pushBtns(), () => doPushOrPublish());
el.forcePushHeaderBtn.onclick = () => withLoading(pushBtns(), () => doPushOrPublish({ force: true }));
el.forcePushBtn.onclick = () => withLoading(pushBtns(), () => doPushOrPublish({ force: true }));

el.fetchBtn.onclick = () => withLoading(el.fetchBtn, () => runWithToast(async () => {
  const active = getActiveRepo();
  await invoke('git_fetch_or_pull', {
    repoPath: gitState.repoRoot,
    action: 'fetch',
    accountId: active ? active.accountId : null,
  });
  await refreshAllGit();
  showToast('Fetched remotes');
}, 'Fetch failed'));

el.pullBtn.onclick = () => withLoading(el.pullBtn, () => runWithToast(async () => {
  const active = getActiveRepo();
  await invoke('git_fetch_or_pull', {
    repoPath: gitState.repoRoot,
    action: 'pull',
    accountId: active ? active.accountId : null,
  });
  await refreshAllGit();
  showToast('Pulled latest changes');
}, 'Pull failed'));
