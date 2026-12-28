import { clampZoom } from './utils.js';
import { GITHUB_THEMES } from './state/themes.js';
import { DEV_FONT_THEMES } from './state/fonts.js';

// ---- Application State ----
const appState = {
  repositories: [],
  accounts: [],
  activeRepoId: null,
  defaultAccountId: null,
  repoFilter: '',
  theme: localStorage.getItem('git-studio-theme') || 'dark',
  fontTheme: localStorage.getItem('git-studio-font-theme') || 'system',
  zoom: clampZoom(parseFloat(localStorage.getItem('git-studio-zoom')) || 1.0),
};

const gitState = {
  repoRoot: '',
  activeTab: 'changes',
  status: null,
  credentials: null,
  branches: null,
  commits: [],
  selectedFile: null,
  selectedFilePaths: [],
  fileSelectionAnchor: -1,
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
};

function getActiveRepo() {
  return appState.repositories.find((r) => r.id === appState.activeRepoId) || null;
}

function getAccountById(id) {
  if (!id) return null;
  return appState.accounts.find((a) => a.id === id) || null;
}

export { DEV_FONT_THEMES, GITHUB_THEMES, appState, getAccountById, getActiveRepo, gitState };
