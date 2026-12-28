import { escapeHtml, invoke } from '../utils.js';
import { isPrViewOpen, prArgs, prCallbacks, prCheckIcon, prSeq, prState, prUI } from './state.js';

export function prStopPolling() {
  if (prState.checksTimer) {
    clearTimeout(prState.checksTimer);
    prState.checksTimer = null;
  }
  prSeq.checksPendingVisible = false;
}

export function schedulePrChecksPoll(seq) {
  prStopPolling();
  if (document.hidden) {
    prSeq.checksPendingVisible = true;
    return;
  }
  prState.checksTimer = setTimeout(() => {
    prState.checksTimer = null;
    refreshPrChecks(seq);
  }, 15000);
}

export async function refreshPrChecks(seq = prSeq.detail) {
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
    if (!prUI.detailView.contains(document.activeElement) || document.activeElement.tagName === 'BODY') {
      prCallbacks.renderPrDetail();
    }
    if (checks && checks.overall === 'pending' && d.state === 'open') {
      schedulePrChecksPoll(seq);
    } else {
      prStopPolling();
    }
  } catch {
    if (seq === prSeq.detail && isPrViewOpen() && prState.detail?.state === 'open') {
      schedulePrChecksPoll(seq);
    }
  }
}

export function prFormatDuration(secs) {
  if (secs == null) return '';
  const m = Math.floor(secs / 60);
  const s = secs % 60;
  return m ? m + 'm ' + s + 's' : s + 's';
}

export function prCheckLabel(c) {
  const dur = prFormatDuration(c.durationSecs);
  const inDur = dur ? ' in ' + dur : '';
  if (c.state === 'pending') return 'In progress';
  if (c.state === 'success') return 'Successful' + inDur;
  if (c.state === 'skipped') return c.conclusion === 'neutral' ? 'Neutral' : 'Skipped';
  if (c.conclusion === 'cancelled') return 'Cancelled' + inDur;
  if (c.conclusion === 'timed_out') return 'Timed out' + inDur;
  return 'Failed' + inDur;
}

export function prChecksCounts(checks) {
  const n = (s) => checks.items.filter((i) => i.state === s).length;
  const parts = [];
  if (n('success')) parts.push(n('success') + ' successful');
  if (n('failure')) parts.push(n('failure') + ' failing');
  if (n('pending')) parts.push(n('pending') + ' in progress');
  if (n('skipped')) parts.push(n('skipped') + ' skipped');
  const last = parts.pop();
  return (parts.length ? parts.join(', ') + ' and ' : '') + last + ' checks';
}

export function prDonutStyle(checks) {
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

export function renderPrChecks() {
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

export function prChecksSummary() {
  const c = prState.checks;
  if (!c || c.error) return { text: c && c.error ? 'Checks unavailable' : 'Checking CI…', state: 'pending' };
  const n = (s) => c.items.filter((i) => i.state === s).length;
  if (c.overall === 'none') return { text: 'No checks', state: 'skipped' };
  if (c.overall === 'failure') return { text: n('failure') + ' failing, ' + n('success') + ' passing', state: 'failure' };
  if (c.overall === 'pending') return { text: n('pending') + ' pending, ' + n('success') + ' passing', state: 'pending' };
  return { text: 'All ' + n('success') + ' checks passed', state: 'success' };
}
