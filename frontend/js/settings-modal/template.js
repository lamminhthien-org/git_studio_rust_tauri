import { buildAppearanceAndMiscPanelsHtml } from './template-panels.js';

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

export function buildSettingsModalHtml() {
  return `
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

          ${buildAppearanceAndMiscPanelsHtml()}
        </div>
      </div>
      <div class="settings-footer">
        <button type="button" id="settingsCancelBtn" class="settings-btn">Cancel</button>
        <button type="button" id="settingsSaveBtn" class="settings-btn settings-btn-primary">Save</button>
      </div>
    </div>
  `;
}
