import { getFeatureFlags } from '../feature-flags.js';
import { appState } from '../state.js';
import { getFontThemeMeta } from '../theme.js';

export function renderAccounts(root) {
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

export function updateFontPreview(root, fontThemeId) {
  const preview = root.querySelector('#setFontThemePreview');
  if (!preview) return;
  const meta = getFontThemeMeta(fontThemeId);
  if (meta && meta.monoStack) {
    preview.style.fontFamily = meta.monoStack;
  }
}

export function populateFormValues(root, s) {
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

export function collectFormValues(root, draftSettings) {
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
