import { escapeHtml, invoke, parseRustError, showToast } from '../utils.js';
import { appState, getActiveRepo } from '../state.js';
import { el } from '../dom.js';
import { applyAppState } from '../rail.js';
import { hasOrigin } from '../repository.js';
import { openAccountsModal } from '../accounts.js';
import { runRevertAction } from '../history-actions.js';
import { openConflictModal } from '../conflicts.js';
import { refreshGitStatus, runCherryPickAction, runRebaseAction } from '../stashes-sync.js';
import { changesState } from './state.js';

export function renderCredentialsBanner(cred) {
  const activeRepo = getActiveRepo();
  if (!cred || !activeRepo) {
    if (changesState.lastCredSig === '') return;
    changesState.lastCredSig = '';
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
  if (sig === changesState.lastCredSig) return;
  changesState.lastCredSig = sig;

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

export function renderInProgressBanner(status) {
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
  if (sig === changesState.lastInProgressSig) return;
  changesState.lastInProgressSig = sig;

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

export function updatePushButtons(status) {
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
