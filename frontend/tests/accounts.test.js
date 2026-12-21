import { describe, it, expect, vi, beforeEach } from 'vitest';

const applyAppStateMock = vi.fn();
const refreshGitStatusMock = vi.fn();
const withLoadingMock = vi.fn((_btn, fn) => fn());

vi.mock('../js/rail.js', () => ({
  applyAppState: (...args) => applyAppStateMock(...args),
}));
vi.mock('../js/repository.js', () => ({
  withLoading: (...args) => withLoadingMock(...args),
}));
vi.mock('../js/stashes-sync.js', () => ({
  refreshGitStatus: (...args) => refreshGitStatusMock(...args),
}));

describe('accounts', () => {
  beforeEach(() => {
    vi.resetModules();
    applyAppStateMock.mockReset();
    refreshGitStatusMock.mockReset();
    withLoadingMock.mockClear();
    document.body.innerHTML = `
      <div id="accountsModal">
        <div id="accountsList"></div>
      </div>
      <div id="toast"></div>
    `;
  });

  it('opens and closes modal and renders empty state', async () => {
    const { appState } = await import('../js/state.js');
    const { el } = await import('../js/dom.js');
    const { openAccountsModal, closeAccountsModal } = await import('../js/accounts.js');

    appState.accounts = [];
    openAccountsModal();
    expect(el.accountsModal.classList.contains('open')).toBe(true);
    expect(el.accountsList.textContent).toContain('No GitHub accounts added yet');

    closeAccountsModal();
    expect(el.accountsModal.classList.contains('open')).toBe(false);
  });

  it('renders accounts and handles set default and sign out (success & error)', async () => {
    const { appState } = await import('../js/state.js');
    const { el } = await import('../js/dom.js');
    const { renderAccountsList } = await import('../js/accounts.js');

    appState.accounts = [
      {
        id: 'a1',
        login: 'alice',
        host: 'github.com',
        authMethod: 'pat',
        name: 'Alice',
        email: 'alice@example.com',
        avatarUrl: 'https://example.com/a.png',
      },
      {
        id: 'a2',
        login: 'bob',
        host: 'ghe.local',
        authMethod: 'gh-cli',
        name: 'Bob',
        email: 'bob@example.com',
        avatarUrl: '',
      },
    ];
    appState.defaultAccountId = 'a1';
    appState.repositories = [{ id: 'r1', path: '/repo' }];
    appState.activeRepoId = 'r1';

    renderAccountsList();
    const cards = el.accountsList.querySelectorAll('.acct-card');
    expect(cards.length).toBe(2);
    expect(cards[0].querySelector('img.acct-avatar')).not.toBeNull();
    expect(cards[0].querySelector('.default-pill')).not.toBeNull();
    expect(cards[0].querySelector('.set-def-btn')).toBeNull();
    expect(cards[1].querySelector('div.acct-avatar')).not.toBeNull();
    expect(cards[1].querySelector('.set-def-btn')).not.toBeNull();

    // Set default success
    window.__TAURI__.core.invoke.mockResolvedValueOnce({ defaultAccountId: 'a2' });
    await cards[1].querySelector('.set-def-btn').onclick();
    expect(window.__TAURI__.core.invoke).toHaveBeenCalledWith('github_set_default_account', {
      accountId: 'a2',
    });
    expect(applyAppStateMock).toHaveBeenCalledWith({ defaultAccountId: 'a2' });
    expect(document.getElementById('toast').textContent).toBe('Default GitHub account set to @bob');

    // Set default error
    window.__TAURI__.core.invoke.mockRejectedValueOnce(new Error('set default failed'));
    await el.accountsList.querySelectorAll('.acct-card')[1].querySelector('.set-def-btn').onclick();
    expect(document.getElementById('toast').textContent).toBe('set default failed');

    // Remove account success with active repo (and refreshGitStatus rejecting)
    window.__TAURI__.core.invoke.mockResolvedValueOnce({ accounts: [] });
    refreshGitStatusMock.mockRejectedValueOnce(new Error('refresh err'));
    await el.accountsList.querySelectorAll('.acct-card')[0].querySelector('.remove-acct-btn').onclick();
    expect(window.__TAURI__.core.invoke).toHaveBeenCalledWith('github_remove_account', {
      accountId: 'a1',
    });
    expect(refreshGitStatusMock).toHaveBeenCalledTimes(1);
    expect(document.getElementById('toast').textContent).toBe('Signed out @alice');

    // Remove account success without active repo
    appState.activeRepoId = null;
    window.__TAURI__.core.invoke.mockResolvedValueOnce({ accounts: [] });
    await el.accountsList.querySelectorAll('.acct-card')[1].querySelector('.remove-acct-btn').onclick();
    expect(refreshGitStatusMock).toHaveBeenCalledTimes(1);

    // Remove account error
    window.__TAURI__.core.invoke.mockRejectedValueOnce('remove failed');
    await el.accountsList.querySelectorAll('.acct-card')[0].querySelector('.remove-acct-btn').onclick();
    expect(document.getElementById('toast').textContent).toBe('remove failed');
  });

  it('switches between PAT and SSH login tabs and loads SSH key suggestions', async () => {
    document.body.innerHTML = `
      <div id="accountsModal">
        <div id="accountsList"></div>
        <button class="acct-mode-tab active" data-acct-tab="pat">PAT</button>
        <button class="acct-mode-tab" data-acct-tab="ssh">SSH</button>
        <div id="acctPatForm"></div>
        <div id="acctSshForm" class="hidden">
          <input id="sshKeyPathInput" />
          <datalist id="sshKeySuggestions"></datalist>
        </div>
      </div>
      <div id="toast"></div>
    `;
    const { el } = await import('../js/dom.js');
    const { setAccountLoginMode } = await import('../js/accounts.js');

    window.__TAURI__.core.invoke.mockResolvedValueOnce(['/Users/me/.ssh/id_ed25519']);
    setAccountLoginMode('ssh');
    await new Promise((r) => setTimeout(r, 0));

    expect(el.acctPatForm.classList.contains('hidden')).toBe(true);
    expect(el.acctSshForm.classList.contains('hidden')).toBe(false);
    expect(window.__TAURI__.core.invoke).toHaveBeenCalledWith('github_list_ssh_keys');
    expect(el.sshKeyPathInput.value).toBe('/Users/me/.ssh/id_ed25519');
    expect(el.sshKeySuggestions.querySelectorAll('option').length).toBe(1);

    setAccountLoginMode('pat');
    expect(el.acctPatForm.classList.contains('hidden')).toBe(false);
    expect(el.acctSshForm.classList.contains('hidden')).toBe(true);
  });

  it('clears inputs and hides SSH form when resetSshLoginForm is called', async () => {
    document.body.innerHTML = `
      <div id="accountsModal">
        <div id="accountsList"></div>
        <button class="acct-mode-tab" data-acct-tab="pat">PAT</button>
        <button class="acct-mode-tab active" data-acct-tab="ssh">SSH</button>
        <div id="acctPatForm" class="hidden"></div>
        <div id="acctSshForm">
          <input id="sshHostInput" value="github.enterprise.local" />
          <input id="sshKeyNameInput" value="id_ed25519_work" />
          <div id="sshGeneratedKeyBox">
            <textarea id="sshPublicKeyOutput">ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAItest</textarea>
          </div>
          <input id="sshKeyPathInput" value="/Users/me/.ssh/id_ed25519_work" />
          <datalist id="sshKeySuggestions"></datalist>
        </div>
      </div>
      <div id="toast"></div>
    `;
    const { el } = await import('../js/dom.js');
    const { resetSshLoginForm, setAccountLoginMode } = await import('../js/accounts.js');

    resetSshLoginForm();

    expect(el.sshHostInput.value).toBe('github.com');
    expect(el.sshKeyNameInput.value).toBe('');
    expect(el.sshPublicKeyOutput.value).toBe('');
    expect(el.sshKeyPathInput.value).toBe('');
    expect(el.sshGeneratedKeyBox.classList.contains('hidden')).toBe(true);
    expect(el.acctSshForm.classList.contains('hidden')).toBe(true);
    expect(document.querySelector('[data-acct-tab="ssh"]').classList.contains('active')).toBe(false);

    // Re-selecting SSH tab re-opens the form cleanly
    window.__TAURI__.core.invoke.mockResolvedValueOnce(['/Users/me/.ssh/id_ed25519']);
    setAccountLoginMode('ssh');
    await new Promise((r) => setTimeout(r, 0));
    expect(el.acctSshForm.classList.contains('hidden')).toBe(false);
    expect(document.querySelector('[data-acct-tab="ssh"]').classList.contains('active')).toBe(true);
  });
});
