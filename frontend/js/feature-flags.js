/**
 * @module feature-flags
 * Persistent feature-flag registry backed by `localStorage`.
 * Dispatches a `git-studio:feature-flag-changed` CustomEvent on `window` whenever a flag toggles.
 *
 * @example
 * import { isFeatureEnabled, setFeatureEnabled } from './feature-flags.js';
 * if (isFeatureEnabled('tabs')) openRepoTab(repo);
 */
const FEATURE_FLAGS_STORAGE_KEY = 'git-studio-feature-flags';

/** @type {Array<{id: string, name: string, description: string, defaultValue: boolean}>} */
export const FEATURE_FLAGS = [
  {
    id: 'tabs',
    name: 'Workspace Tabs',
    description: 'Open repositories and pull requests as tabs in the main workspace.',
    defaultValue: true,
  },
];

function loadStoredFlags() {
  try {
    const raw = localStorage.getItem(FEATURE_FLAGS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function getFeatureFlags() {
  const stored = loadStoredFlags();
  const result = {};
  for (const flag of FEATURE_FLAGS) {
    result[flag.id] = typeof stored[flag.id] === 'boolean' ? stored[flag.id] : flag.defaultValue;
  }
  return result;
}

export function isFeatureEnabled(flagId) {
  const flags = getFeatureFlags();
  return Boolean(flags[flagId]);
}

export function setFeatureEnabled(flagId, enabled) {
  const stored = loadStoredFlags();
  stored[flagId] = Boolean(enabled);
  try {
    localStorage.setItem(FEATURE_FLAGS_STORAGE_KEY, JSON.stringify(stored));
  } catch {
    // ignore storage errors
  }
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    window.dispatchEvent(
      new CustomEvent('git-studio:feature-flag-changed', {
        detail: { flagId, enabled: Boolean(enabled) },
      })
    );
  }
}
