import { debounce, escapeHtml, invoke, openUrlInBrowser, parseRustError, showToast } from './utils.js';
import { getActiveRepo } from './state.js';
import { withLoading } from './repository.js';
import { isFeatureEnabled } from './feature-flags.js';
import { isPrTabActive, openPrTab } from './tabs.js';
import { isSafeHttpUrl, renderMdInline, renderPrBody } from './markdown.js';
import {
  isPrViewOpen,
  mountPrDetailToModal,
  mountPrDetailToTab,
  prArgs,
  prCheckIcon,
  prRelTime,
  prSeq,
  prState,
  prStatus,
  prStopPolling,
  prUI,
  schedulePrChecksPoll,
} from './pull-requests/state.js';
import { openCreatePrView as openCreatePrViewImpl } from './pull-requests/create.js';
import { prChecksSummary, renderPrChecks, renderPrComment, renderPrMergeBox } from './pull-requests/checks.js';
import { expandPrDiffLines, renderPrFiles } from './pull-requests/files.js';
import { applyPrFind, closePrFindBar, prFindState } from './pull-requests/find.js';

function closePrModal() {
  closePrFindBar();
  prSeq.detail += 1;
  prSeq.list += 1;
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

function openCreatePrView() {
  return openCreatePrViewImpl({ onShowList: showPrList, onOpenDetail: openPrDetail });
}

function showPrList() {
  closePrFindBar();
  prSeq.detail += 1;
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
  const seq = ++prSeq.list;
  prUI.list.innerHTML = '<div class="pr-empty">Loading pull requests…</div>';
  try {
    const data = await invoke('pr_list', prArgs({ state: prState.listState }));
    if (seq !== prSeq.list || !prUI.modal.classList.contains('open')) return;
    prState.pulls = data.pulls || [];
    prState.webUrl = data.webUrl || '';
    renderPrList();
  } catch (err) {
    if (seq !== prSeq.list || !prUI.modal.classList.contains('open')) return;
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
  const seq = ++prSeq.detail;
  prStopPolling();
  try {
    const detail = await invoke('pr_detail', prArgs({ number }));
    if (seq !== prSeq.detail || prState.number !== number || !isPrViewOpen()) return;
    prState.detail = detail;
    renderPrDetail();
    const [comments, checks, files] = await Promise.all([
      invoke('pr_comments', prArgs({ number })).catch((e) => ({ error: parseRustError(e).message })),
      invoke('pr_checks', prArgs({ sha: detail.headSha })).catch((e) => ({ error: parseRustError(e).message })),
      invoke('pr_files', prArgs({ number })).catch((e) => ({ error: parseRustError(e).message })),
    ]);
    if (seq !== prSeq.detail || prState.number !== number || !isPrViewOpen()) return;
    prState.comments = comments;
    prState.checks = checks;
    prState.files = files;
    if (Array.isArray(files) && files.length > 1 && prState.collapsedFiles.size === 0) {
      files.slice(1).forEach((f) => prState.collapsedFiles.add(f.filename));
    }
    renderPrDetail();
    if (checks && checks.overall === 'pending' && detail.state === 'open') {
      schedulePrChecksPoll(seq, refreshPrChecks);
    }
  } catch (err) {
    if (seq !== prSeq.detail || prState.number !== number || !isPrViewOpen()) return;
    prUI.detailView.innerHTML = '<div class="pr-empty pr-error">' + escapeHtml(parseRustError(err).message) + '</div>';
  }
}

async function refreshPrChecks(seq = prSeq.detail) {
  const d = prState.detail;
  if (seq !== prSeq.detail || !d || !isPrViewOpen() || prState.number !== d.number) {
    prStopPolling();
    return;
  }
  if (document.hidden) {
    prSeq.checksPendingVisible = true;
    return;
  }
  try {
    const checks = await invoke('pr_checks', prArgs({ sha: d.headSha }));
    if (seq !== prSeq.detail || prState.number !== d.number || !isPrViewOpen()) return;
    prState.checks = checks;
    if (!prUI.detailView.contains(document.activeElement) || document.activeElement.tagName === 'BODY') renderPrDetail();
    if (checks && checks.overall === 'pending' && d.state === 'open') {
      schedulePrChecksPoll(seq, refreshPrChecks);
    } else {
      prStopPolling();
    }
  } catch {
    if (seq === prSeq.detail && isPrViewOpen() && prState.detail?.state === 'open') {
      schedulePrChecksPoll(seq, refreshPrChecks);
    }
  }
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
  return withLoading(btn, async () => {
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
  });
}

prUI.detailView.addEventListener('click', (e) => {
  const expandBtn = e.target.closest('[data-pr-expand]');
  if (expandBtn) { expandPrDiffLines(expandBtn); return; }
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
  if (!document.hidden && prSeq.checksPendingVisible) {
    prSeq.checksPendingVisible = false;
    if (prUI.modal.classList.contains('open') && prState.detail && prState.checks?.overall === 'pending' && prState.detail.state === 'open') {
      refreshPrChecks(prSeq.detail);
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

export { closePrFindBar, closePrModal, isSafeHttpUrl, mountPrDetailToModal, openCreatePrModal, openPrDetail, openPrInTab, openPrModal, openPrStandalone, prUI, renderMdInline, renderPrBody };
