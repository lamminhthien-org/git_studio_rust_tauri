import { invoke, showToast } from './utils.js';
import { FEATURE_FLAGS, getFeatureFlags, setFeatureEnabled } from './feature-flags.js';
import { DEV_FONT_THEMES, GITHUB_THEMES, appState } from './state.js';
import { applyFontTheme, applyTheme, getFontThemeMeta } from './theme.js';
import { withLoading } from './repository.js';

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

export function getConfiguredExternalEditor() {
  const settings = loadSettings();
  return EDITOR_APP_MAP[settings.externalEditor] || EDITOR_APP_MAP['Visual Studio Code'];
}

const DEFAULT_SETTINGS = {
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

export function loadSettings() {
  try {
    const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    return { ...DEFAULT_SETTINGS, ...JSON.parse(raw) };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(settings) {
  localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
  applyVisualSettings(settings, { persist: true });
  window.dispatchEvent(new CustomEvent('git-studio-settings-changed', { detail: settings }));
}

function applyVisualSettings(settings, { persist = false } = {}) {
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

const TABS = [
  { id: 'accounts', label: 'Accounts', icon: '<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>' },
  { id: 'integrations', label: 'Integrations', icon: '<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22v-5"/><path d="M9 8V2"/><path d="M15 8V2"/><path d="M18 8v5a4 4 0 0 1-4 4h-4a4 4 0 0 1-4-4V8Z"/></svg>' },
  { id: 'git', label: 'Git', icon: '<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><line x1="6" x2="6" y1="3" y2="15"/><circle cx="18" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M18 9a9 9 0 0 1-9 9"/></svg>' },
  { id: 'appearance', label: 'Appearance', icon: '<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><circle cx="13.5" cy="6.5" r=".5" fill="currentColor"/><circle cx="17.5" cy="10.5" r=".5" fill="currentColor"/><circle cx="8.5" cy="7.5" r=".5" fill="currentColor"/><circle cx="6.5" cy="12.5" r=".5" fill="currentColor"/><path d="M12 2C6.5 2 2 6.5 2 12s4.5 10 10 10c.926 0 1.648-.746 1.648-1.688 0-.437-.18-.835-.437-1.125-.29-.289-.438-.652-.438-1.125a1.64 1.64 0 0 1 1.668-1.668h1.996c3.051 0 5.555-2.503 5.555-5.554C21.965 6.012 17.461 2 12 2z"/></svg>' },
  { id: 'notifications', label: 'Notifications', icon: '<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/></svg>' },
  { id: 'prompts', label: 'Prompts', icon: '<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>' },
  { id: 'advanced', label: 'Advanced', icon: '<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"/><circle cx="12" cy="12" r="3"/></svg>' },
  { id: 'accessibility', label: 'Accessibility', icon: '<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><circle cx="16" cy="4" r="1"/><path d="m18 19 1-7-6 1"/><path d="m5 8 3-3 5.5 3-2.36 3.5"/><path d="M4.24 14.5a5 5 0 0 0 6.88 6"/><path d="M13.76 17.5a5 5 0 0 0-6.88-6"/></svg>' },
  { id: 'feature-flags', label: 'Feature Flags', icon: '<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z"/><line x1="4" x2="4" y1="22" y2="15"/></svg>' },
];

let modalEl = null;
let draftSettings = loadSettings();
let settingsOpenSeq = 0;

function ensureModalMounted() {
  if (modalEl) return modalEl;

  const backdrop = document.createElement('div');
  backdrop.id = 'settingsModal';
  backdrop.className = 'settings-modal-backdrop';
  backdrop.setAttribute('role', 'dialog');
  backdrop.setAttribute('aria-modal', 'true');
  backdrop.setAttribute('aria-labelledby', 'settingsModalTitle');

  backdrop.innerHTML = `
    <div class="settings-dialog">
      <div class="settings-header">
        <div id="settingsModalTitle" class="settings-title">Settings</div>
        <button id="settingsCloseBtn" class="settings-close-btn" title="Close" aria-label="Close Settings"><svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg></button>
      </div>
      <div class="settings-body">
        <nav class="settings-sidebar" role="tablist" aria-label="Settings Categories">
          ${TABS.map(
            (t, idx) => `
            <button type="button" class="settings-tab ${idx === 0 ? 'active' : ''}" data-settings-tab="${t.id}" role="tab" aria-selected="${idx === 0}">
              <span class="settings-tab-icon">${t.icon}</span>
              <span>${t.label}</span>
            </button>`
          ).join('')}
        </nav>
        <div class="settings-content">
          <!-- 1. Accounts -->
          <section class="settings-panel active" data-settings-panel="accounts">
            <div class="settings-accounts-header">
              <div>
                <h3 class="settings-section-title">Accounts</h3>
                <p class="settings-subtitle">Sign in to your GitHub.com or GitHub Enterprise account to access repositories.</p>
              </div>
              <div class="settings-dropdown-wrap">
                <button type="button" id="settingsAddAccountBtn" class="settings-btn settings-btn-primary">+ Add Account ▾</button>
                <div id="settingsAddAccountMenu" class="settings-dropdown-menu">
                  <button type="button" class="settings-dropdown-item" data-account-type="github">GitHub.com</button>
                  <button type="button" class="settings-dropdown-item" data-account-type="enterprise">GitHub Enterprise</button>
                </div>
              </div>
            </div>
            <div id="settingsAccountsList" class="settings-group"></div>
          </section>

          <!-- 2. Integrations -->
          <section class="settings-panel" data-settings-panel="integrations">
            <div class="settings-group">
              <h3 class="settings-section-title">External Editor</h3>
              <div class="settings-field">
                <label class="settings-label" for="setExternalEditor">Editor</label>
                <select id="setExternalEditor" class="settings-select">
                  <option value="Visual Studio Code">Visual Studio Code</option>
                  <option value="VSRustium">VSRustium</option>
                  <option value="RSCode">RSCode</option>
                  <option value="Cursor">Cursor</option>
                  <option value="Antigravity">Antigravity</option>
                  <option value="Zed">Zed</option>
                  <option value="Windsurf">Windsurf</option>
                  <option value="Sublime Text">Sublime Text</option>
                  <option value="Xcode">Xcode</option>
                  <option value="Orca">Orca</option>
                  <option value="Configure Custom Editor...">Configure Custom Editor...</option>
                </select>
              </div>
              <div id="setCustomEditorFields" class="settings-group" style="display:none;padding-bottom:0;border-bottom:none;">
                <div class="settings-field">
                  <label class="settings-label" for="setCustomEditorPath">Path</label>
                  <div class="settings-input-row">
                    <input id="setCustomEditorPath" class="settings-input" placeholder="/Applications/MyEditor.app" />
                    <button type="button" id="setChooseEditorBtn" class="settings-btn">Choose...</button>
                  </div>
                </div>
                <div class="settings-field">
                  <label class="settings-label" for="setCustomEditorArgs">Arguments</label>
                  <input id="setCustomEditorArgs" class="settings-input" placeholder="%TARGET_PATH%" />
                </div>
              </div>
            </div>

            <div class="settings-group">
              <h3 class="settings-section-title">Shell</h3>
              <div class="settings-field">
                <label class="settings-label" for="setShell">Default Shell</label>
                <select id="setShell" class="settings-select">
                  <option value="Ghostty">Ghostty</option>
                  <option value="Terminal">Terminal</option>
                  <option value="iTerm2">iTerm2</option>
                  <option value="Warp">Warp</option>
                  <option value="Alacritty">Alacritty</option>
                  <option value="Kitty">Kitty</option>
                  <option value="Herdr">Herdr</option>
                </select>
              </div>
            </div>
          </section>

          <!-- 3. Git -->
          <section class="settings-panel" data-settings-panel="git">
            <div class="settings-subtabs" role="tablist">
              <button type="button" class="settings-subtab active" data-git-subtab="author">Author</button>
              <button type="button" class="settings-subtab" data-git-subtab="default-branch">Default branch</button>
              <button type="button" class="settings-subtab" data-git-subtab="hooks">Hooks</button>
            </div>

            <div class="settings-subpanel active" data-git-subpanel="author">
              <label class="settings-radio-row">
                <input type="radio" name="gitIdentityMode" value="global" />
                <span>Use Git configuration</span>
              </label>
              <label class="settings-radio-row">
                <input type="radio" name="gitIdentityMode" value="per-account" />
                <span>Use a separate identity for each account</span>
              </label>
              <div class="settings-account-card">
                <div class="settings-account-avatar">G</div>
                <div class="settings-account-info">
                  <div id="setGitAuthorDisplayName" class="settings-account-name">Git Author</div>
                  <div id="setGitAuthorDisplayEmail" class="settings-account-meta">Not configured</div>
                </div>
                <button type="button" id="setEditGitAuthorBtn" class="settings-btn">Edit</button>
              </div>
              <div id="setGitAuthorEditor" style="display:none;" class="settings-group">
                <div class="settings-field">
                  <label class="settings-label" for="setGitAuthorName">Name</label>
                  <input id="setGitAuthorName" class="settings-input" placeholder="Your Name" />
                </div>
                <div class="settings-field">
                  <label class="settings-label" for="setGitAuthorEmail">Email</label>
                  <input id="setGitAuthorEmail" class="settings-input" placeholder="you@example.com" />
                </div>
              </div>
            </div>

            <div class="settings-subpanel" data-git-subpanel="default-branch">
              <div class="settings-field">
                <label class="settings-label" for="setGitDefaultBranch">Default branch name for new repositories (<code>init.defaultBranch</code>)</label>
                <input id="setGitDefaultBranch" class="settings-input" placeholder="main" />
              </div>
            </div>

            <div class="settings-subpanel" data-git-subpanel="hooks">
              <label class="settings-checkbox-row">
                <input type="checkbox" id="setGitLoadHookEnv" />
                <span>Load Git hook environment variables from shell</span>
              </label>
              <div class="settings-hint">When enabled, Git Studio loads your login shell environment before running Git hooks.</div>
            </div>
          </section>

          <!-- 5. Appearance -->
          <section class="settings-panel" data-settings-panel="appearance">
            <div class="settings-group">
              <h3 class="settings-section-title">Color Theme</h3>
              <p class="settings-subtitle">Choose from GitHub Primer and popular developer color themes.</p>
              <div class="settings-theme-cards">
                ${(Array.isArray(GITHUB_THEMES) ? GITHUB_THEMES : []).map((t) => {
                  const preview = t.split
                    ? `<div class="settings-theme-preview system">
                        <div class="stp-half" style="background:${t.lightPreview.canvas};border-right:1px solid #8b949e55">
                          <span class="stp-bar" style="background:${t.lightPreview.accent}"></span>
                          <span class="stp-line" style="background:${t.lightPreview.add}"></span>
                          <span class="stp-line" style="background:${t.lightPreview.del}"></span>
                        </div>
                        <div class="stp-half" style="background:${t.darkPreview.canvas}">
                          <span class="stp-bar" style="background:${t.darkPreview.accent}"></span>
                          <span class="stp-line" style="background:${t.darkPreview.add}"></span>
                          <span class="stp-line" style="background:${t.darkPreview.del}"></span>
                        </div>
                      </div>`
                    : `<div class="settings-theme-preview" style="background:${t.preview.canvas}">
                        <div class="stp-side" style="background:${t.preview.rail};border-right:1px solid ${t.preview.bar}">
                          <span class="stp-bar" style="background:${t.preview.accent}"></span>
                          <span class="stp-bar" style="background:${t.preview.bar}"></span>
                        </div>
                        <div class="stp-main">
                          <span class="stp-bar" style="width:55%;background:${t.preview.accent}"></span>
                          <span class="stp-line" style="width:85%;background:${t.preview.add}"></span>
                          <span class="stp-line" style="width:70%;background:${t.preview.del}"></span>
                        </div>
                      </div>`;
                  return `
                    <button type="button" class="settings-theme-card" data-theme-choice="${t.id}" title="${t.subtitle}">
                      ${preview}
                      <span class="settings-theme-label">${t.name}</span>
                      <span class="settings-theme-sub">${t.subtitle}</span>
                    </button>`;
                }).join('')}
              </div>
            </div>

            <div class="settings-group">
              <h3 class="settings-section-title">Developer Font Theme</h3>
              <p class="settings-subtitle">Select a monospace font family for diffs, commit SHAs, and code views (falls back gracefully to system monospace).</p>
              <div class="settings-field">
                <label class="settings-label" for="setFontTheme">Code Font Family</label>
                <select id="setFontTheme" class="settings-select">
                  ${(Array.isArray(DEV_FONT_THEMES) ? DEV_FONT_THEMES : []).map(
                    (f) => `<option value="${f.id}">${f.name} — ${f.subtitle}</option>`
                  ).join('')}
                </select>
              </div>
              <div id="setFontThemePreview" class="settings-font-preview" aria-label="Font preview">
                <div class="sfp-line sfp-add">+ const merge = (a, b) =&gt; a !== b ? [...a, ...b] : a;</div>
                <div class="sfp-line sfp-del">- // 0O 1lI -&gt; =&gt; != === &lt;= &gt;=</div>
              </div>
            </div>

            <div class="settings-group">
              <h3 class="settings-section-title">Formatting</h3>
              <div class="settings-field">
                <label class="settings-label" for="setDateFormat">Date Format</label>
                <select id="setDateFormat" class="settings-select">
                  <option value="MM/dd/yyyy">MM/dd/yyyy</option>
                  <option value="dd/MM/yyyy">dd/MM/yyyy</option>
                  <option value="yyyy-MM-dd">yyyy-MM-dd</option>
                </select>
              </div>
              <div class="settings-field">
                <label class="settings-label" for="setTimeFormat">Time Format</label>
                <select id="setTimeFormat" class="settings-select">
                  <option value="12-hour">12-hour (1:30 PM)</option>
                  <option value="24-hour">24-hour (13:30)</option>
                </select>
              </div>
              <div class="settings-field">
                <label class="settings-label" for="setNumberFormat">Number Format</label>
                <select id="setNumberFormat" class="settings-select">
                  <option value="1,000.00">1,000.00</option>
                  <option value="1.000,00">1.000,00</option>
                </select>
              </div>
              <label class="settings-checkbox-row">
                <input type="checkbox" id="setPreferAbsoluteDates" />
                <span>Prefer absolute dates over relative</span>
              </label>
            </div>

            <div class="settings-group">
              <h3 class="settings-section-title">Miscellaneous</h3>
              <div class="settings-field">
                <label class="settings-label" for="setDiffTabSize">Diff Tab Size</label>
                <select id="setDiffTabSize" class="settings-select">
                  <option value="2">2 spaces</option>
                  <option value="4">4 spaces</option>
                  <option value="8">8 spaces</option>
                </select>
              </div>
              <label class="settings-checkbox-row">
                <input type="checkbox" id="setAlwaysShowWorktreeList" />
                <span>Always show worktree list</span>
              </label>
            </div>
          </section>

          <!-- 6. Notifications -->
          <section class="settings-panel" data-settings-panel="notifications">
            <h3 class="settings-section-title">Notifications</h3>
            <label class="settings-checkbox-row">
              <input type="checkbox" id="setEnableNotifications" />
              <span>Enable notifications</span>
            </label>
            <div class="settings-hint">Allows Git Studio to display native macOS notifications when background fetches, pull requests, or checks complete.</div>
          </section>

          <!-- 7. Prompts -->
          <section class="settings-panel" data-settings-panel="prompts">
            <h3 class="settings-section-title">Show a confirmation dialog before...</h3>
            <label class="settings-checkbox-row">
              <input type="checkbox" id="setPromptRemoveRepo" />
              <span>Removing a repository</span>
            </label>
            <label class="settings-checkbox-row">
              <input type="checkbox" id="setPromptDiscardChanges" />
              <span>Discarding changes</span>
            </label>
            <label class="settings-checkbox-row">
              <input type="checkbox" id="setPromptForcePush" />
              <span>Force pushing</span>
            </label>
            <label class="settings-checkbox-row">
              <input type="checkbox" id="setPromptUndoCommit" />
              <span>Undoing a commit</span>
            </label>
            <label class="settings-checkbox-row">
              <input type="checkbox" id="setPromptCreateFork" />
              <span>Creating a fork</span>
            </label>
          </section>

          <!-- 8. Advanced -->
          <section class="settings-panel" data-settings-panel="advanced">
            <div class="settings-group">
              <h3 class="settings-section-title">Background updates</h3>
              <label class="settings-checkbox-row">
                <input type="checkbox" id="setShowStatusIcons" />
                <span>Show status icons in the repository list</span>
              </label>
            </div>
            <div class="settings-group">
              <h3 class="settings-section-title">Usage</h3>
              <label class="settings-checkbox-row">
                <input type="checkbox" id="setSubmitUsageStats" />
                <span>Help GitHub Desktop improve by submitting usage stats</span>
              </label>
            </div>
            <div class="settings-group">
              <h3 class="settings-section-title">Network and credentials</h3>
              <label class="settings-checkbox-row">
                <input type="checkbox" id="setUseGcm" />
                <span>Use Git Credential Manager</span>
              </label>
            </div>
          </section>

          <!-- 9. Accessibility -->
          <section class="settings-panel" data-settings-panel="accessibility">
            <h3 class="settings-section-title">Accessibility</h3>
            <label class="settings-checkbox-row">
              <input type="checkbox" id="setUnderlineLinks" />
              <span>Underline links</span>
            </label>
            <label class="settings-checkbox-row">
              <input type="checkbox" id="setShowCheckMarksInDiff" />
              <span>Show check marks in the diff</span>
            </label>
          </section>

          <!-- 10. Feature Flags -->
          <section class="settings-panel" data-settings-panel="feature-flags">
            <h3 class="settings-section-title">Feature Flags</h3>
            <p class="settings-subtitle">Enable or disable experimental and workspace features.</p>
            <div id="settingsFeatureFlagsList" class="settings-group">
              ${FEATURE_FLAGS.map(
                (flag) => `
                <label class="settings-checkbox-row" style="align-items:flex-start;gap:10px;padding:8px 0;">
                  <input type="checkbox" data-feature-flag="${flag.id}" style="margin-top:3px;" />
                  <div>
                    <div style="font-weight:500;">${flag.name}</div>
                    <div style="font-size:12px;color:var(--muted);">${flag.description}</div>
                  </div>
                </label>`
              ).join('')}
            </div>
          </section>
        </div>
      </div>
      <div class="settings-footer">
        <button type="button" id="settingsCancelBtn" class="settings-btn">Cancel</button>
        <button type="button" id="settingsSaveBtn" class="settings-btn settings-btn-primary">Save</button>
      </div>
    </div>
  `;

  document.body.appendChild(backdrop);
  modalEl = backdrop;
  wireModalEvents(backdrop);
  return backdrop;
}

function wireModalEvents(root) {
  // Close / Cancel / Backdrop
  root.querySelector('#settingsCloseBtn').addEventListener('click', closeSettingsModal);
  root.querySelector('#settingsCancelBtn').addEventListener('click', closeSettingsModal);
  root.addEventListener('click', (e) => {
    if (e.target === root) closeSettingsModal();
  });

  // Main sidebar tabs
  root.querySelectorAll('[data-settings-tab]').forEach((btn) => {
    btn.addEventListener('click', () => switchSettingsTab(btn.dataset.settingsTab));
  });

  // Git sub-tabs
  root.querySelectorAll('[data-git-subtab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = btn.dataset.gitSubtab;
      root.querySelectorAll('[data-git-subtab]').forEach((b) => b.classList.toggle('active', b === btn));
      root.querySelectorAll('[data-git-subpanel]').forEach((p) => {
        p.classList.toggle('active', p.dataset.gitSubpanel === target);
      });
    });
  });

  // Add Account dropdown
  const addBtn = root.querySelector('#settingsAddAccountBtn');
  const addMenu = root.querySelector('#settingsAddAccountMenu');
  addBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    addMenu.classList.toggle('open');
  });
  addMenu.querySelectorAll('[data-account-type]').forEach((item) => {
    item.addEventListener('click', () => {
      addMenu.classList.remove('open');
      closeSettingsModal();
      const accountsBtn = document.getElementById('openAccountsBtn');
      if (accountsBtn) accountsBtn.click();
    });
  });
  document.addEventListener('click', (e) => {
    if (addMenu.classList.contains('open') && !addMenu.contains(e.target) && e.target !== addBtn) {
      addMenu.classList.remove('open');
    }
  });

  // External Editor custom toggle
  const editorSelect = root.querySelector('#setExternalEditor');
  editorSelect.addEventListener('change', () => {
    root.querySelector('#setCustomEditorFields').style.display =
      editorSelect.value === 'Configure Custom Editor...' ? 'flex' : 'none';
  });

  // Edit Git Author toggle
  root.querySelector('#setEditGitAuthorBtn').addEventListener('click', () => {
    const editor = root.querySelector('#setGitAuthorEditor');
    editor.style.display = editor.style.display === 'none' ? 'flex' : 'none';
  });

  // Theme cards
  root.querySelectorAll('[data-theme-choice]').forEach((card) => {
    card.addEventListener('click', () => {
      draftSettings.theme = card.dataset.themeChoice;
      root.querySelectorAll('[data-theme-choice]').forEach((c) => c.classList.toggle('active', c === card));
    });
  });

  // Font theme live preview
  const fontSelect = root.querySelector('#setFontTheme');
  if (fontSelect) {
    fontSelect.addEventListener('change', () => {
      draftSettings.fontTheme = fontSelect.value;
      updateFontPreview(root, fontSelect.value);
    });
  }

  // Save
  const saveBtn = root.querySelector('#settingsSaveBtn');
  saveBtn.addEventListener('click', () =>
    withLoading(saveBtn, async () => {
      collectFormValues(root);
      saveSettings(draftSettings);
      root.querySelectorAll('input[data-feature-flag]').forEach((cb) => {
        setFeatureEnabled(cb.dataset.featureFlag, cb.checked);
      });
      try {
        await invoke('set_global_git_config', {
          userName: draftSettings.gitAuthorName,
          userEmail: draftSettings.gitAuthorEmail,
          initDefaultBranch: draftSettings.gitDefaultBranch,
        });
      } catch {
        // Optional Tauri command; localStorage remains persisted
      }
      showToast('Settings saved');
      closeSettingsModal();
    })
  );
}

function switchSettingsTab(tabId) {
  modalEl.querySelectorAll('[data-settings-tab]').forEach((btn) => {
    const active = btn.dataset.settingsTab === tabId;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-selected', String(active));
  });
  modalEl.querySelectorAll('[data-settings-panel]').forEach((panel) => {
    panel.classList.toggle('active', panel.dataset.settingsPanel === tabId);
  });
}

function renderAccounts(root) {
  const accounts = Array.isArray(appState?.accounts) ? appState.accounts : [];
  const accountsList = root.querySelector('#settingsAccountsList');

  if (accounts.length === 0) {
    accountsList.innerHTML = `<div class="settings-subtitle">No accounts signed in yet. Click <strong>+ Add Account</strong> to sign in.</div>`;
    return;
  }

  accountsList.innerHTML = accounts
    .map(
      (acc) => `
      <div class="settings-account-card">
        <div class="settings-account-avatar">${(acc.name || acc.login || 'U')[0].toUpperCase()}</div>
        <div class="settings-account-info">
          <div class="settings-account-name">${acc.name || acc.login || 'GitHub User'}</div>
          <div class="settings-account-meta">@${acc.login || 'user'} · ${acc.host || 'GitHub.com'}</div>
        </div>
        <button type="button" class="settings-btn" title="Account options">•••</button>
      </div>`
    )
    .join('');
}

function updateFontPreview(root, fontThemeId) {
  const preview = root.querySelector('#setFontThemePreview');
  if (!preview) return;
  const meta = getFontThemeMeta(fontThemeId);
  if (meta && meta.monoStack) {
    preview.style.fontFamily = meta.monoStack;
  }
}

function populateFormValues(root) {
  const s = draftSettings;
  const flags = getFeatureFlags();
  root.querySelectorAll('input[data-feature-flag]').forEach((cb) => {
    cb.checked = Boolean(flags[cb.dataset.featureFlag]);
  });
  root.querySelector('#setExternalEditor').value = s.externalEditor;
  root.querySelector('#setCustomEditorFields').style.display =
    s.externalEditor === 'Configure Custom Editor...' ? 'flex' : 'none';
  root.querySelector('#setCustomEditorPath').value = s.customEditorPath;
  root.querySelector('#setCustomEditorArgs').value = s.customEditorArgs;
  root.querySelector('#setShell').value = s.shell;

  root.querySelectorAll('input[name="gitIdentityMode"]').forEach((r) => {
    r.checked = r.value === s.gitIdentityMode;
  });
  root.querySelector('#setGitAuthorName').value = s.gitAuthorName;
  root.querySelector('#setGitAuthorEmail').value = s.gitAuthorEmail;
  root.querySelector('#setGitAuthorDisplayName').textContent = s.gitAuthorName || 'Git Author';
  root.querySelector('#setGitAuthorDisplayEmail').textContent = s.gitAuthorEmail || 'Not configured';
  root.querySelector('#setGitDefaultBranch').value = s.gitDefaultBranch;
  root.querySelector('#setGitLoadHookEnv').checked = s.gitLoadHookEnv;

  root.querySelectorAll('[data-theme-choice]').forEach((c) => {
    c.classList.toggle('active', c.dataset.themeChoice === s.theme);
  });
  const fontSelect = root.querySelector('#setFontTheme');
  if (fontSelect) {
    fontSelect.value = s.fontTheme || 'system';
    updateFontPreview(root, fontSelect.value);
  }
  root.querySelector('#setDateFormat').value = s.dateFormat;
  root.querySelector('#setTimeFormat').value = s.timeFormat;
  root.querySelector('#setNumberFormat').value = s.numberFormat;
  root.querySelector('#setPreferAbsoluteDates').checked = s.preferAbsoluteDates;
  root.querySelector('#setDiffTabSize').value = String(s.diffTabSize);
  root.querySelector('#setAlwaysShowWorktreeList').checked = s.alwaysShowWorktreeList;

  root.querySelector('#setEnableNotifications').checked = s.enableNotifications;
  root.querySelector('#setPromptRemoveRepo').checked = s.promptRemoveRepo;
  root.querySelector('#setPromptDiscardChanges').checked = s.promptDiscardChanges;
  root.querySelector('#setPromptForcePush').checked = s.promptForcePush;
  root.querySelector('#setPromptUndoCommit').checked = s.promptUndoCommit;
  root.querySelector('#setPromptCreateFork').checked = s.promptCreateFork;

  root.querySelector('#setShowStatusIcons').checked = s.showStatusIconsInRepoList;
  root.querySelector('#setSubmitUsageStats').checked = s.submitUsageStats;
  root.querySelector('#setUseGcm').checked = s.useGitCredentialManager;

  root.querySelector('#setUnderlineLinks').checked = s.underlineLinks;
  root.querySelector('#setShowCheckMarksInDiff').checked = s.showCheckMarksInDiff;
}

function collectFormValues(root) {
  draftSettings.externalEditor = root.querySelector('#setExternalEditor').value;
  draftSettings.customEditorPath = root.querySelector('#setCustomEditorPath').value.trim();
  draftSettings.customEditorArgs = root.querySelector('#setCustomEditorArgs').value.trim() || '%TARGET_PATH%';
  draftSettings.shell = root.querySelector('#setShell').value;

  const checkedMode = root.querySelector('input[name="gitIdentityMode"]:checked');
  draftSettings.gitIdentityMode = checkedMode ? checkedMode.value : 'global';
  draftSettings.gitAuthorName = root.querySelector('#setGitAuthorName').value.trim();
  draftSettings.gitAuthorEmail = root.querySelector('#setGitAuthorEmail').value.trim();
  draftSettings.gitDefaultBranch = root.querySelector('#setGitDefaultBranch').value.trim() || 'main';
  draftSettings.gitLoadHookEnv = root.querySelector('#setGitLoadHookEnv').checked;

  const fontSelect = root.querySelector('#setFontTheme');
  if (fontSelect) {
    draftSettings.fontTheme = fontSelect.value || 'system';
  }
  draftSettings.dateFormat = root.querySelector('#setDateFormat').value;
  draftSettings.timeFormat = root.querySelector('#setTimeFormat').value;
  draftSettings.numberFormat = root.querySelector('#setNumberFormat').value;
  draftSettings.preferAbsoluteDates = root.querySelector('#setPreferAbsoluteDates').checked;
  draftSettings.diffTabSize = Number(root.querySelector('#setDiffTabSize').value) || 4;
  draftSettings.alwaysShowWorktreeList = root.querySelector('#setAlwaysShowWorktreeList').checked;

  draftSettings.enableNotifications = root.querySelector('#setEnableNotifications').checked;
  draftSettings.promptRemoveRepo = root.querySelector('#setPromptRemoveRepo').checked;
  draftSettings.promptDiscardChanges = root.querySelector('#setPromptDiscardChanges').checked;
  draftSettings.promptForcePush = root.querySelector('#setPromptForcePush').checked;
  draftSettings.promptUndoCommit = root.querySelector('#setPromptUndoCommit').checked;
  draftSettings.promptCreateFork = root.querySelector('#setPromptCreateFork').checked;

  draftSettings.showStatusIconsInRepoList = root.querySelector('#setShowStatusIcons').checked;
  draftSettings.submitUsageStats = root.querySelector('#setSubmitUsageStats').checked;
  draftSettings.useGitCredentialManager = root.querySelector('#setUseGcm').checked;

  draftSettings.underlineLinks = root.querySelector('#setUnderlineLinks').checked;
  draftSettings.showCheckMarksInDiff = root.querySelector('#setShowCheckMarksInDiff').checked;
}

export async function openSettingsModal(initialTab = 'accounts') {
  const seq = ++settingsOpenSeq;
  const root = ensureModalMounted();
  draftSettings = loadSettings();
  if (appState.theme) {
    draftSettings.theme = appState.theme;
  }
  if (appState.fontTheme) {
    draftSettings.fontTheme = appState.fontTheme;
  }
  try {
    const globalCfg = await invoke('get_global_git_config');
    if (seq !== settingsOpenSeq) return;
    if (globalCfg) {
      if (globalCfg.userName) draftSettings.gitAuthorName = globalCfg.userName;
      if (globalCfg.userEmail) draftSettings.gitAuthorEmail = globalCfg.userEmail;
      if (globalCfg.initDefaultBranch || globalCfg.defaultBranch) {
        draftSettings.gitDefaultBranch = globalCfg.initDefaultBranch || globalCfg.defaultBranch;
      }
    }
  } catch {
    if (seq !== settingsOpenSeq) return;
    // Optional Tauri command
  }
  renderAccounts(root);
  populateFormValues(root);
  switchSettingsTab(initialTab);
  root.classList.add('open');
}

export function closeSettingsModal() {
  settingsOpenSeq += 1;
  if (modalEl) {
    modalEl.classList.remove('open');
  }
}

window.openSettingsModal = openSettingsModal;
window.closeSettingsModal = closeSettingsModal;

// Apply persisted visual settings on load without firing IPC persistence
applyVisualSettings(loadSettings(), { persist: false });
