import { appState } from '../state.js';
import { applyFontTheme, applyTheme } from '../theme.js';

const SETTINGS_STORAGE_KEY = 'git-studio-settings';

export const EDITOR_APP_MAP = {
  'Visual Studio Code': { app: 'vscode', label: 'VS Code' },
  VSRustium: { app: 'vsrustium', label: 'VSRustium' },
  RSCode: { app: 'rscode', label: 'RSCode' },
  Cursor: { app: 'cursor', label: 'Cursor' },
  Antigravity: { app: 'antigravity', label: 'Antigravity' },
  Zed: { app: 'zed', label: 'Zed' },
  Windsurf: { app: 'windsurf', label: 'Windsurf' },
  'Sublime Text': { app: 'sublime', label: 'Sublime Text' },
  Xcode: { app: 'xcode', label: 'Xcode' },
  Orca: { app: 'orca', label: 'Orca' },
};

export const DEFAULT_SETTINGS = {
  // Integrations
  externalEditor: 'Visual Studio Code',
  customEditorPath: '',
  customEditorArgs: '%TARGET_PATH%',
  shell: 'Ghostty',
  // Git
  gitIdentityMode: 'global', // 'global' | 'per-account'
  gitAuthorName: '',
  gitAuthorEmail: '',
  gitDefaultBranch: 'main',
  gitLoadHookEnv: true,
  // Appearance
  theme: localStorage.getItem('git-studio-theme') || 'dark',
  fontTheme: localStorage.getItem('git-studio-font-theme') || 'system',
  dateFormat: 'MM/dd/yyyy',
  timeFormat: '12-hour',
  numberFormat: '1,000.00',
  preferAbsoluteDates: false,
  diffTabSize: 4,
  alwaysShowWorktreeList: false,
  // Notifications
  enableNotifications: true,
  // Prompts
  promptRemoveRepo: true,
  promptDiscardChanges: true,
  promptForcePush: true,
  promptUndoCommit: true,
  promptCreateFork: true,
  // Advanced
  showStatusIconsInRepoList: true,
  submitUsageStats: false,
  useGitCredentialManager: true,
  // Accessibility
  underlineLinks: false,
  showCheckMarksInDiff: false,
};

export function getConfiguredExternalEditor() {
  const settings = loadSettings();
  return EDITOR_APP_MAP[settings.externalEditor] || EDITOR_APP_MAP['Visual Studio Code'];
}

export function loadSettings() {
  try {
    const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    return { ...DEFAULT_SETTINGS, ...JSON.parse(raw) };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function applyVisualSettings(settings, { persist = false } = {}) {
  if (settings.theme) {
    let storedTheme = null;
    try {
      storedTheme = localStorage.getItem('git-studio-theme');
    } catch {}
    const activeTheme = storedTheme || appState.theme;
    if (persist || !activeTheme || settings.theme === activeTheme) {
      applyTheme(settings.theme, { persist });
    }
  }
  if (settings.fontTheme) {
    let storedFont = null;
    try {
      storedFont = localStorage.getItem('git-studio-font-theme');
    } catch {}
    const activeFont = storedFont || appState.fontTheme;
    if (persist || !activeFont || settings.fontTheme === activeFont) {
      applyFontTheme(settings.fontTheme);
    }
  }
  document.documentElement.classList.toggle('a11y-underline-links', !!settings.underlineLinks);
  document.documentElement.style.setProperty('--diff-tab-size', String(settings.diffTabSize || 4));
}

export function saveSettings(settings) {
  localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
  applyVisualSettings(settings, { persist: true });
  window.dispatchEvent(new CustomEvent('git-studio-settings-changed', { detail: settings }));
}
