import { getActiveRepo, gitState } from '../state.js';
import { isPrTabActive } from '../tabs.js';

export const prUI = {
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

export const prState = {
  listState: 'open',
  pulls: [],
  webUrl: '',
  number: null,
  tab: 'conversation',
  detail: null,
  comments: null,
  checks: null,
  checksTimer: null,
  expandedChecks: new Set(),
};

export const prSeq = {
  list: 0,
  detail: 0,
  checksPendingVisible: false,
};

export function isPrViewOpen() {
  return prUI.modal.classList.contains('open') || isPrTabActive();
}

export function mountPrDetailToModal() {
  const dialog = prUI.modal?.querySelector('.ghd-dialog');
  if (dialog && prUI.detailView && prUI.detailView.parentElement !== dialog) {
    dialog.insertBefore(prUI.detailView, prUI.createView || null);
  }
}

export function mountPrDetailToTab() {
  const tabBody = document.getElementById('prTabBody');
  if (tabBody && prUI.detailView && prUI.detailView.parentElement !== tabBody) {
    tabBody.appendChild(prUI.detailView);
  }
}

export function prArgs(extra) {
  const active = getActiveRepo();
  return Object.assign(
    { repoPath: gitState.repoRoot || (active && active.path), accountId: (active && active.accountId) || null },
    extra || {}
  );
}

const relTimeFmt = new Intl.RelativeTimeFormat('en', { numeric: 'always' });

export function prRelTime(iso) {
  if (!iso) return '';
  const secs = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  const units = [['year', 31536000], ['month', 2592000], ['day', 86400], ['hour', 3600], ['minute', 60]];
  for (const [name, size] of units) {
    if (secs >= size) return relTimeFmt.format(-Math.floor(secs / size), name);
  }
  return 'just now';
}

export function prStatus(pr) {
  if (pr.merged) return 'merged';
  if (pr.state === 'closed') return 'closed';
  return pr.draft ? 'draft' : 'open';
}

export function prCheckIcon(state) {
  return {
    success: '<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>',
    failure: '<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>',
    pending: '●',
    skipped: '⊘',
  }[state] || '○';
}

export function prStopPolling() {
  if (prState.checksTimer) {
    clearTimeout(prState.checksTimer);
    prState.checksTimer = null;
  }
  prSeq.checksPendingVisible = false;
}

export function schedulePrChecksPoll(seq, onRefreshChecks) {
  prStopPolling();
  if (document.hidden) {
    prSeq.checksPendingVisible = true;
    return;
  }
  prState.checksTimer = setTimeout(() => {
    prState.checksTimer = null;
    onRefreshChecks(seq);
  }, 15000);
}
