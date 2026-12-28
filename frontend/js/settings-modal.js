import { invoke, showToast } from './utils.js';
import { setFeatureEnabled } from './feature-flags.js';
import { appState } from './state.js';
import { withLoading } from './repository.js';
import {
  EDITOR_APP_MAP,
  applyVisualSettings,
  getConfiguredExternalEditor,
  loadSettings,
  saveSettings,
} from './settings-modal/storage.js';
import { buildSettingsModalHtml } from './settings-modal/template.js';
import {
  collectFormValues,
  populateFormValues,
  renderAccounts,
  updateFontPreview,
} from './settings-modal/form.js';

export { EDITOR_APP_MAP, getConfiguredExternalEditor, loadSettings, saveSettings };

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
  backdrop.innerHTML = buildSettingsModalHtml();

  document.body.appendChild(backdrop);
  modalEl = backdrop;
  wireModalEvents(backdrop);
  return backdrop;
}

function wireModalEvents(root) {
  root.querySelector('#settingsCloseBtn').addEventListener('click', closeSettingsModal);
  root.querySelector('#settingsCancelBtn').addEventListener('click', closeSettingsModal);
  root.addEventListener('click', (e) => {
    if (e.target === root) closeSettingsModal();
  });

  root.querySelectorAll('[data-settings-tab]').forEach((btn) => {
    btn.addEventListener('click', () => switchSettingsTab(btn.dataset.settingsTab));
  });

  root.querySelectorAll('[data-git-subtab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = btn.dataset.gitSubtab;
      root.querySelectorAll('[data-git-subtab]').forEach((b) => b.classList.toggle('active', b === btn));
      root.querySelectorAll('[data-git-subpanel]').forEach((p) => {
        p.classList.toggle('active', p.dataset.gitSubpanel === target);
      });
    });
  });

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

  const editorSelect = root.querySelector('#setExternalEditor');
  editorSelect.addEventListener('change', () => {
    root.querySelector('#setCustomEditorFields').style.display =
      editorSelect.value === 'Configure Custom Editor...' ? 'flex' : 'none';
  });

  root.querySelector('#setEditGitAuthorBtn').addEventListener('click', () => {
    const editor = root.querySelector('#setGitAuthorEditor');
    editor.style.display = editor.style.display === 'none' ? 'flex' : 'none';
  });

  root.querySelectorAll('[data-theme-choice]').forEach((card) => {
    card.addEventListener('click', () => {
      draftSettings.theme = card.dataset.themeChoice;
      root.querySelectorAll('[data-theme-choice]').forEach((c) => c.classList.toggle('active', c === card));
    });
  });

  const fontSelect = root.querySelector('#setFontTheme');
  if (fontSelect) {
    fontSelect.addEventListener('change', () => {
      draftSettings.fontTheme = fontSelect.value;
      updateFontPreview(root, fontSelect.value);
    });
  }

  const saveBtn = root.querySelector('#settingsSaveBtn');
  saveBtn.addEventListener('click', () =>
    withLoading(saveBtn, async () => {
      collectFormValues(root, draftSettings);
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
  populateFormValues(root, draftSettings);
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
