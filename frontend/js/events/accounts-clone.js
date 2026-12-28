import { debounce, invoke, openFolderDialog, openUrlInBrowser, parseRustError, showToast } from '../utils.js';
import { getActiveRepo, gitState } from '../state.js';
import { el } from '../dom.js';
import { applyAppState, syncActiveRepoView } from '../rail.js';
import { withLoading } from '../repository.js';
import {
  closeAccountsModal,
  loadSshKeySuggestions,
  openAccountsModal,
  renderAccountsList,
  resetSshLoginForm,
  setAccountLoginMode,
} from '../accounts.js';
import {
  closeCloneModal,
  loadCloneGithubRepos,
  renderCloneGithubRepoList,
  setCloneMode,
} from '../clone.js';
import { refreshGitStatus } from '../stashes-sync.js';

// Accounts modal events
el.accountsModalCloseBtn.onclick = closeAccountsModal;
el.accountsDoneBtn.onclick = closeAccountsModal;
el.accountsModal.onclick = (e) => { if (e.target === el.accountsModal) closeAccountsModal(); };

el.importGhCliBtn.onclick = () => withLoading(el.importGhCliBtn, async () => {
  el.importGhCliBtn.disabled = true;
  el.importGhCliBtn.textContent = 'Importing...';
  try {
    const imported = await invoke('github_import_gh_cli');
    const state = await invoke('get_app_state');
    applyAppState(state);
    renderAccountsList();
    if (getActiveRepo()) refreshGitStatus().catch(() => {});
    showToast('Imported ' + imported.length + ' account(s) from gh CLI');
  } catch (err) {
    showToast(parseRustError(err).message);
  } finally {
    el.importGhCliBtn.disabled = false;
    el.importGhCliBtn.textContent = '⚡ Import from gh CLI';
  }
});

el.patLoginBtn.onclick = () => withLoading(el.patLoginBtn, async () => {
  const host = el.patHostInput.value.trim() || 'github.com';
  const token = el.patTokenInput.value.trim();
  if (!token) { showToast('Please enter a Personal Access Token'); return; }
  el.patLoginBtn.disabled = true;
  el.patLoginBtn.textContent = 'Signing in...';
  try {
    const acct = await invoke('github_login_pat', { host, token });
    el.patTokenInput.value = '';
    const state = await invoke('get_app_state');
    applyAppState(state);
    renderAccountsList();
    if (getActiveRepo()) refreshGitStatus().catch(() => {});
    showToast('Signed in as @' + acct.login);
  } catch (err) {
    showToast(parseRustError(err).message);
  } finally {
    el.patLoginBtn.disabled = false;
    el.patLoginBtn.textContent = 'Sign In with Token';
  }
});

document.querySelectorAll('[data-acct-tab]').forEach((btn) => {
  btn.onclick = () => setAccountLoginMode(btn.getAttribute('data-acct-tab'));
});

if (el.sshGenerateKeyBtn) {
  el.sshGenerateKeyBtn.onclick = () => withLoading(el.sshGenerateKeyBtn, async () => {
    const name = el.sshKeyNameInput ? el.sshKeyNameInput.value.trim() : '';
    if (!name) {
      showToast('Please enter a name for the SSH key');
      return;
    }
    el.sshGenerateKeyBtn.disabled = true;
    el.sshGenerateKeyBtn.textContent = 'Generating...';
    try {
      const generated = await invoke('github_generate_ssh_key', { name, comment: null });
      if (el.sshKeyPathInput) el.sshKeyPathInput.value = generated.privateKeyPath;
      if (el.sshPublicKeyOutput) el.sshPublicKeyOutput.value = generated.publicKey;
      if (el.sshGeneratedKeyBox) el.sshGeneratedKeyBox.classList.remove('hidden');
      loadSshKeySuggestions().catch(() => {});
      showToast('SSH key generated. Add the public key to GitHub, then sign in.');
    } catch (err) {
      showToast(parseRustError(err).message);
    } finally {
      el.sshGenerateKeyBtn.disabled = false;
      el.sshGenerateKeyBtn.textContent = 'Generate SSH Key';
    }
  });
}

if (el.sshCopyPubKeyBtn) {
  el.sshCopyPubKeyBtn.onclick = async () => {
    const pubKey = el.sshPublicKeyOutput ? el.sshPublicKeyOutput.value.trim() : '';
    if (!pubKey) return;
    try {
      await navigator.clipboard.writeText(pubKey);
      showToast('Public key copied to clipboard');
    } catch {
      showToast('Failed to copy public key');
    }
  };
}

if (el.sshOpenGithubSettingsBtn) {
  el.sshOpenGithubSettingsBtn.onclick = () => {
    const rawHost = el.sshHostInput ? el.sshHostInput.value.trim() : '';
    const host = rawHost.replace(/^https?:\/\//i, '').replace(/\/+$/, '') || 'github.com';
    openUrlInBrowser('https://' + host + '/settings/ssh/new');
  };
}

if (el.sshLoginBtn) {
  el.sshLoginBtn.onclick = () => withLoading(el.sshLoginBtn, async () => {
    const host = el.sshHostInput.value.trim() || 'github.com';
    const keyPath = el.sshKeyPathInput.value.trim();
    if (!keyPath) { showToast('Please enter an SSH private key path'); return; }
    el.sshLoginBtn.disabled = true;
    el.sshLoginBtn.textContent = 'Signing in...';
    try {
      const acct = await invoke('github_login_ssh', { host, keyPath });
      resetSshLoginForm();
      const state = await invoke('get_app_state');
      applyAppState(state);
      renderAccountsList();
      if (getActiveRepo()) refreshGitStatus().catch(() => {});
      showToast('Signed in via SSH as @' + acct.login);
    } catch (err) {
      showToast(parseRustError(err).message);
    } finally {
      el.sshLoginBtn.disabled = false;
      el.sshLoginBtn.textContent = 'Sign In with SSH Key';
    }
  });
}

// Clone modal events
el.cloneModalCloseBtn.onclick = closeCloneModal;
el.cloneCancelBtn.onclick = closeCloneModal;
el.cloneModal.onclick = (e) => { if (e.target === el.cloneModal) closeCloneModal(); };
el.cloneManageAccountsBtn.onclick = () => { closeCloneModal(); openAccountsModal(); };

document.querySelectorAll('[data-clone-tab]').forEach((btn) => {
  btn.onclick = () => setCloneMode(btn.getAttribute('data-clone-tab'));
});

el.cloneAccountSelect.onchange = () => {
  if (gitState.cloneModal.mode === 'github') loadCloneGithubRepos();
};
el.cloneRefreshReposBtn.onclick = () => withLoading(el.cloneRefreshReposBtn, () => loadCloneGithubRepos());
el.cloneRepoSearch.oninput = debounce(renderCloneGithubRepoList, 100);

el.cloneUrlInput.oninput = () => {
  const val = el.cloneUrlInput.value.trim().replace(/\/+$/, '');
  const seg = val.split('/').pop() || '';
  const derived = seg.replace(/\.git$/i, '');
  if (derived) el.cloneFolderNameInput.value = derived;
};

el.cloneBrowseDirBtn.onclick = async () => {
  const dir = await openFolderDialog('Choose destination folder for clone');
  if (dir) el.cloneParentDirInput.value = dir;
};

el.cloneConfirmBtn.onclick = () => withLoading(el.cloneConfirmBtn, async () => {
  const url = el.cloneUrlInput.value.trim();
  const parentDir = el.cloneParentDirInput.value.trim();
  const folderName = el.cloneFolderNameInput.value.trim();
  const accountId = el.cloneAccountSelect.value || null;
  const configureIdentity = el.cloneConfigureIdentity.checked;

  if (!url) { showToast('Please select a repository or enter a Git URL'); return; }
  if (!parentDir) { showToast('Please choose a destination folder'); return; }

  el.cloneConfirmBtn.disabled = true;
  el.cloneStatusText.textContent = 'Cloning repository...';
  try {
    const saved = await invoke('clone_repository', {
      url,
      parentDir,
      folderName,
      accountId,
      configureIdentity,
    });
    const state = await invoke('get_app_state');
    applyAppState(state);
    closeCloneModal();
    if (!document.body.classList.contains('explore-standalone-window')) {
      await syncActiveRepoView();
    }
    showToast('Cloned ' + saved.name);
  } catch (err) {
    el.cloneStatusText.textContent = '';
    showToast('Clone failed: ' + parseRustError(err).message);
  } finally {
    el.cloneConfirmBtn.disabled = false;
  }
});
