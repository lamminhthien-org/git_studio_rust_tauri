import { debounce, escapeHtml, invoke, openUrlInBrowser, parseRustError, showToast } from './utils.js';
import { getActiveRepo, gitState } from './state.js';
import { withLoading } from './repository.js';
import { refreshAllGit } from './refresh-bus.js';
import { pollBranchCi } from './ci.js';
import { isFeatureEnabled } from './feature-flags.js';
import { isPrTabActive, openPrTab } from './tabs.js';
import { detectLanguage, highlightCodeLine } from './syntax.js';
import { isSafeHttpUrl, renderMdInline, renderPrBody } from './markdown.js';
import { DIFF_EXPAND_STEP, EXPAND_UP_ICON, EXPAND_DOWN_ICON, EXPAND_ALL_ICON } from './diff.js';

// ---- Pull Requests ----
const prUI = {
  modal: document.getElementById('prModal'),
  title: document.getElementById('prModalTitle'),
  backBtn: document.getElementById('prBackBtn'),
  refreshBtn: document.getElementById('prRefreshBtn'),
  webBtn: document.getElementById('prOpenWebBtn'),
  attachTabBtn: document.getElementById('prAttachTabBtn'),
  popoutBtn: document.getElementById('prPopoutBtn'),
  closeBtn: document.getElementById('prCloseBtn'),
  listView: document.getElementById('prListView'),
  detailView: document.getElementById('prDetailView'),
  createView: document.getElementById('prCreateView'),
  list: document.getElementById('prList'),
  filter: document.getElementById('prFilterInput'),
  stateSeg: document.getElementById('prStateSeg'),
  newBtn: document.getElementById('prNewBtn'),
};
const prState = { listState: 'open', pulls: [], webUrl: '', number: null, tab: 'conversation', detail: null, comments: null, checks: null, checksTimer: null, expandedChecks: new Set() };
let prListSeq = 0;
let prDetailSeq = 0;
let prChecksPendingVisible = false;

function isPrViewOpen() {
  return prUI.modal.classList.contains('open') || isPrTabActive();
}

function mountPrDetailToModal() {
  const dialog = prUI.modal?.querySelector('.ghd-dialog');
  if (dialog && prUI.detailView && prUI.detailView.parentElement !== dialog) {
    dialog.insertBefore(prUI.detailView, prUI.createView || null);
  }
}

function mountPrDetailToTab() {
  const tabBody = document.getElementById('prTabBody');
  if (tabBody && prUI.detailView && prUI.detailView.parentElement !== tabBody) {
    tabBody.appendChild(prUI.detailView);
  }
}

function prArgs(extra) {
  const active = getActiveRepo();
  return Object.assign({ repoPath: gitState.repoRoot || (active && active.path), accountId: (active && active.accountId) || null }, extra || {});
}

const relTimeFmt = new Intl.RelativeTimeFormat('en', { numeric: 'always' });

function prRelTime(iso) {
  if (!iso) return '';
  const secs = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  const units = [['year', 31536000], ['month', 2592000], ['day', 86400], ['hour', 3600], ['minute', 60]];
  for (const [name, size] of units) {
    if (secs >= size) return relTimeFmt.format(-Math.floor(secs / size), name);
  }
  return 'just now';
}

function prStatus(pr) {
  if (pr.merged) return 'merged';
  if (pr.state === 'closed') return 'closed';
  return pr.draft ? 'draft' : 'open';
}

function prCheckIcon(state) {
  return {
    success: '<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>',
    failure: '<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>',
    pending: '●',
    skipped: '⊘'
  }[state] || '○';
}

function prStopPolling() {
  if (prState.checksTimer) {
    clearTimeout(prState.checksTimer);
    prState.checksTimer = null;
  }
  prChecksPendingVisible = false;
}

function schedulePrChecksPoll(seq) {
  prStopPolling();
  if (document.hidden) {
    prChecksPendingVisible = true;
    return;
  }
  prState.checksTimer = setTimeout(() => {
    prState.checksTimer = null;
    refreshPrChecks(seq);
  }, 15000);
}

function closePrModal() {
  closePrFindBar();
  prDetailSeq += 1;
  prListSeq += 1;
  prStopPolling();
  prState.number = null;
  prState.detail = null;
  prState.comments = null;
  prState.checks = null;
  prState.expandedChecks.clear();
  if (prUI.detailView) prUI.detailView.innerHTML = '';
  if (prUI.createView) { prUI.createView.innerHTML = ''; prUI.createView.style.display = 'none'; }
  prUI.modal.classList.remove('open');
}

function openPrModal() {
  mountPrDetailToModal();
  if (prUI.attachTabBtn) prUI.attachTabBtn.style.display = 'none';
  if (!getActiveRepo()) return;
  prUI.modal.classList.add('open');
  showPrList();
}

function openPrStandalone(prNumber) {
  if (prUI.popoutBtn) prUI.popoutBtn.style.display = 'none';
  if (prUI.closeBtn) prUI.closeBtn.style.display = 'none';
  prUI.modal.classList.add('open');
  if (prNumber) {
    openPrDetail(prNumber);
  } else {
    showPrList();
  }
}

function openCreatePrModal() {
  if (!getActiveRepo()) return;
  prUI.modal.classList.add('open');
  openCreatePrView();
}

async function openCreatePrView() {
  prDetailSeq += 1;
  prStopPolling();
  prState.number = null;
  prUI.title.textContent = '🔃 Create Pull Request';
  prUI.backBtn.style.display = '';
  if (prUI.attachTabBtn) {
    prUI.attachTabBtn.style.display = isFeatureEnabled('tabs') && !isPrTabActive() ? '' : 'none';
  }
  prUI.listView.style.display = 'none';
  prUI.detailView.style.display = 'none';
  prUI.createView.style.display = '';
  const active = getActiveRepo();
  const repoPath = gitState.repoRoot || (active && active.path);
  let gb = gitState.branches;
  if (repoPath) {
    try {
      const fresh = await invoke('git_branches', { repoPath });
      if (fresh) {
        gb = fresh;
        gitState.branches = fresh;
      }
    } catch (_) {
      // Fall back to cached gitState.branches
    }
  }
  if (prUI.createView.style.display === 'none') return;
  let branches = [];
  if (Array.isArray(gb)) {
    branches = gb.map((b) => (typeof b === 'string' ? b : b.name)).filter(Boolean);
  } else if (gb) {
    const names = (gb.local || []).map((b) => b.name).filter(Boolean);
    (gb.remote || []).forEach((b) => {
      const n = String(b.name).replace(/^[^/]+\//, '');
      if (n && n !== 'HEAD' && !names.includes(n)) names.push(n);
    });
    branches = names;
  }
  const headDefault = (gb && gb.current) || gitState.currentBranch || (gitState.status && gitState.status.branch) || branches[0] || '';
  const baseDefault = branches.includes('main') ? 'main' : (branches.includes('master') ? 'master' : (branches[0] || 'main'));
  const buildBranchOptions = (selected) => {
    const list = [...branches];
    if (selected && !list.includes(selected)) {
      list.unshift(selected);
    }
    if (list.length === 0) {
      return '<option value="" disabled selected>Select branch...</option>';
    }
    return list
      .map((b) => '<option value="' + escapeHtml(b) + '"' + (b === selected ? ' selected' : '') + '>' + escapeHtml(b) + '</option>')
      .join('');
  };
  prUI.createView.innerHTML =
    '<form id="prCreateForm" class="pr-create-form">' +
      '<div class="pr-create-row">' +
        '<label class="pr-create-field"><span>Source (head)</span>' +
          '<select id="prCreateHead" required>' + buildBranchOptions(headDefault) + '</select>' +
        '</label>' +
        '<span class="pr-create-arrow">→</span>' +
        '<label class="pr-create-field"><span>Target (base)</span>' +
          '<select id="prCreateBase" required>' + buildBranchOptions(baseDefault) + '</select>' +
        '</label>' +
      '</div>' +
      '<label class="pr-create-field"><span>Title</span>' +
        '<input id="prCreateTitle" type="text" placeholder="Pull request title" required />' +
      '</label>' +
      '<label class="pr-create-field"><span>Description</span>' +
        '<textarea id="prCreateBody" rows="6" placeholder="Describe your changes (optional)"></textarea>' +
      '</label>' +
      '<label class="pr-create-draft">' +
        '<input id="prCreateDraft" type="checkbox" /> <span>Create as draft pull request</span>' +
      '</label>' +
      '<div id="prCreateError" class="pr-error" style="display:none"></div>' +
      '<div class="pr-create-actions">' +
        '<button type="button" id="prCreateCancelBtn" class="ghd-btn ghd-btn-sm">Cancel</button>' +
        '<button type="submit" id="prCreateSubmitBtn" class="ghd-btn ghd-btn-sm ghd-btn-primary">Create Pull Request</button>' +
      '</div>' +
    '</form>';
  document.getElementById('prCreateCancelBtn').onclick = showPrList;
  document.getElementById('prCreateTitle').focus();
  document.getElementById('prCreateForm').onsubmit = async (e) => {
    e.preventDefault();
    const errEl = document.getElementById('prCreateError');
    const submitBtn = document.getElementById('prCreateSubmitBtn');
    const head = document.getElementById('prCreateHead').value.trim();
    const base = document.getElementById('prCreateBase').value.trim();
    const title = document.getElementById('prCreateTitle').value.trim();
    const body = document.getElementById('prCreateBody').value;
    const draft = document.getElementById('prCreateDraft').checked;
    errEl.style.display = 'none';
    await withLoading(submitBtn, async () => {
      try {
        const created = await invoke('pr_create', prArgs({ title, body, head, base, draft }));
        showToast('Pull request #' + created.number + ' created');
        pollBranchCi(true);
        await openPrDetail(created.number);
      } catch (err) {
        errEl.textContent = parseRustError(err).message;
        errEl.style.display = '';
      }
    });
  };
}

function showPrList() {
  closePrFindBar();
  prDetailSeq += 1;
  prStopPolling();
  prState.number = null;
  prUI.title.textContent = '🔃 Pull Requests';
  prUI.backBtn.style.display = 'none';
  prUI.listView.style.display = '';
  prUI.detailView.style.display = 'none';
  if (prUI.createView) prUI.createView.style.display = 'none';
  loadPrList();
}

async function loadPrList() {
  const seq = ++prListSeq;
  prUI.list.innerHTML = '<div class="pr-empty">Loading pull requests…</div>';
  try {
    const data = await invoke('pr_list', prArgs({ state: prState.listState }));
    if (seq !== prListSeq || !prUI.modal.classList.contains('open')) return;
    prState.pulls = data.pulls || [];
    prState.webUrl = data.webUrl || '';
    renderPrList();
  } catch (err) {
    if (seq !== prListSeq || !prUI.modal.classList.contains('open')) return;
    prUI.list.innerHTML = '<div class="pr-empty pr-error">' + escapeHtml(parseRustError(err).message) + '</div>';
  }
}

function renderPrList() {
  const q = prUI.filter.value.trim().toLowerCase();
  const rows = prState.pulls.filter((pr) => !q ||
    ('#' + pr.number + ' ' + pr.title + ' ' + pr.author + ' ' + pr.headRef + ' ' + pr.baseRef).toLowerCase().includes(q));
  if (!rows.length) {
    prUI.list.innerHTML = '<div class="pr-empty">No pull requests found.</div>';
    return;
  }
  prUI.list.innerHTML = '';
  rows.forEach((pr) => {
    const st = prStatus(pr);
    const row = document.createElement('div');
    row.className = 'pr-row';
    const labels = (pr.labels || []).map((l) => '<span class="pr-label">' + escapeHtml(l.name) + '</span>').join('');
    row.innerHTML =
      '<span class="pr-icon ' + st + '">' + (st === 'merged' ? '<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><circle cx="18" cy="18" r="3"/><circle cx="6" cy="6" r="3"/><path d="M6 21V9a9 9 0 0 0 9 9"/></svg>' : '⇅') + '</span>' +
      '<div style="min-width:0;flex:1"><div class="pr-row-title">' + escapeHtml(pr.title) + (pr.draft ? ' <span class="pr-label">Draft</span>' : '') + labels + '</div>' +
      '<div class="pr-row-meta">#' + pr.number + ' opened ' + escapeHtml(prRelTime(pr.createdAt)) + ' by ' + escapeHtml(pr.author) +
      ' · ' + escapeHtml(pr.headRef) + ' → ' + escapeHtml(pr.baseRef) + '</div></div>';
    row.onclick = () => openPrDetail(pr.number);
    prUI.list.appendChild(row);
  });
}

async function openPrDetail(number, tab) {
  if (prUI.modal.classList.contains('open')) {
    mountPrDetailToModal();
  }
  prStopPolling();
  prState.number = number;
  prState.tab = tab || 'conversation';
  prState.expandedChecks = new Set();
  prState.collapsedFiles = new Set();
  prState.fileFilter = '';
  prState.selectedFile = null;
  prState.showFileTree = true;
  prState.detail = prState.comments = prState.checks = prState.files = null;
  prUI.backBtn.style.display = '';
  if (prUI.attachTabBtn) {
    prUI.attachTabBtn.style.display = isFeatureEnabled('tabs') && !isPrTabActive() ? '' : 'none';
  }
  prUI.listView.style.display = 'none';
  prUI.detailView.style.display = '';
  if (prUI.createView) prUI.createView.style.display = 'none';
  prUI.title.textContent = '🔃 Pull Request #' + number;
  prUI.detailView.innerHTML = '<div class="pr-empty">Loading…</div>';
  await reloadPrDetail();
}

async function reloadPrDetail() {
  const number = prState.number;
  if (number == null) return;
  const seq = ++prDetailSeq;
  prStopPolling();
  try {
    const detail = await invoke('pr_detail', prArgs({ number }));
    if (seq !== prDetailSeq || prState.number !== number || !isPrViewOpen()) return;
    prState.detail = detail;
    renderPrDetail();
    const [comments, checks, files] = await Promise.all([
      invoke('pr_comments', prArgs({ number })).catch((e) => ({ error: parseRustError(e).message })),
      invoke('pr_checks', prArgs({ sha: detail.headSha })).catch((e) => ({ error: parseRustError(e).message })),
      invoke('pr_files', prArgs({ number })).catch((e) => ({ error: parseRustError(e).message })),
    ]);
    if (seq !== prDetailSeq || prState.number !== number || !isPrViewOpen()) return;
    prState.comments = comments;
    prState.checks = checks;
    prState.files = files;
    if (Array.isArray(files) && files.length > 1 && prState.collapsedFiles.size === 0) {
      files.slice(1).forEach((f) => prState.collapsedFiles.add(f.filename));
    }
    renderPrDetail();
    if (checks && checks.overall === 'pending' && detail.state === 'open') {
      schedulePrChecksPoll(seq);
    }
  } catch (err) {
    if (seq !== prDetailSeq || prState.number !== number || !isPrViewOpen()) return;
    prUI.detailView.innerHTML = '<div class="pr-empty pr-error">' + escapeHtml(parseRustError(err).message) + '</div>';
  }
}

async function refreshPrChecks(seq = prDetailSeq) {
  const d = prState.detail;
  if (seq !== prDetailSeq || !d || !isPrViewOpen() || prState.number !== d.number) {
    prStopPolling();
    return;
  }
  if (document.hidden) {
    prChecksPendingVisible = true;
    return;
  }
  try {
    const checks = await invoke('pr_checks', prArgs({ sha: d.headSha }));
    if (seq !== prDetailSeq || prState.number !== d.number || !isPrViewOpen()) return;
    prState.checks = checks;
    if (!prUI.detailView.contains(document.activeElement) || document.activeElement.tagName === 'BODY') renderPrDetail();
    if (checks && checks.overall === 'pending' && d.state === 'open') {
      schedulePrChecksPoll(seq);
    } else {
      prStopPolling();
    }
  } catch {
    if (seq === prDetailSeq && isPrViewOpen() && prState.detail?.state === 'open') {
      schedulePrChecksPoll(seq);
    }
  }
}

function renderPrHunk(hunk, filename) {
  if (!hunk) return '';
  const lang = detectLanguage(filename);
  const lines = hunk.split('\n').slice(-6).map((l) => {
    if (l.startsWith('+')) {
      return '<span class="add"><span class="git-diff-prefix">+</span>' + highlightCodeLine(l.slice(1), lang) + '</span>';
    }
    if (l.startsWith('-')) {
      return '<span class="del"><span class="git-diff-prefix">-</span>' + highlightCodeLine(l.slice(1), lang) + '</span>';
    }
    if (l.startsWith(' ')) {
      return '<span><span class="git-diff-prefix"> </span>' + highlightCodeLine(l.slice(1), lang) + '</span>';
    }
    return '<span>' + escapeHtml(l) + '</span>';
  });
  return '<pre class="pr-hunk">' + lines.join('\n') + '</pre>';
}

function renderPrComment(c) {
  const avatar = c.avatar ? '<img class="pr-avatar" src="' + escapeHtml(c.avatar) + '" alt="" />' : '';
  let head = avatar + '<strong>' + escapeHtml(c.author) + '</strong>';
  if (c.kind === 'review') {
    const labelMap = { APPROVED: 'approved', CHANGES_REQUESTED: 'requested changes', COMMENTED: 'reviewed', DISMISSED: 'review dismissed' };
    head += ' <span class="pr-review-state ' + escapeHtml(c.state) + '">' + escapeHtml(labelMap[c.state] || c.state.toLowerCase()) + '</span>';
  } else if (c.kind === 'inline') {
    head += ' commented on <code>' + escapeHtml(c.path) + (c.line ? ':' + c.line : '') + '</code>';
  } else {
    head += ' commented';
  }
  head += ' · ' + escapeHtml(prRelTime(c.createdAt));
  const link = c.htmlUrl ? '<a style="margin-left:auto;cursor:pointer;color:var(--accent-fg)" data-open-url="' + escapeHtml(c.htmlUrl) + '">↗</a>' : '';
  const body = renderPrBody(c.body);
  return '<div class="pr-card"><div class="pr-card-head">' + head + link + '</div>' +
    (c.kind === 'inline' ? renderPrHunk(c.diffHunk, c.path) : '') +
    (body ? '<div class="pr-card-body">' + body + '</div>' : '') + '</div>';
}

function prFormatDuration(secs) {
  if (secs == null) return '';
  const m = Math.floor(secs / 60);
  const s = secs % 60;
  return m ? m + 'm ' + s + 's' : s + 's';
}

function prCheckLabel(c) {
  const dur = prFormatDuration(c.durationSecs);
  const inDur = dur ? ' in ' + dur : '';
  if (c.state === 'pending') return 'In progress';
  if (c.state === 'success') return 'Successful' + inDur;
  if (c.state === 'skipped') return c.conclusion === 'neutral' ? 'Neutral' : 'Skipped';
  if (c.conclusion === 'cancelled') return 'Cancelled' + inDur;
  if (c.conclusion === 'timed_out') return 'Timed out' + inDur;
  return 'Failed' + inDur;
}

function prChecksCounts(checks) {
  const n = (s) => checks.items.filter((i) => i.state === s).length;
  const parts = [];
  if (n('success')) parts.push(n('success') + ' successful');
  if (n('failure')) parts.push(n('failure') + ' failing');
  if (n('pending')) parts.push(n('pending') + ' in progress');
  if (n('skipped')) parts.push(n('skipped') + ' skipped');
  const last = parts.pop();
  return (parts.length ? parts.join(', ') + ' and ' : '') + last + ' checks';
}

function prDonutStyle(checks) {
  const total = checks.items.length;
  const colors = [['success', '#3fb950'], ['skipped', '#6e7681'], ['pending', '#d29922'], ['failure', '#f85149']];
  let acc = 0;
  const stops = [];
  colors.forEach(([state, color]) => {
    const share = (checks.items.filter((i) => i.state === state).length / total) * 100;
    if (share > 0) { stops.push(color + ' ' + acc + '% ' + (acc + share) + '%'); acc += share; }
  });
  return 'background:conic-gradient(' + stops.join(',') + ')';
}

function renderPrChecks() {
  const checks = prState.checks;
  if (!checks) return '<div class="pr-empty">Loading checks…</div>';
  if (checks.error) return '<div class="pr-empty pr-error">' + escapeHtml(checks.error) + '</div>';
  if (!checks.items.length) return '<div class="pr-empty">No CI checks reported for this commit.</div>';
  const titles = {
    success: 'All checks have passed',
    failure: 'Some checks were not successful',
    pending: "Some checks haven't completed yet",
  };
  const rank = { failure: 0, pending: 1, success: 2, skipped: 3 };
  const groups = new Map();
  checks.items.forEach((c, idx) => {
    c._idx = idx;
    const g = c.group || 'Other';
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g).push(c);
  });
  const names = [...groups.keys()].sort((a, b) => (a === 'Other') - (b === 'Other') || a.localeCompare(b));
  const rows = names.map((g) => '<div class="pr-group">' + escapeHtml(g) + '</div>' +
    groups.get(g).sort((a, b) => (rank[a.state] - rank[b.state]) || a.name.localeCompare(b.name)).map((c) => {
      const open = prState.expandedChecks.has(c._idx);
      const body = [c.detail, c.summary].filter(Boolean).join('\n\n');
      return '<div class="pr-check" data-pr-check="' + c._idx + '"><span class="pr-check-icon pr-st-' + c.state + '">' + prCheckIcon(c.state) + '</span>' +
        '<div><div class="pr-check-name">' + escapeHtml(c.name) + '</div><div class="pr-row-meta" style="margin:0">' + escapeHtml(prCheckLabel(c)) + '</div></div>' +
        '<span class="pr-check-chevron">' + (open ? '⌃' : '⌄') + '</span></div>' +
        (open ? '<div class="pr-check-detail">' + (body ? escapeHtml(body) + '\n\n' : '') +
          (c.url ? '<a data-open-url="' + escapeHtml(c.url) + '">View details on GitHub ↗</a>' : '') + '</div>' : '');
    }).join('')).join('');
  const checksUrl = prState.detail && prState.detail.htmlUrl ? prState.detail.htmlUrl + '/checks' : '';
  return '<div><div class="pr-checks-head"><div class="pr-donut" style="' + prDonutStyle(checks) + '"></div>' +
    '<div style="flex:1"><div class="pr-checks-title ' + checks.overall + '">' + escapeHtml(titles[checks.overall] || 'Checks') + '</div>' +
    '<div class="pr-checks-sub">' + escapeHtml(prChecksCounts(checks)) + '</div></div>' +
    (checksUrl ? '<button class="ghd-btn" data-open-url="' + escapeHtml(checksUrl) + '">Open on GitHub ↗</button>' : '') + '</div>' +
    '<div class="pr-checks-box">' + rows + '</div></div>';
}

function prChecksSummary() {
  const c = prState.checks;
  if (!c || c.error) return { text: c && c.error ? 'Checks unavailable' : 'Checking CI…', state: 'pending' };
  const n = (s) => c.items.filter((i) => i.state === s).length;
  if (c.overall === 'none') return { text: 'No checks', state: 'skipped' };
  if (c.overall === 'failure') return { text: n('failure') + ' failing, ' + n('success') + ' passing', state: 'failure' };
  if (c.overall === 'pending') return { text: n('pending') + ' pending, ' + n('success') + ' passing', state: 'pending' };
  return { text: 'All ' + n('success') + ' checks passed', state: 'success' };
}

function renderPrMergeBox(d) {
  if (d.merged) {
    return '<div class="pr-merge-box done"><strong><svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><circle cx="18" cy="18" r="3"/><circle cx="6" cy="6" r="3"/><path d="M6 21V9a9 9 0 0 0 9 9"/></svg> Merged' + (d.mergedBy ? ' by ' + escapeHtml(d.mergedBy) : '') + '</strong>' +
      '<span class="pr-row-meta">' + escapeHtml(prRelTime(d.mergedAt)) + ' into ' + escapeHtml(d.baseRef) + '</span></div>';
  }
  if (d.state === 'closed') {
    return '<div class="pr-merge-box blocked"><strong>This pull request is closed.</strong>' +
      '<div class="pr-merge-row"><button class="ghd-btn" data-pr-act="reopen">Reopen pull request</button></div></div>';
  }
  const checks = prChecksSummary();
  let status;
  let ready = true;
  if (d.draft) { status = '<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"/><path d="M12 9v4"/><path d="M12 17h.01"/></svg> This pull request is a draft.'; ready = false; }
  else if (d.mergeable === false || d.mergeableState === 'dirty') { status = '<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg> This branch has conflicts that must be resolved.'; ready = false; }
  else if (d.mergeableState === 'blocked') { status = '<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"/><path d="M12 9v4"/><path d="M12 17h.01"/></svg> Merging is blocked (required reviews or checks are not satisfied).'; ready = false; }
  else if (d.mergeable === null) { status = '<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg> Mergeability is still being computed. Refresh in a moment.'; }
  else if (d.mergeableState === 'behind') { status = '<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"/><path d="M12 9v4"/><path d="M12 17h.01"/></svg> This branch is behind the base branch.'; }
  else status = '<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg> This branch has no conflicts with the base branch.';
  return '<div class="pr-merge-box ' + (ready && checks.state !== 'failure' ? 'ready' : 'blocked') + '">' +
    '<div><span class="pr-st-' + checks.state + '">' + prCheckIcon(checks.state) + '</span> <strong>CI:</strong> ' + escapeHtml(checks.text) + '</div>' +
    '<div>' + escapeHtml(status) + '</div>' +
    '<div class="pr-merge-row"><button class="ghd-btn" data-pr-act="close">Close pull request</button></div>' +
    '<div id="prMergeError" class="pr-error" style="display:none"></div></div>';
}

function renderPrExpandButtonsHtml(gap, isFirstHunk) {
  if (gap <= 0) return '';
  if (isFirstHunk) {
    const step = Math.min(DIFF_EXPAND_STEP, gap);
    const title = 'Expand up ' + step + ' lines';
    return '<button type="button" class="git-diff-expand-btn" data-pr-expand="up" title="' + title + '" aria-label="' + title + '">' + EXPAND_UP_ICON + '</button>';
  }
  if (gap <= DIFF_EXPAND_STEP) {
    const title = 'Expand all ' + gap + ' hidden lines';
    return '<button type="button" class="git-diff-expand-btn" data-pr-expand="all" title="' + title + '" aria-label="' + title + '">' + EXPAND_ALL_ICON + '</button>';
  }
  return '<button type="button" class="git-diff-expand-btn" data-pr-expand="down" title="Expand down ' + DIFF_EXPAND_STEP + ' lines" aria-label="Expand down ' + DIFF_EXPAND_STEP + ' lines">' + EXPAND_DOWN_ICON + '</button>' +
    '<button type="button" class="git-diff-expand-btn" data-pr-expand="up" title="Expand up ' + DIFF_EXPAND_STEP + ' lines" aria-label="Expand up ' + DIFF_EXPAND_STEP + ' lines">' + EXPAND_UP_ICON + '</button>';
}

function renderPrPatchRows(patch, filename, fileStatus = 'modified') {
  let oldLine = 0;
  let newLine = 0;
  let seenHunk = false;
  let lastOldEnd = 0;
  let lastNewEnd = 0;
  const lang = detectLanguage(filename);
  const escFile = escapeHtml(filename || '');
  const escStatus = escapeHtml(fileStatus || 'modified');
  const rowsHtml = patch.split('\n').map((line) => {
    if (line.startsWith('@@')) {
      const m = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
      if (m) {
        oldLine = parseInt(m[1], 10);
        newLine = parseInt(m[2], 10);
      }
      const isFirstHunk = !seenHunk;
      const prevOldEnd = seenHunk ? lastOldEnd : 0;
      const prevNewEnd = seenHunk ? lastNewEnd : 0;
      seenHunk = true;
      const useOldSide = fileStatus === 'removed' || (newLine === 0 && oldLine > 0);
      const gap = useOldSide
        ? (isFirstHunk ? oldLine - 1 : oldLine - prevOldEnd - 1)
        : (isFirstHunk ? newLine - 1 : newLine - prevNewEnd - 1);
      const btns = renderPrExpandButtonsHtml(gap, isFirstHunk);
      const cellContent = btns || '…';
      return '<tr class="pr-diff-row hunk" data-filename="' + escFile + '" data-file-status="' + escStatus +
        '" data-old-start="' + oldLine + '" data-new-start="' + newLine +
        '" data-prev-old-end="' + prevOldEnd + '" data-prev-new-end="' + prevNewEnd +
        '" data-first-hunk="' + (isFirstHunk ? '1' : '0') + '">' +
        '<td colspan="2" class="pr-diff-ln pr-diff-expand-cell">' + cellContent + '</td>' +
        '<td class="pr-diff-code">' + escapeHtml(line) + '</td></tr>';
    }
    if (line.startsWith('+')) {
      const n = newLine++;
      lastNewEnd = n;
      return '<tr class="pr-diff-row add"><td class="pr-diff-ln"></td><td class="pr-diff-ln">' + n + '</td><td class="pr-diff-code"><span class="git-diff-prefix">+</span>' + highlightCodeLine(line.slice(1), lang) + '</td></tr>';
    }
    if (line.startsWith('-')) {
      const o = oldLine++;
      lastOldEnd = o;
      return '<tr class="pr-diff-row del"><td class="pr-diff-ln">' + o + '</td><td class="pr-diff-ln"></td><td class="pr-diff-code"><span class="git-diff-prefix">-</span>' + highlightCodeLine(line.slice(1), lang) + '</td></tr>';
    }
    const o = oldLine++;
    const n = newLine++;
    lastOldEnd = o;
    lastNewEnd = n;
    const codeHtml = line.startsWith(' ')
      ? '<span class="git-diff-prefix"> </span>' + highlightCodeLine(line.slice(1), lang)
      : highlightCodeLine(line, lang);
    return '<tr class="pr-diff-row ctx"><td class="pr-diff-ln">' + o + '</td><td class="pr-diff-ln">' + n + '</td><td class="pr-diff-code">' + codeHtml + '</td></tr>';
  }).join('');

  const bottomHtml = (seenHunk && (lastNewEnd > 0 || lastOldEnd > 0))
    ? '<tr class="pr-diff-row hunk pr-diff-expand-bottom" data-filename="' + escFile + '" data-file-status="' + escStatus +
      '" data-last-old-end="' + lastOldEnd + '" data-last-new-end="' + lastNewEnd + '">' +
      '<td colspan="2" class="pr-diff-ln pr-diff-expand-cell">' +
      '<button type="button" class="git-diff-expand-btn" data-pr-expand="bottom" title="Expand down ' + DIFF_EXPAND_STEP + ' lines" aria-label="Expand down ' + DIFF_EXPAND_STEP + ' lines">' + EXPAND_DOWN_ICON + '</button>' +
      '</td><td class="pr-diff-code"></td></tr>'
    : '';

  return '<table class="pr-diff-table"><tbody>' + rowsHtml + bottomHtml + '</tbody></table>';
}

function buildPrFileTree(files, filter) {
  const root = { dirs: new Map(), files: [] };
  const q = (filter || '').trim().toLowerCase();
  for (const f of files) {
    if (q && !f.filename.toLowerCase().includes(q)) continue;
    const parts = f.filename.split('/');
    let node = root;
    for (let i = 0; i < parts.length - 1; i++) {
      const dir = parts[i];
      if (!node.dirs.has(dir)) node.dirs.set(dir, { dirs: new Map(), files: [] });
      node = node.dirs.get(dir);
    }
    node.files.push({ name: parts[parts.length - 1], file: f });
  }
  return root;
}

function renderPrFileTreeNodes(node, depth) {
  let html = '';
  for (const [dirName, child] of node.dirs.entries()) {
    html += '<div class="pr-tree-dir" style="padding-left:' + (8 + depth * 12) + 'px">' +
      '<span class="pr-tree-chev">▾</span> 📁 ' + escapeHtml(dirName) + '</div>' +
      renderPrFileTreeNodes(child, depth + 1);
  }
  for (const item of node.files) {
    const f = item.file;
    const stChar = { added: 'A', modified: 'M', removed: 'D', renamed: 'R' }[f.status] || 'M';
    const active = prState.selectedFile === f.filename ? ' active' : '';
    html += '<button class="pr-tree-file' + active + '" data-pr-file="' + escapeHtml(f.filename) + '" style="padding-left:' + (8 + depth * 12) + 'px" title="' + escapeHtml(f.filename) + '">' +
      '<span class="pr-tree-st ' + escapeHtml(f.status || 'modified') + '">' + stChar + '</span>' +
      '<span class="pr-tree-name">' + escapeHtml(item.name) + '</span></button>';
  }
  return html;
}

function renderPrFiles() {
  const files = prState.files;
  if (!files) return '<div class="pr-empty">Loading changed files…</div>';
  if (files.error) return '<div class="pr-empty pr-error">' + escapeHtml(files.error) + '</div>';
  if (!files.length) return '<div class="pr-empty">No changed files.</div>';

  const filter = prState.fileFilter || '';
  const q = filter.trim().toLowerCase();
  const visibleFiles = q ? files.filter((f) => f.filename.toLowerCase().includes(q)) : files;
  const totalAdd = files.reduce((s, f) => s + (f.additions || 0), 0);
  const totalDel = files.reduce((s, f) => s + (f.deletions || 0), 0);

  const treeHtml = prState.showFileTree
    ? '<aside class="pr-files-tree">' +
      '<input type="text" id="prFileFilter" class="pr-file-filter" placeholder="Filter files…" value="' + escapeHtml(filter) + '">' +
      '<div class="pr-tree-list">' + (renderPrFileTreeNodes(buildPrFileTree(files, filter), 0) || '<div class="pr-empty">No matching files</div>') + '</div>' +
      '</aside>'
    : '';

  const cardsHtml = visibleFiles.map((f) => {
    const collapsed = prState.collapsedFiles && prState.collapsedFiles.has(f.filename);
    const name = f.previousFilename && f.status === 'renamed'
      ? escapeHtml(f.previousFilename) + ' → ' + escapeHtml(f.filename)
      : escapeHtml(f.filename);
    const status = escapeHtml(f.status || 'modified');
    const bodyHtml = collapsed ? '' : (
      f.patch
        ? '<div class="pr-file-diff-wrap">' + renderPrPatchRows(f.patch, f.filename, f.status) + '</div>'
        : '<div class="pr-file-no-diff">Binary file or diff too large to display.</div>'
    );
    return '<div class="pr-file-card" data-pr-file-card="' + escapeHtml(f.filename) + '">' +
      '<div class="pr-file-head" data-pr-toggle-file="' + escapeHtml(f.filename) + '">' +
      '<span class="pr-file-chev">' + (collapsed ? '▸' : '▾') + '</span>' +
      '<span class="pr-file-status ' + status + '">' + status + '</span>' +
      '<code class="pr-file-name">' + name + '</code>' +
      '<span class="pr-file-stats"><span class="add">+' + f.additions + '</span> <span class="del">−' + f.deletions + '</span></span>' +
      '</div>' + bodyHtml + '</div>';
  }).join('');

  return '<div class="pr-files-toolbar">' +
    '<button class="ghd-btn ghd-btn-sm" data-pr-act="toggle-tree">' + (prState.showFileTree ? 'Hide tree' : 'Show tree') + '</button>' +
    '<span class="pr-files-summary">' + files.length + ' file' + (files.length === 1 ? '' : 's') + ' changed · <span class="add">+' + totalAdd + '</span> <span class="del">−' + totalDel + '</span></span>' +
    '<div class="pr-files-bulk">' +
    '<button class="ghd-btn ghd-btn-sm" data-pr-act="expand-all-files">Expand all</button>' +
    '<button class="ghd-btn ghd-btn-sm" data-pr-act="collapse-all-files">Collapse all</button>' +
    '</div></div>' +
    '<div class="pr-files-layout">' + treeHtml + '<div class="pr-files-main">' + (cardsHtml || '<div class="pr-empty">No matching files</div>') + '</div></div>';
}

function renderPrDetail() {
  const d = prState.detail;
  if (!d) return;
  const st = prStatus(d);
  const stLabel = { open: 'Open', closed: 'Closed', merged: 'Merged', draft: 'Draft' }[st];
  const comments = prState.comments;
  const commentCount = Array.isArray(comments) ? comments.length : 0;
  const checks = prChecksSummary();
  let tabBody;
  if (prState.tab === 'checks') {
    tabBody = renderPrChecks();
  } else if (prState.tab === 'files') {
    tabBody = renderPrFiles();
  } else {
    const body = renderPrBody(d.body);
    tabBody = '<div class="pr-card"><div class="pr-card-head"><strong>' + escapeHtml(d.author) + '</strong> opened ' + escapeHtml(prRelTime(d.createdAt)) + '</div>' +
      '<div class="pr-card-body' + (body ? '' : ' empty') + '">' + (body || 'No description provided.') + '</div></div>' +
      (!comments ? '<div class="pr-empty">Loading comments…</div>'
        : comments.error ? '<div class="pr-empty pr-error">' + escapeHtml(comments.error) + '</div>'
        : comments.map(renderPrComment).join('')) +
      (d.htmlUrl ? '<div class="pr-comment-box"><button class="ghd-btn" data-open-url="' + escapeHtml(d.htmlUrl) + '">Comment or review on GitHub ↗</button></div>' : '');
  }
  const labels = (d.labels || []).map((l) => '<span class="pr-label">' + escapeHtml(l.name) + '</span>').join('');
  prUI.detailView.innerHTML =
    '<div><div class="pr-title-line">' + escapeHtml(d.title) + ' <span style="color:var(--muted);font-weight:400">#' + d.number + '</span></div>' +
    '<div class="pr-sub"><span class="pr-badge ' + st + '">' + stLabel + '</span>' +
    '<span><strong>' + escapeHtml(d.author) + '</strong> wants to merge ' + d.commits + ' commit' + (d.commits === 1 ? '' : 's') +
    ' from <code>' + escapeHtml(d.headRef) + '</code> into <code>' + escapeHtml(d.baseRef) + '</code></span>' +
    '<span>+' + d.additions + ' −' + d.deletions + ' · ' + d.changedFiles + ' files</span>' + labels + '</div></div>' +
    renderPrMergeBox(d) +
    '<div class="pr-tabs"><button data-pr-tab="conversation" class="' + (prState.tab === 'conversation' ? 'active' : '') + '">Conversation' + (commentCount ? ' (' + commentCount + ')' : '') + '</button>' +
    '<button data-pr-tab="files" class="' + (prState.tab === 'files' ? 'active' : '') + '">Files changed (' + (d.changedFiles || 0) + ')</button>' +
    '<button data-pr-tab="checks" class="' + (prState.tab === 'checks' ? 'active' : '') + '"><span class="pr-st-' + checks.state + '">' + prCheckIcon(checks.state) + '</span> Checks</button></div>' +
    tabBody;
  prUI.webBtn.dataset.url = d.htmlUrl || '';
  if (prFindState.open && prFindState.query) {
    applyPrFind(prFindState.query, { preserveIndex: true, scroll: false });
  }
}

function prRunAction(btn) {
  return withLoading(btn, () => prRunActionInner(btn));
}

async function prRunActionInner(btn) {
  const d = prState.detail;
  const act = btn.getAttribute('data-pr-act');
  const errEl = document.getElementById('prMergeError');
  const showErr = (msg) => { if (errEl) { errEl.textContent = msg; errEl.style.display = 'block'; } else showToast(msg); };
  btn.disabled = true;
  try {
    if (act === 'close' || act === 'reopen') {
      await invoke('pr_set_state', prArgs({ number: d.number, state: act === 'close' ? 'closed' : 'open' }));
      showToast((act === 'close' ? 'Closed' : 'Reopened') + ' pull request #' + d.number);
      await reloadPrDetail();
    }
  } catch (err) {
    btn.disabled = false;
    showErr(parseRustError(err).message);
  }
}

async function expandPrDiffLines(btn) {
  const tr = btn.closest('tr');
  if (!tr || !prState.detail) return;
  const dir = btn.getAttribute('data-pr-expand');
  const filePath = tr.dataset.filename || '';
  const fileStatus = tr.dataset.fileStatus || 'modified';
  const useOldSide = fileStatus === 'removed';
  const refSha = useOldSide
    ? (prState.detail.baseSha || prState.detail.baseRef || '')
    : (prState.detail.headSha || prState.detail.headRef || '');
  if (!filePath || !refSha) return;

  const lang = detectLanguage(filePath);
  const allBtns = tr.querySelectorAll('button[data-pr-expand]');
  allBtns.forEach((b) => { b.disabled = true; });

  const buildCtxTr = (o, n, text) => {
    const row = document.createElement('tr');
    row.className = 'pr-diff-row ctx git-diff-expanded-ctx';
    row.innerHTML =
      '<td class="pr-diff-ln">' + (o != null && o > 0 ? o : '') + '</td>' +
      '<td class="pr-diff-ln">' + (n != null && n > 0 ? n : '') + '</td>' +
      '<td class="pr-diff-code"><span class="git-diff-prefix"> </span>' + highlightCodeLine(text, lang) + '</td>';
    return row;
  };

  try {
    if (dir === 'bottom') {
      let lastOldEnd = parseInt(tr.dataset.lastOldEnd || '0', 10);
      let lastNewEnd = parseInt(tr.dataset.lastNewEnd || '0', 10);
      const curEnd = useOldSide ? lastOldEnd : lastNewEnd;
      const resp = await invoke('pr_file_lines', {
        ...prArgs(),
        filePath,
        refSha,
        startLine: curEnd + 1,
        endLine: curEnd + DIFF_EXPAND_STEP,
      });
      const lines = (resp && Array.isArray(resp.lines)) ? resp.lines : [];
      if (!tr.isConnected) return;
      if (lines.length) {
        const frag = document.createDocumentFragment();
        for (let k = 0; k < lines.length; k++) {
          const o = useOldSide ? resp.startLine + k : (lastOldEnd > 0 ? lastOldEnd + 1 + k : null);
          const n = useOldSide ? null : resp.startLine + k;
          frag.appendChild(buildCtxTr(o, n, lines[k]));
        }
        tr.before(frag);
        if (lastOldEnd > 0) lastOldEnd += lines.length;
        if (!useOldSide) lastNewEnd += lines.length;
        tr.dataset.lastOldEnd = String(lastOldEnd);
        tr.dataset.lastNewEnd = String(lastNewEnd);
      }
      if (!lines.length || (resp && resp.endLine >= resp.totalLines)) {
        tr.remove();
      } else {
        allBtns.forEach((b) => { b.disabled = false; });
      }
      return;
    }

    let oldStart = parseInt(tr.dataset.oldStart || '0', 10);
    let newStart = parseInt(tr.dataset.newStart || '0', 10);
    let prevOldEnd = parseInt(tr.dataset.prevOldEnd || '0', 10);
    let prevNewEnd = parseInt(tr.dataset.prevNewEnd || '0', 10);
    const isFirstHunk = tr.dataset.firstHunk === '1';
    const curStart = useOldSide ? oldStart : newStart;
    const curPrevEnd = useOldSide ? prevOldEnd : prevNewEnd;
    const gap = isFirstHunk ? curStart - 1 : curStart - curPrevEnd - 1;
    if (gap <= 0) {
      if (!isFirstHunk) tr.remove();
      return;
    }

    let fetchStart;
    let fetchEnd;
    if (dir === 'up') {
      const count = Math.min(DIFF_EXPAND_STEP, gap);
      fetchStart = curStart - count;
      fetchEnd = curStart - 1;
    } else if (dir === 'down') {
      const count = Math.min(DIFF_EXPAND_STEP, gap);
      fetchStart = curPrevEnd + 1;
      fetchEnd = curPrevEnd + count;
    } else {
      fetchStart = curPrevEnd + 1;
      fetchEnd = curStart - 1;
    }

    const resp = await invoke('pr_file_lines', {
      ...prArgs(),
      filePath,
      refSha,
      startLine: fetchStart,
      endLine: fetchEnd,
    });
    const lines = (resp && Array.isArray(resp.lines)) ? resp.lines : [];
    if (!tr.isConnected) return;
    if (lines.length) {
      const frag = document.createDocumentFragment();
      if (dir === 'up') {
        const baseOld = useOldSide ? resp.startLine : oldStart - lines.length;
        const baseNew = useOldSide ? null : resp.startLine;
        for (let k = 0; k < lines.length; k++) {
          frag.appendChild(buildCtxTr(baseOld != null ? baseOld + k : null, baseNew != null ? baseNew + k : null, lines[k]));
        }
        tr.after(frag);
        oldStart -= lines.length;
        if (!useOldSide) newStart -= lines.length;
      } else {
        const baseOld = useOldSide ? resp.startLine : prevOldEnd + 1;
        const baseNew = useOldSide ? null : resp.startLine;
        for (let k = 0; k < lines.length; k++) {
          frag.appendChild(buildCtxTr(baseOld != null ? baseOld + k : null, baseNew != null ? baseNew + k : null, lines[k]));
        }
        tr.before(frag);
        prevOldEnd += lines.length;
        if (!useOldSide) prevNewEnd += lines.length;
      }
      tr.dataset.oldStart = String(oldStart);
      tr.dataset.newStart = String(newStart);
      tr.dataset.prevOldEnd = String(prevOldEnd);
      tr.dataset.prevNewEnd = String(prevNewEnd);
    }

    const nextGap = useOldSide
      ? (isFirstHunk ? oldStart - 1 : oldStart - prevOldEnd - 1)
      : (isFirstHunk ? newStart - 1 : newStart - prevNewEnd - 1);
    if (nextGap <= 0) {
      if (!isFirstHunk) {
        tr.remove();
      } else {
        const cell = tr.querySelector('.pr-diff-expand-cell');
        if (cell) cell.textContent = '…';
      }
    } else {
      const cell = tr.querySelector('.pr-diff-expand-cell');
      if (cell) cell.innerHTML = renderPrExpandButtonsHtml(nextGap, isFirstHunk);
    }
  } catch (_) {
    if (tr.isConnected) {
      if (dir === 'bottom') tr.remove();
      else allBtns.forEach((b) => { b.disabled = false; });
    }
  }
}

prUI.detailView.addEventListener('click', (e) => {
  const expandBtn = e.target.closest('[data-pr-expand]');
  if (expandBtn) {
    expandPrDiffLines(expandBtn);
    return;
  }
  const link = e.target.closest('[data-open-url]');
  if (link) { openUrlInBrowser(link.getAttribute('data-open-url')); return; }
  const chk = e.target.closest('[data-pr-check]');
  if (chk) {
    const i = Number(chk.getAttribute('data-pr-check'));
    if (prState.expandedChecks.has(i)) prState.expandedChecks.delete(i); else prState.expandedChecks.add(i);
    renderPrDetail();
    return;
  }
  const toggleFile = e.target.closest('[data-pr-toggle-file]');
  if (toggleFile) {
    const f = toggleFile.getAttribute('data-pr-toggle-file');
    if (prState.collapsedFiles.has(f)) prState.collapsedFiles.delete(f); else prState.collapsedFiles.add(f);
    renderPrDetail();
    return;
  }
  const treeFile = e.target.closest('[data-pr-file]');
  if (treeFile) {
    const f = treeFile.getAttribute('data-pr-file');
    prState.selectedFile = f;
    prState.collapsedFiles.delete(f);
    renderPrDetail();
    const card = prUI.detailView.querySelector('[data-pr-file-card="' + CSS.escape(f) + '"]');
    if (card) card.scrollIntoView({ block: 'start', behavior: 'smooth' });
    return;
  }
  const tab = e.target.closest('[data-pr-tab]');
  if (tab) { prState.tab = tab.getAttribute('data-pr-tab'); renderPrDetail(); return; }
  const act = e.target.closest('[data-pr-act]');
  if (act) {
    const actName = act.getAttribute('data-pr-act');
    if (actName === 'toggle-tree') { prState.showFileTree = !prState.showFileTree; renderPrDetail(); return; }
    if (actName === 'expand-all-files') { prState.collapsedFiles.clear(); renderPrDetail(); return; }
    if (actName === 'collapse-all-files') {
      (prState.files || []).forEach((f) => prState.collapsedFiles.add(f.filename));
      renderPrDetail();
      return;
    }
    prRunAction(act);
  }
});
prUI.detailView.addEventListener('input', (e) => {
  if (e.target && e.target.id === 'prFileFilter') {
    const pos = e.target.selectionStart;
    prState.fileFilter = e.target.value;
    renderPrDetail();
    const inp = document.getElementById('prFileFilter');
    if (inp) { inp.focus(); inp.setSelectionRange(pos, pos); }
  }
});
prUI.stateSeg.addEventListener('click', (e) => {
  const b = e.target.closest('[data-pr-state]');
  if (!b) return;
  prState.listState = b.getAttribute('data-pr-state');
  prUI.stateSeg.querySelectorAll('button').forEach((x) => x.classList.toggle('active', x === b));
  loadPrList();
});
prUI.filter.oninput = debounce(renderPrList, 100);
prUI.backBtn.onclick = showPrList;
if (prUI.newBtn) prUI.newBtn.onclick = openCreatePrView;
prUI.closeBtn.onclick = closePrModal;
if (prUI.popoutBtn) {
  prUI.popoutBtn.onclick = async () => {
    const repoPath = prArgs().repoPath;
    if (!repoPath) return;
    try {
      const active = getActiveRepo();
      await invoke('open_pr_window', { repoPath, repoName: active?.name || null, prNumber: prState.number || null });
      closePrModal();
    } catch (err) {
      showToast('Failed to open Pull Requests window: ' + parseRustError(err).message);
    }
  };
}
prUI.modal.onclick = (e) => {
  if (e.target === prUI.modal && !document.body.classList.contains('pr-standalone-window')) closePrModal();
};
prUI.refreshBtn.onclick = () => withLoading(prUI.refreshBtn, () => (prState.number != null ? reloadPrDetail() : loadPrList()));
prUI.webBtn.onclick = () => {
  const url = prState.number != null ? prUI.webBtn.dataset.url : prState.webUrl && prState.webUrl + '/pulls';
  if (url) openUrlInBrowser(url);
};
document.getElementById('gitPrOpenBtn').onclick = openPrModal;
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && prChecksPendingVisible) {
    prChecksPendingVisible = false;
    if (prUI.modal.classList.contains('open') && prState.detail && prState.checks?.overall === 'pending' && prState.detail.state === 'open') {
      refreshPrChecks(prDetailSeq);
    }
  }
});

async function openPrInTab(number) {
  const tabTitle = document.getElementById('prTabTitle');
  if (tabTitle) tabTitle.textContent = 'Pull Request #' + number;
  mountPrDetailToTab();
  await openPrDetail(number);
  if (tabTitle && prState.detail?.title) {
    tabTitle.textContent = '#' + number + ' ' + prState.detail.title;
  }
}

if (prUI.attachTabBtn) {
  prUI.attachTabBtn.onclick = async () => {
    const active = getActiveRepo();
    if (!active || prState.number == null) return;
    const num = prState.number;
    const title = prState.detail?.title || '';
    closePrModal();
    await openPrTab(active, num, title);
  };
}

const prTabRefreshBtn = document.getElementById('prTabRefreshBtn');
if (prTabRefreshBtn) {
  prTabRefreshBtn.onclick = () => withLoading(prTabRefreshBtn, () => reloadPrDetail());
}
const prTabOpenWebBtn = document.getElementById('prTabOpenWebBtn');
if (prTabOpenWebBtn) {
  prTabOpenWebBtn.onclick = () => {
    const url = prUI.webBtn.dataset.url || (prState.webUrl ? prState.webUrl + '/pull/' + prState.number : '');
    if (url) openUrlInBrowser(url);
  };
}

// ---- PR Detail Find Bar (Cmd+F / Ctrl+F) ----
const prFindState = { open: false, query: '', matches: [], index: -1, bar: null, input: null, count: null };

function isPrDetailVisible() {
  return isPrViewOpen() && prState.detail != null && prUI.detailView && prUI.detailView.style.display !== 'none';
}

function clearPrFindMarks() {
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

function updatePrFindCount() {
  const total = prFindState.matches.length;
  if (!prFindState.query) {
    prFindState.count.textContent = '';
  } else if (total === 0) {
    prFindState.count.textContent = '0 / 0';
  } else {
    prFindState.count.textContent = (prFindState.index + 1) + ' / ' + total;
  }
}

function focusPrFindMatch(index, scroll = true) {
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

function applyPrFind(query, { preserveIndex = false, scroll = true } = {}) {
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

function ensurePrFindBar() {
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

function openPrFindBar() {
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

function closePrFindBar() {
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

export { closePrFindBar, closePrModal, isSafeHttpUrl, mountPrDetailToModal, openCreatePrModal, openPrDetail, openPrInTab, openPrModal, openPrStandalone, prUI, renderMdInline, renderPrBody };
