import { vi, beforeEach } from 'vitest';

// Modules read window.__TAURI__ at import time, so stub it before any import.
beforeEach(() => {
  window.__TAURI__ = {
    core: { invoke: vi.fn() },
    event: { listen: vi.fn(async () => () => {}) },
    dialog: { open: vi.fn() },
    opener: { openUrl: vi.fn() },
  };
});
window.__TAURI__ = {
  core: { invoke: () => Promise.resolve() },
  event: { listen: async () => () => {} },
  dialog: { open: async () => null },
  opener: { openUrl: async () => {} },
};
