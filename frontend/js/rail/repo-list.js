import { escapeHtml, invoke, parseRustError, showToast } from '../utils.js';
import { isFeatureEnabled } from '../feature-flags.js';
import { openRepoTab } from '../tabs.js';
import { appState, getAccountById } from '../state.js';
import { el } from '../dom.js';
import { EDITOR_APP_MAP, loadSettings } from '../settings-modal.js';
import { copyWithToast, openSimpleContextMenu } from '../branches-commits.js';

let railRepoActionInFlight = false;

export function renderRailList({ onApplyAppState, onSyncActiveRepoView }) {
  const accts = appState.accounts;
  el.accountsCountBadge.textContent = accts.length ? String(accts.length) : '0';

  const query = (appState.repoFilter || '').trim().toLowerCase();
  const filtered = appState.repositories.filter(
    (r) => !query || r.name.toLowerCase().includes(query) || r.path.toLowerCase().includes(query)
  );

  el.repoList.innerHTML = '';
  if (!filtered.length) {
    el.repoList.innerHTML = '<div class="git-empty" style="padding:18px 8px">No repositories yet.<br/>Click <strong>Add ▾</strong> to clone or add a repo.</div>';
    return;
  }

  const frag = document.createDocumentFragment();
  const createRepoRow = (repo) => {
    const row = document.createElement('div');
    row.className = 'rail-repo-item' + (repo.id === appState.activeRepoId ? ' active' : '');
    const acct = getAccountById(repo.accountId);
    const isPrivate = Boolean(repo.isPrivate || repo.private);
    const iconHtml = isPrivate
      ? '<span class="rail-repo-icon" title="Private repository"><svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><rect width="18" height="11" x="3" y="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg></span>'
      : '<span class="rail-repo-icon" title="Repository"><svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/></svg></span>';
    row.innerHTML =
      '<div class="rail-repo-top">' +
        iconHtml +
        '<span class="rail-repo-name"></span>' +
        '<button class="rail-repo-popout" title="Open repository in new window"><svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/></svg></button>' +
        '<button class="rail-repo-remove" title="Remove from list (keeps files on disk)"><svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg></button>' +
      '</div>' +
      '<div class="rail-repo-path"></div>' +
      (acct ? '<div class="rail-repo-acct"><svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><circle cx="7.5" cy="15.5" r="5.5"/><path d="m21 2-9.6 9.6"/><path d="m15.5 7.5 3 3L22 7l-3-3"/></svg> @' + escapeHtml(acct.login) + ' (' + escapeHtml(acct.host) + ')</div>' : '');
    row.querySelector('.rail-repo-name').textContent = repo.name;
    row.querySelector('.rail-repo-path').textContent = repo.path;
    row.querySelector('.rail-repo-path').title = repo.path;
    row.querySelector('.rail-repo-popout').onclick = async (e) => {
      e.stopPropagation();
      try {
        await invoke('open_repo_window', { repoId: repo.id, repoName: repo.name });
      } catch (err) {
        showToast('Open window failed: ' + parseRustError(err).message);
      }
    };
    row.querySelector('.rail-repo-remove').onclick = async (e) => {
      e.stopPropagation();
      if (railRepoActionInFlight) return;
      railRepoActionInFlight = true;
      try {
        const updated = await invoke('remove_repository', { repoId: repo.id });
        onApplyAppState(updated);
        await onSyncActiveRepoView();
        showToast('Removed ' + repo.name + ' from list');
      } catch (err) {
        showToast('Remove repo failed: ' + parseRustError(err).message);
      } finally {
        railRepoActionInFlight = false;
      }
    };
    row.oncontextmenu = (e) => {
      e.preventDefault();
      e.stopPropagation();
      const settings = loadSettings();
      const editorInfo = EDITOR_APP_MAP[settings.externalEditor] || EDITOR_APP_MAP['Visual Studio Code'];
      const openExt = (app) =>
        invoke('open_external', { app, repoPath: repo.path }).catch((err) => showToast(parseRustError(err).message));
      openSimpleContextMenu(e.clientX, e.clientY, repo.name, [
        { label: 'Open on GitHub', onClick: () => openExt('github') },
        { label: 'Open in ' + (settings.externalEditor || 'External Editor'), onClick: () => openExt(editorInfo.app) },
        { label: 'Show in Finder', onClick: () => openExt('finder') },
        { sep: true },
        { label: 'Copy Repository Path', onClick: () => copyWithToast(repo.path, 'Copied repository path') },
        {
          label: 'Open in New Window',
          onClick: () =>
            invoke('open_repo_window', { repoId: repo.id, repoName: repo.name }).catch((err) =>
              showToast('Open window failed: ' + parseRustError(err).message)
            ),
        },
        { sep: true },
        {
          label: 'Remove from List',
          danger: true,
          onClick: async () => {
            if (railRepoActionInFlight) return;
            railRepoActionInFlight = true;
            try {
              const updated = await invoke('remove_repository', { repoId: repo.id });
              onApplyAppState(updated);
              await onSyncActiveRepoView();
              showToast('Removed ' + repo.name + ' from list');
            } catch (err) {
              showToast('Remove repo failed: ' + parseRustError(err).message);
            } finally {
              railRepoActionInFlight = false;
            }
          },
        },
      ]);
    };
    row.onclick = async () => {
      if (railRepoActionInFlight) return;
      railRepoActionInFlight = true;
      try {
        if (isFeatureEnabled('tabs')) {
          await openRepoTab(repo);
        } else {
          const updated = await invoke('set_active_repository', { repoId: repo.id });
          onApplyAppState(updated);
          await onSyncActiveRepoView();
        }
      } catch (err) {
        showToast('Switch repo failed: ' + parseRustError(err).message);
      } finally {
        railRepoActionInFlight = false;
      }
    };
    return row;
  };

  const appendGroup = (label, repos) => {
    const header = document.createElement('div');
    header.className = 'rail-group-header';
    header.textContent = label;
    frag.appendChild(header);
    repos.forEach((repo) => frag.appendChild(createRepoRow(repo)));
  };

  const groupedByAccount = new Map();
  const ungroupedRepos = [];
  filtered.forEach((repo) => {
    const acct = getAccountById(repo.accountId);
    if (acct) {
      if (!groupedByAccount.has(acct.id)) groupedByAccount.set(acct.id, { acct, repos: [] });
      groupedByAccount.get(acct.id).repos.push(repo);
    } else {
      ungroupedRepos.push(repo);
    }
  });
  groupedByAccount.forEach(({ acct, repos }) => {
    const displayName = acct.name ? `${acct.name} — @${acct.login}` : `@${acct.login}`;
    appendGroup(displayName, repos);
  });
  ungroupedRepos.forEach((repo) => frag.appendChild(createRepoRow(repo)));
  el.repoList.appendChild(frag);
}
