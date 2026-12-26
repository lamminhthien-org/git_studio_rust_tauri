/**
 * @module utils
 * Shared frontend utilities: Tauri IPC `invoke` wrapper, debouncing, native dialogs,
 * HTML escaping, toast notifications, structured Rust error parsing, and zoom clamping.
 *
 * @example
 * import { invoke, showToast, runWithToast } from './utils.js';
 * await runWithToast(() => invoke('git_fetch', { repoRoot }), 'Fetched!');
 */
const { invoke } = window.__TAURI__.core;

/**
 * Creates a debounced wrapper that delays invoking `fn` until `ms` milliseconds
 * have elapsed since the last call.
 *
 * @param {Function} fn - Callback to debounce.
 * @param {number} ms - Delay in milliseconds.
 * @returns {Function} Debounced function preserving `this` and arguments.
 */
function debounce(fn, ms) {
  let timer = null;
  return function (...args) {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      fn.apply(this, args);
    }, ms);
  };
}

function openFolderDialog(title) {
  return window.__TAURI__.dialog.open({
    directory: true,
    multiple: false,
    title,
  });
}

async function confirmDialog(message, options = {}) {
  const tauriConfirm = window.__TAURI__?.dialog?.confirm;
  if (typeof tauriConfirm === 'function') {
    const dialogOpts = {
      title: options.title || 'Git Studio',
      kind: options.kind || 'warning',
    };
    if (options.okLabel) dialogOpts.okLabel = options.okLabel;
    if (options.cancelLabel) dialogOpts.cancelLabel = options.cancelLabel;
    return Boolean(await tauriConfirm(message, dialogOpts));
  }
  return Boolean(window.confirm(message));
}

function openUrlInBrowser(url) {
  if (window.__TAURI__.opener && window.__TAURI__.opener.openUrl) {
    return window.__TAURI__.opener.openUrl(url);
  }
  window.open(url, '_blank');
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

let toastTimer = null;
function showToast(msg) {
  const toastEl = document.getElementById('toast');
  if (!toastEl) return;
  toastEl.textContent = msg;
  toastEl.classList.add('show');
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toastTimer = null;
    toastEl.classList.remove('show');
  }, 3600);
}

function parseRustError(err) {
  const raw = typeof err === 'string' ? err : (err && err.message) || String(err);
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed.message === 'string') {
      return parsed;
    }
  } catch {}
  return { message: raw, hasConflicts: false, operation: null };
}

const ZOOM_MIN = 0.5;
const ZOOM_MAX = 2.5;
const ZOOM_STEP = 0.1;

function clampZoom(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return 1.0;
  return Math.round(Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, num)) * 100) / 100;
}

async function runWithToast(fn, errorPrefix) {
  try {
    return await fn();
  } catch (err) {
    showToast(`${errorPrefix}: ${parseRustError(err).message}`);
  }
}

export { ZOOM_STEP, clampZoom, confirmDialog, debounce, escapeHtml, invoke, openFolderDialog, openUrlInBrowser, parseRustError, runWithToast, showToast };
