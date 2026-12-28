import { escapeHtml } from '../utils.js';
import { detectLanguage, highlightCodeLine } from '../syntax.js';
import { renderPrBody } from '../markdown.js';
import { prCheckIcon, prRelTime, prState } from './state.js';

export function renderPrHunk(hunk, filename) {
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

export function renderPrComment(c) {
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

export function renderPrMergeBox(d) {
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
