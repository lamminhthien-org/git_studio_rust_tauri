import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const mockInvoke = vi.fn();
const mockShowToast = vi.fn();
const mockGetFeatureFlags = vi.fn();
const mockSetFeatureEnabled = vi.fn();
const mockApplyTheme = vi.fn();
const mockApplyFontTheme = vi.fn();
const mockWithLoading = vi.fn((_btn, fn) => fn());
const mockAppState = { theme: 'dark', fontTheme: 'system', accounts: [] };

const MOCK_THEMES = [
  {
    id: 'system',
    name: 'System (Auto)',
    subtitle: 'Syncs with macOS Light / Dark',
    split: true,
    lightPreview: { rail: '#eff2f5', canvas: '#ffffff', accent: '#0969da', add: '#dafbe1', del: '#ffebe9' },
    darkPreview: { rail: '#010409', canvas: '#0d1117', accent: '#1f6feb', add: '#238636', del: '#f85149' },
  },
  {
    id: 'dark',
    name: 'GitHub Dark',
    subtitle: 'Default dark theme',
    preview: { rail: '#010409', canvas: '#0d1117', bar: '#30363d', accent: '#1f6feb', add: '#2ea043', del: '#f85149' },
  },
  {
    id: 'light',
    name: 'GitHub Light',
    subtitle: 'Default light theme',
    preview: { rail: '#eff2f5', canvas: '#ffffff', bar: '#d0d7de', accent: '#0969da', add: '#1f883d', del: '#cf222e' },
  },
  {
    id: 'nord',
    name: 'Nord',
    subtitle: 'Arctic, north-bluish dark',
    preview: { rail: '#242933', canvas: '#2e3440', bar: '#434c5e', accent: '#88c0d0', add: '#a3be8c', del: '#bf616a' },
  },
];

const MOCK_FONT_THEMES = [
  { id: 'system', name: 'System (SF Mono)', subtitle: 'Native macOS monospace', monoStack: 'ui-monospace, monospace' },
  { id: 'jetbrains-mono', name: 'JetBrains Mono', subtitle: 'Increased x-height', monoStack: '"JetBrains Mono", monospace' },
  { id: 'fira-code', name: 'Fira Code', subtitle: 'Programming ligatures', monoStack: '"Fira Code", monospace' },
];

vi.mock('../js/utils.js', () => ({
  invoke: (...args) => mockInvoke(...args),
  showToast: (...args) => mockShowToast(...args),
}));

vi.mock('../js/feature-flags.js', () => ({
  FEATURE_FLAGS: [
    { id: 'exp_a', name: 'Exp A', description: 'Desc A' },
    { id: 'exp_b', name: 'Exp B', description: 'Desc B' },
  ],
  getFeatureFlags: (...args) => mockGetFeatureFlags(...args),
  setFeatureEnabled: (...args) => mockSetFeatureEnabled(...args),
}));

vi.mock('../js/state.js', () => ({
  appState: mockAppState,
  GITHUB_THEMES: MOCK_THEMES,
  DEV_FONT_THEMES: MOCK_FONT_THEMES,
}));

vi.mock('../js/theme.js', () => ({
  applyTheme: (...args) => mockApplyTheme(...args),
  applyFontTheme: (...args) => mockApplyFontTheme(...args),
  getFontThemeMeta: (id) => MOCK_FONT_THEMES.find((f) => f.id === id) || MOCK_FONT_THEMES[0],
}));

vi.mock('../js/repository.js', () => ({
  withLoading: (...args) => mockWithLoading(...args),
}));

describe('settings-modal.js', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    localStorage.clear();
    document.body.innerHTML = '';
    document.documentElement.className = '';
    document.documentElement.style.cssText = '';
    mockAppState.theme = 'dark';
    mockAppState.fontTheme = 'system';
    mockAppState.accounts = [];
    mockGetFeatureFlags.mockReturnValue({ exp_a: true, exp_b: false });
    mockInvoke.mockResolvedValue(null);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('loads default settings, handles invalid JSON, and resolves configured external editor', async () => {
    localStorage.setItem('git-studio-theme', 'light');
    const mod = await import('../js/settings-modal.js');

    expect(mod.loadSettings().theme).toBe('light');
    expect(mod.getConfiguredExternalEditor()).toEqual(mod.EDITOR_APP_MAP['Visual Studio Code']);

    localStorage.setItem('git-studio-settings', JSON.stringify({ externalEditor: 'Cursor' }));
    expect(mod.getConfiguredExternalEditor()).toEqual(mod.EDITOR_APP_MAP.Cursor);

    localStorage.setItem('git-studio-settings', JSON.stringify({ externalEditor: 'Unknown Editor' }));
    expect(mod.getConfiguredExternalEditor()).toEqual(mod.EDITOR_APP_MAP['Visual Studio Code']);

    localStorage.setItem('git-studio-settings', '{bad json');
    expect(mod.loadSettings().externalEditor).toBe('Visual Studio Code');
  });

  it('saves settings, applies visual settings, and handles localStorage theme read error', async () => {
    const mod = await import('../js/settings-modal.js');
    const listener = vi.fn();
    window.addEventListener('git-studio-settings-changed', listener);

    mod.saveSettings({
      ...mod.loadSettings(),
      theme: 'light',
      underlineLinks: true,
      diffTabSize: 0,
    });

    expect(mockApplyTheme).toHaveBeenCalledWith('light', { persist: true });
    expect(document.documentElement.classList.contains('a11y-underline-links')).toBe(true);
    expect(document.documentElement.style.getPropertyValue('--diff-tab-size')).toBe('4');
    expect(listener).toHaveBeenCalledTimes(1);

    // Trigger applyVisualSettings with no theme and localStorage.getItem throwing
    const getItemSpy = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('storage denied');
    });
    mod.saveSettings({ ...mod.loadSettings(), theme: 'dark', underlineLinks: false, diffTabSize: 2 });
    expect(document.documentElement.style.getPropertyValue('--diff-tab-size')).toBe('2');

    mod.saveSettings({ ...mod.loadSettings(), theme: '' });
    getItemSpy.mockRestore();
    window.removeEventListener('git-studio-settings-changed', listener);
  });

  it('skips applyTheme on load when stored theme differs from settings theme', async () => {
    localStorage.setItem('git-studio-theme', 'light');
    localStorage.setItem('git-studio-settings', JSON.stringify({ theme: 'dark' }));
    await import('../js/settings-modal.js');
    expect(mockApplyTheme).not.toHaveBeenCalled();
  });

  it('applies theme on load when no active theme is set', async () => {
    mockAppState.theme = '';
    await import('../js/settings-modal.js');
    expect(mockApplyTheme).toHaveBeenCalledWith('dark', { persist: false });
  });

  it('closeSettingsModal before mount is a no-op', async () => {
    const mod = await import('../js/settings-modal.js');
    expect(() => mod.closeSettingsModal()).not.toThrow();
  });

  it('opens modal, loads global git config variants, renders accounts, and handles stale open seq', async () => {
    const mod = await import('../js/settings-modal.js');
    mockAppState.accounts = [
      { name: 'Alice', login: 'alice', host: 'github.com' },
      { login: 'bob' },
      {},
    ];
    mockInvoke.mockResolvedValueOnce({
      userName: 'Alice Dev',
      userEmail: 'alice@example.com',
      initDefaultBranch: 'trunk',
    });

    await mod.openSettingsModal();
    const modal = document.getElementById('settingsModal');
    expect(modal.classList.contains('open')).toBe(true);
    expect(modal.querySelector('#setGitAuthorDisplayName').textContent).toBe('Alice Dev');
    expect(modal.querySelector('#setGitAuthorDisplayEmail').textContent).toBe('alice@example.com');
    expect(modal.querySelector('#setGitDefaultBranch').value).toBe('trunk');
    expect(modal.querySelectorAll('#settingsAccountsList .settings-account-card')).toHaveLength(3);

    // Re-open with defaultBranch fallback, non-array accounts, and no appState.theme
    mockAppState.theme = '';
    mockAppState.accounts = null;
    localStorage.setItem(
      'git-studio-settings',
      JSON.stringify({ externalEditor: 'Configure Custom Editor...' })
    );
    mockInvoke.mockResolvedValueOnce({ defaultBranch: 'develop' });
    await mod.openSettingsModal('git');
    expect(modal.querySelector('#setGitDefaultBranch').value).toBe('develop');
    expect(modal.querySelector('#setCustomEditorFields').style.display).toBe('flex');
    expect(modal.querySelector('#settingsAccountsList').textContent).toContain('No accounts signed in yet');

    // Re-open with empty globalCfg object (no userName, userEmail, initDefaultBranch, defaultBranch)
    mockInvoke.mockResolvedValueOnce({});
    await mod.openSettingsModal('accounts');

    // Re-open when get_global_git_config rejects
    mockInvoke.mockRejectedValueOnce(new Error('no tauri'));
    await mod.openSettingsModal('appearance');
    expect(modal.classList.contains('open')).toBe(true);

    // Stale open sequence on resolve
    let resolveCfg;
    mockInvoke.mockReturnValueOnce(new Promise((r) => { resolveCfg = r; }));
    const p1 = mod.openSettingsModal('accounts');
    mod.closeSettingsModal();
    resolveCfg({ userName: 'Stale' });
    await p1;
    expect(modal.classList.contains('open')).toBe(false);

    // Stale open sequence on reject
    let rejectCfg;
    mockInvoke.mockReturnValueOnce(new Promise((_r, rej) => { rejectCfg = rej; }));
    const p2 = mod.openSettingsModal('accounts');
    mod.closeSettingsModal();
    rejectCfg(new Error('stale err'));
    await p2;
    expect(modal.classList.contains('open')).toBe(false);
  });

  it('wires all modal interactions and saves settings including fallback values and invoke error', async () => {
    const openAccountsBtn = document.createElement('button');
    openAccountsBtn.id = 'openAccountsBtn';
    const openAccountsClick = vi.fn();
    openAccountsBtn.addEventListener('click', openAccountsClick);
    document.body.appendChild(openAccountsBtn);

    const mod = await import('../js/settings-modal.js');
    await mod.openSettingsModal('accounts');
    const modal = document.getElementById('settingsModal');

    // Tab switching
    modal.querySelector('[data-settings-tab="git"]').click();
    expect(modal.querySelector('[data-settings-panel="git"]').classList.contains('active')).toBe(true);

    // Git sub-tabs
    modal.querySelector('[data-git-subtab="hooks"]').click();
    expect(modal.querySelector('[data-git-subpanel="hooks"]').classList.contains('active')).toBe(true);

    // Add account dropdown toggle + outside click + item click
    const addBtn = modal.querySelector('#settingsAddAccountBtn');
    const addMenu = modal.querySelector('#settingsAddAccountMenu');
    addBtn.click();
    expect(addMenu.classList.contains('open')).toBe(true);
    // Click inside menu (not closing via document handler)
    addMenu.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(addMenu.classList.contains('open')).toBe(true);
    // Click outside closes menu
    document.body.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(addMenu.classList.contains('open')).toBe(false);
    // Click item closes modal and clicks openAccountsBtn
    addBtn.click();
    addMenu.querySelector('[data-account-type="github"]').click();
    expect(openAccountsClick).toHaveBeenCalledTimes(1);
    expect(modal.classList.contains('open')).toBe(false);

    // Item click when openAccountsBtn does not exist
    openAccountsBtn.remove();
    await mod.openSettingsModal('accounts');
    addBtn.click();
    addMenu.querySelector('[data-account-type="enterprise"]').click();
    expect(modal.classList.contains('open')).toBe(false);

    // Re-open for editor, author, theme, backdrop, cancel, close, and save
    await mod.openSettingsModal('integrations');
    const editorSelect = modal.querySelector('#setExternalEditor');
    editorSelect.value = 'Configure Custom Editor...';
    editorSelect.dispatchEvent(new Event('change'));
    expect(modal.querySelector('#setCustomEditorFields').style.display).toBe('flex');
    editorSelect.value = 'Zed';
    editorSelect.dispatchEvent(new Event('change'));
    expect(modal.querySelector('#setCustomEditorFields').style.display).toBe('none');

    // Edit Git Author toggle
    const editAuthorBtn = modal.querySelector('#setEditGitAuthorBtn');
    const authorEditor = modal.querySelector('#setGitAuthorEditor');
    editAuthorBtn.click();
    expect(authorEditor.style.display).toBe('flex');
    editAuthorBtn.click();
    expect(authorEditor.style.display).toBe('none');

    // Theme cards
    modal.querySelector('[data-theme-choice="light"]').click();
    expect(modal.querySelector('[data-theme-choice="light"]').classList.contains('active')).toBe(true);
    modal.querySelector('[data-theme-choice="nord"]').click();
    expect(modal.querySelector('[data-theme-choice="nord"]').classList.contains('active')).toBe(true);

    // Developer font theme selector + live preview
    const fontSelect = modal.querySelector('#setFontTheme');
    fontSelect.value = 'jetbrains-mono';
    fontSelect.dispatchEvent(new Event('change'));
    expect(modal.querySelector('#setFontThemePreview').style.fontFamily).toContain('JetBrains Mono');

    // Backdrop click on child does not close; click on backdrop closes
    modal.querySelector('.settings-dialog').click();
    expect(modal.classList.contains('open')).toBe(true);
    modal.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(modal.classList.contains('open')).toBe(false);

    // Cancel and Close buttons
    await mod.openSettingsModal('accounts');
    modal.querySelector('#settingsCancelBtn').click();
    expect(modal.classList.contains('open')).toBe(false);

    await mod.openSettingsModal('accounts');
    modal.querySelector('#settingsCloseBtn').click();
    expect(modal.classList.contains('open')).toBe(false);

    // Save with checked gitIdentityMode, non-empty customEditorArgs & gitDefaultBranch, valid diffTabSize
    await mod.openSettingsModal('accounts');
    modal.querySelector('input[name="gitIdentityMode"][value="per-account"]').checked = true;
    modal.querySelector('#setCustomEditorArgs').value = '--wait %TARGET_PATH%';
    modal.querySelector('#setGitDefaultBranch').value = 'main';
    modal.querySelector('#setDiffTabSize').value = '2';
    mockInvoke.mockResolvedValueOnce(undefined);
    modal.querySelector('#settingsSaveBtn').click();
    await new Promise((r) => setTimeout(r, 0));
    expect(mod.loadSettings().gitIdentityMode).toBe('per-account');
    expect(mod.loadSettings().customEditorArgs).toBe('--wait %TARGET_PATH%');

    // Save button with empty fallbacks & unchecked radio & invalid diffTabSize & invoke rejection
    await mod.openSettingsModal('accounts');
    modal.querySelector('#setCustomEditorArgs').value = '   ';
    modal.querySelector('#setGitDefaultBranch').value = '   ';
    modal.querySelectorAll('input[name="gitIdentityMode"]').forEach((r) => { r.checked = false; });
    const diffSelect = modal.querySelector('#setDiffTabSize');
    const badOpt = document.createElement('option');
    badOpt.value = '0';
    diffSelect.appendChild(badOpt);
    diffSelect.value = '0';
    mockInvoke.mockRejectedValueOnce(new Error('ipc unavailable'));

    modal.querySelector('#settingsSaveBtn').click();
    await new Promise((r) => setTimeout(r, 0));

    expect(mockSetFeatureEnabled).toHaveBeenCalledWith('exp_a', true);
    expect(mockSetFeatureEnabled).toHaveBeenCalledWith('exp_b', false);
    expect(mockShowToast).toHaveBeenCalledWith('Settings saved');
    expect(modal.classList.contains('open')).toBe(false);
    const saved = mod.loadSettings();
    expect(saved.customEditorArgs).toBe('%TARGET_PATH%');
    expect(saved.gitIdentityMode).toBe('global');
    expect(saved.gitDefaultBranch).toBe('main');
    expect(saved.diffTabSize).toBe(4);
  });

  it('persists developer color theme and font theme from Appearance tab', async () => {
    const mod = await import('../js/settings-modal.js');
    await mod.openSettingsModal('appearance');
    const modal = document.getElementById('settingsModal');

    modal.querySelector('[data-theme-choice="nord"]').click();
    const fontSelect = modal.querySelector('#setFontTheme');
    fontSelect.value = 'fira-code';
    fontSelect.dispatchEvent(new Event('change'));

    modal.querySelector('#settingsSaveBtn').click();
    await new Promise((r) => setTimeout(r, 0));

    expect(mockApplyTheme).toHaveBeenCalledWith('nord', { persist: true });
    expect(mockApplyFontTheme).toHaveBeenCalledWith('fira-code');
    expect(mod.loadSettings().theme).toBe('nord');
    expect(mod.loadSettings().fontTheme).toBe('fira-code');
  });
});
