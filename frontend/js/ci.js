import { invoke, showToast } from './utils.js';
import { getActiveRepo, gitState } from './state.js';
import { mountPrDetailToModal, openPrDetail, prUI } from './pull-requests.js';

// ---- Branch CI badge + notifications ----
const prBadge = document.getElementById('gitPrBadge');
const CI_SEEN_MAX = 100;
const ciSeen = new Map(); // "<repo>#<pr>" -> { sha, state }
let ciPolling = false;
let ciPollTimer = null;
let lastCiPollAt = 0;

function updatePrBadge(status) {
  if (!prBadge) return;
  if (!status || !status.pr) { prBadge.style.display = 'none'; prBadge.dataset.number = ''; return; }
  const overall = (status.checks && status.checks.overall) || 'none';
  prBadge.style.display = '';
  prBadge.dataset.number = status.pr.number;
  prBadge.innerHTML = '#' + status.pr.number + '<span class="pr-dot ' + overall + '"></span>';
  const txt = { success: 'All checks passed', failure: 'Some checks failed', pending: 'Checks in progress', none: 'No checks' }[overall];
  prBadge.title = 'PR #' + status.pr.number + ' · ' + txt + ' (click for details)';
}

function notifyCi(title, body) {
  showToast(title + ' — ' + body);
  invoke('notify_user', { title, body }).catch(() => {});
}

function handleCiTransition(status, reqRepo) {
  const checks = status.checks;
  if (!checks || checks.error || !checks.items) return;
  const pr = status.pr;
  const key = reqRepo + '#' + pr.number;
  const prevEntry = ciSeen.get(key);
  const now = checks.overall;
  if (ciSeen.has(key)) ciSeen.delete(key);
  ciSeen.set(key, { sha: pr.headSha, state: now });
  while (ciSeen.size > CI_SEEN_MAX) {
    const oldestKey = ciSeen.keys().next().value;
    ciSeen.delete(oldestKey);
  }
  if (!prevEntry || prevEntry.sha !== pr.headSha || prevEntry.state === now) return; // first observation or no change
  const prev = prevEntry.state;
  const label = '#' + pr.number + ' ' + pr.title;
  if (now === 'failure') {
    const failed = checks.items.filter((i) => i.state === 'failure').map((i) => i.name);
    notifyCi('❌ CI failed on ' + label, failed.slice(0, 3).join(', ') + (failed.length > 3 ? ' +' + (failed.length - 3) + ' more' : ''));
  } else if (now === 'success' && prev === 'pending') {
    notifyCi('✅ All checks passed on ' + label, checks.items.length + ' checks completed');
  }
}

async function pollBranchCi() {
  if (document.hidden || ciPolling || !gitState.repoRoot || !gitState.branches || !gitState.branches.current) return;
  const reqRepo = gitState.repoRoot;
  const reqBranch = gitState.branches.current;
  ciPolling = true;
  lastCiPollAt = Date.now();
  try {
    const active = getActiveRepo();
    const status = await invoke('pr_branch_status', {
      repoPath: reqRepo,
      accountId: (active && active.accountId) || null,
      branch: reqBranch,
    });
    if (gitState.repoRoot !== reqRepo || !gitState.branches || gitState.branches.current !== reqBranch) return;
    updatePrBadge(status);
    if (status && status.pr) handleCiTransition(status, reqRepo);
  } catch {
    if (gitState.repoRoot === reqRepo && gitState.branches && gitState.branches.current === reqBranch) {
      updatePrBadge(null);
    }
  } finally {
    ciPolling = false;
  }
}

if (prBadge) {
  prBadge.onclick = () => {
    const n = Number(prBadge.dataset.number);
    if (!n) return;
    mountPrDetailToModal();
    prUI.modal.classList.add('open');
    openPrDetail(n, 'checks');
  };
}

ciPollTimer = setInterval(pollBranchCi, 30000);
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && Date.now() - lastCiPollAt >= 15000) {
    pollBranchCi();
  }
});
window.addEventListener('beforeunload', () => {
  if (ciPollTimer) {
    clearInterval(ciPollTimer);
    ciPollTimer = null;
  }
});

export { pollBranchCi, updatePrBadge };
