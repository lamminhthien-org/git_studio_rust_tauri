import { clampZoom } from './utils.js';

// ---- Application State ----
const appState = {
  repositories: [],
  accounts: [],
  activeRepoId: null,
  defaultAccountId: null,
  oauthClientId: '',
  repoFilter: '',
  theme: localStorage.getItem('git-studio-theme') || 'dark',
  zoom: clampZoom(parseFloat(localStorage.getItem('git-studio-zoom')) || 1.0),
};

const GITHUB_THEMES = [
  {
    id: 'system',
    name: 'System (Auto)',
    subtitle: 'Syncs with macOS Light / Dark',
    icon: '<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="M12 18a6 6 0 0 0 0-12v12z"/></svg>',
    split: true,
    lightPreview: { rail: '#eff2f5', canvas: '#ffffff', accent: '#0969da', add: '#dafbe1', del: '#ffebe9' },
    darkPreview: { rail: '#010409', canvas: '#0d1117', accent: '#1f6feb', add: '#238636', del: '#f85149' },
  },
  {
    id: 'dark',
    name: 'GitHub Dark',
    subtitle: 'Default dark theme',
    icon: '<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/></svg>',
    preview: { rail: '#010409', canvas: '#0d1117', bar: '#30363d', accent: '#1f6feb', add: '#2ea043', del: '#f85149' },
  },
  {
    id: 'light',
    name: 'GitHub Light',
    subtitle: 'Default light theme',
    icon: '<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2"/><path d="M12 20v2"/><path d="m4.93 4.93 1.41 1.41"/><path d="m17.66 17.66 1.41 1.41"/><path d="M2 12h2"/><path d="M20 12h2"/><path d="m6.34 17.66-1.41 1.41"/><path d="m19.07 4.93-1.41 1.41"/></svg>',
    preview: { rail: '#eff2f5', canvas: '#ffffff', bar: '#d0d7de', accent: '#0969da', add: '#1f883d', del: '#cf222e' },
  },
  {
    id: 'dark-dimmed',
    name: 'GitHub Dark Dimmed',
    subtitle: 'Softer slate dark theme',
    icon: '<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M12 10V2"/><path d="m4.93 10.93 1.41 1.41"/><path d="M2 18h2"/><path d="M20 18h2"/><path d="m19.07 10.93-1.41 1.41"/><path d="M22 22H2"/><path d="m8 6 4-4 4 4"/><path d="M16 18a4 4 0 0 0-8 0"/></svg>',
    preview: { rail: '#1c2128', canvas: '#22272e', bar: '#444c56', accent: '#316dca', add: '#46954a', del: '#e5534b' },
  },
  {
    id: 'dark-high-contrast',
    name: 'Dark High Contrast',
    subtitle: 'Crisp high-contrast dark',
    icon: '<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="m4.93 4.93 14.14 14.14"/></svg>',
    preview: { rail: '#010409', canvas: '#0a0c10', bar: '#7a828e', accent: '#409eff', add: '#26cd4d', del: '#ff6b69' },
  },
  {
    id: 'light-high-contrast',
    name: 'Light High Contrast',
    subtitle: 'Crisp high-contrast light',
    icon: '<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="4"/><path d="M12 3v1"/><path d="M12 20v1"/><path d="M3 12h1"/><path d="M20 12h1"/><path d="m18.364 5.636-.707.707"/><path d="m6.343 17.657-.707.707"/><path d="m5.636 5.636.707.707"/><path d="m17.657 17.657.707.707"/></svg>',
    preview: { rail: '#e7ecf0', canvas: '#ffffff', bar: '#20252c', accent: '#0349b4', add: '#055d20', del: '#a0111f' },
  },
  {
    id: 'dark-colorblind',
    name: 'Dark Colorblind',
    subtitle: 'Protanopia & Deuteranopia',
    icon: '<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0"/><circle cx="12" cy="12" r="3"/></svg>',
    preview: { rail: '#010409', canvas: '#0d1117', bar: '#30363d', accent: '#1f6feb', add: '#58a6ff', del: '#ec775c' },
  },
  {
    id: 'light-colorblind',
    name: 'Light Colorblind',
    subtitle: 'Protanopia & Deuteranopia',
    icon: '<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0"/><circle cx="12" cy="12" r="3"/></svg>',
    preview: { rail: '#eff2f5', canvas: '#ffffff', bar: '#d0d7de', accent: '#0969da', add: '#0969da', del: '#bc4c00' },
  },
  {
    id: 'dracula',
    name: 'Dracula',
    subtitle: 'Vibrant purple & pink dark',
    icon: '<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/><path d="M19 3v4"/><path d="M21 5h-4"/></svg>',
    preview: { rail: '#21222c', canvas: '#282a36', bar: '#44475a', accent: '#bd93f9', add: '#50fa7b', del: '#ff5555' },
  },
  {
    id: 'tokyo-night',
    name: 'Tokyo Night',
    subtitle: 'Clean neon indigo dark',
    icon: '<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M6 22V4a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v18Z"/><path d="M6 12H4a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2h2"/><path d="M18 9h2a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-2"/><path d="M10 6h4"/><path d="M10 10h4"/><path d="M10 14h4"/><path d="M10 18h4"/></svg>',
    preview: { rail: '#16161e', canvas: '#1a1b26', bar: '#292e42', accent: '#7aa2f7', add: '#9ece6a', del: '#f7768e' },
  },
  {
    id: 'catppuccin-mocha',
    name: 'Catppuccin Mocha',
    subtitle: 'Soothing pastel dark',
    icon: '<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M10 2v2"/><path d="M14 2v2"/><path d="M16 8a1 1 0 0 1 1 1v8a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4V9a1 1 0 0 1 1-1h14a4 4 0 1 1 0 8h-1"/><path d="M6 2v2"/></svg>',
    preview: { rail: '#181825', canvas: '#1e1e2e', bar: '#313244', accent: '#89b4fa', add: '#a6e3a1', del: '#f38ba8' },
  },
];

const gitState = {
  repoRoot: '',
  activeTab: 'changes',
  status: null,
  credentials: null,
  branches: null,
  commits: [],
  selectedFile: null,
  excludedPaths: new Set(),
  changesFilter: {
    text: '',
    included: false,
    excluded: false,
    added: false,
    modified: false,
    deleted: false,
  },
  selectedCommitSha: null,
  selectedCommitShas: [],
  commitSelectionAnchor: -1,
  selectedStashRef: null,
  cpModal: {
    open: false,
    commits: [],
    sourceBranch: '',
    targetBranch: '',
    filter: '',
  },
  conflictModal: {
    open: false,
    operation: 'cherry-pick',
    trackedFiles: [],
    activeConflicts: {},
    editingFile: null,
    editingContent: '',
  },
  cloneModal: {
    open: false,
    mode: 'github',
    remoteRepos: [],
    selectedRepo: null,
  },
  historyActionModal: {
    open: false,
    type: null,
    commits: [],
    onConfirm: null,
  },
  oauthPollTimer: null,
  oauthDeviceData: null,
};

function getActiveRepo() {
  return appState.repositories.find((r) => r.id === appState.activeRepoId) || null;
}

function getAccountById(id) {
  if (!id) return null;
  return appState.accounts.find((a) => a.id === id) || null;
}

export { GITHUB_THEMES, appState, getAccountById, getActiveRepo, gitState };
