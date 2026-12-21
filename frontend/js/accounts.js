import { escapeHtml, invoke, parseRustError, showToast } from './utils.js';
import { appState, getActiveRepo } from './state.js';
import { el } from './dom.js';
import { applyAppState } from './rail.js';
import { withLoading } from './repository.js';
import { refreshGitStatus } from './stashes-sync.js';

// ---- Multi-Account GitHub Modal ----
async function loadSshKeySuggestions() {
  if (!el.sshKeySuggestions) return;
  try {
    const keys = await invoke('github_list_ssh_keys');
    el.sshKeySuggestions.innerHTML = '';
    if (Array.isArray(keys)) {
      keys.forEach((keyPath) => {
        const opt = document.createElement('option');
        opt.value = keyPath;
        el.sshKeySuggestions.appendChild(opt);
      });
      if (el.sshKeyPathInput && !el.sshKeyPathInput.value && keys.length) {
        el.sshKeyPathInput.value = keys[0];
      }
    }
  } catch {
    // ignore suggestion errors
  }
}

function setAccountLoginMode(mode) {
  const isSsh = mode === 'ssh';
  document.querySelectorAll('[data-acct-tab]').forEach((btn) => {
    btn.classList.toggle('active', btn.getAttribute('data-acct-tab') === mode);
  });
  if (el.acctPatForm) el.acctPatForm.classList.toggle('hidden', isSsh);
  if (el.acctSshForm) el.acctSshForm.classList.toggle('hidden', !isSsh);
  if (isSsh) loadSshKeySuggestions();
}

function resetSshLoginForm() {
  if (el.sshHostInput) el.sshHostInput.value = 'github.com';
  if (el.sshKeyNameInput) el.sshKeyNameInput.value = '';
  if (el.sshPublicKeyOutput) el.sshPublicKeyOutput.value = '';
  if (el.sshKeyPathInput) el.sshKeyPathInput.value = '';
  if (el.sshGeneratedKeyBox) el.sshGeneratedKeyBox.classList.add('hidden');
  if (el.acctSshForm) el.acctSshForm.classList.add('hidden');
  document.querySelectorAll('[data-acct-tab="ssh"]').forEach((btn) => {
    btn.classList.remove('active');
  });
}

function openAccountsModal() {
  renderAccountsList();
  el.accountsModal.classList.add('open');
}

function closeAccountsModal() {
  el.accountsModal.classList.remove('open');
}

function renderAccountsList() {
  el.accountsList.innerHTML = '';
  if (!appState.accounts.length) {
    el.accountsList.innerHTML = '<div class="git-empty" style="padding:14px">No GitHub accounts added yet. Import from <code>gh</code> CLI or sign in below.</div>';
    return;
  }
  appState.accounts.forEach((acct) => {
    const isDefault = appState.defaultAccountId === acct.id;
    const card = document.createElement('div');
    card.className = 'acct-card';
    card.innerHTML =
      '<div class="acct-info">' +
        (acct.avatarUrl ? '<img class="acct-avatar" src="' + escapeHtml(acct.avatarUrl) + '" alt="" />' : '<div class="acct-avatar"></div>') +
        '<div style="min-width:0">' +
          '<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">' +
            '<strong>@' + escapeHtml(acct.login) + '</strong>' +
            '<span class="ghd-branch-pill">' + escapeHtml(acct.host) + '</span>' +
            '<span class="ghd-branch-pill">' + escapeHtml(acct.authMethod) + '</span>' +
            (isDefault ? '<span class="ghd-branch-pill default-pill">default</span>' : '') +
          '</div>' +
          '<div style="font-size:11.5px;color:var(--muted)">' + escapeHtml(acct.name) + ' &lt;' + escapeHtml(acct.email) + '&gt;</div>' +
        '</div>' +
      '</div>' +
      '<div style="display:flex;gap:6px;flex-shrink:0">' +
        (!isDefault ? '<button class="ghd-btn ghd-btn-sm set-def-btn">Set Default</button>' : '') +
        '<button class="ghd-btn ghd-btn-danger ghd-btn-sm remove-acct-btn">Sign Out</button>' +
      '</div>';

    const defBtn = card.querySelector('.set-def-btn');
    if (defBtn) {
      defBtn.onclick = () => withLoading(defBtn, async () => {
        try {
          const updated = await invoke('github_set_default_account', { accountId: acct.id });
          applyAppState(updated);
          renderAccountsList();
          showToast('Default GitHub account set to @' + acct.login);
        } catch (err) {
          showToast(parseRustError(err).message);
        }
      });
    }
    const removeBtn = card.querySelector('.remove-acct-btn');
    removeBtn.onclick = () => withLoading(removeBtn, async () => {
      try {
        const updated = await invoke('github_remove_account', { accountId: acct.id });
        applyAppState(updated);
        renderAccountsList();
        if (getActiveRepo()) refreshGitStatus().catch(() => {});
        showToast('Signed out @' + acct.login);
      } catch (err) {
        showToast(parseRustError(err).message);
      }
    });
    el.accountsList.appendChild(card);
  });
}

export { closeAccountsModal, loadSshKeySuggestions, openAccountsModal, renderAccountsList, resetSshLoginForm, setAccountLoginMode };
