import { invoke, parseRustError, showToast } from './utils.js';

let currentUpdateInfo = null;
let isChecking = false;
let isDownloading = false;
let isInstalled = false;
let progressUnlisten = null;

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  let idx = 0;
  let val = bytes;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx += 1;
  }
  return `${val.toFixed(idx === 0 ? 0 : 1)} ${units[idx]}`;
}

function ensureUpdaterModal() {
  let modal = document.getElementById('appUpdaterModal');
  if (modal) return modal;

  modal = document.createElement('div');
  modal.id = 'appUpdaterModal';
  modal.className = 'modal-backdrop';
  modal.setAttribute('role', 'dialog');
  modal.setAttribute('aria-modal', 'true');
  modal.setAttribute('aria-label', 'Software Update');

  modal.innerHTML = `
    <div class="modal-dialog" style="max-width:480px;width:92vw;display:flex;flex-direction:column;background:var(--bg);color:var(--text);border:1px solid var(--border);border-radius:10px;overflow:hidden">
      <div style="display:flex;align-items:center;justify-content:space-between;padding:12px 16px;border-bottom:1px solid var(--border)">
        <strong style="font-size:14px">Software Update</strong>
        <button type="button" id="updaterCloseBtn" class="git-btn git-btn-sm">Close</button>
      </div>
      <div id="updaterModalBody" style="padding:16px;display:flex;flex-direction:column;gap:12px;font-size:13px"></div>
      <div id="updaterModalFooter" style="display:flex;align-items:center;justify-content:flex-end;gap:8px;padding:12px 16px;border-top:1px solid var(--border)"></div>
    </div>
  `;

  modal.addEventListener('click', (e) => {
    if (e.target === modal && !isDownloading) {
      modal.classList.remove('open');
    }
  });

  modal.querySelector('#updaterCloseBtn').onclick = () => {
    if (!isDownloading) {
      modal.classList.remove('open');
    }
  };

  document.body.appendChild(modal);
  return modal;
}

function renderModalState({ status, message, progress = null, error = null }) {
  const modal = ensureUpdaterModal();
  const body = modal.querySelector('#updaterModalBody');
  const footer = modal.querySelector('#updaterModalFooter');
  const closeBtn = modal.querySelector('#updaterCloseBtn');
  if (closeBtn) closeBtn.disabled = isDownloading;

  if (status === 'checking') {
    body.innerHTML = `
      <div style="color:var(--text-muted)">Checking GitHub Releases for updates...</div>
    `;
    footer.innerHTML = `
      <button type="button" class="git-btn git-btn-sm" id="updaterLaterBtn">Close</button>
    `;
    footer.querySelector('#updaterLaterBtn').onclick = () => modal.classList.remove('open');
    return;
  }

  if (status === 'up-to-date') {
    const version = currentUpdateInfo?.currentVersion || '';
    body.innerHTML = `
      <div><strong>You're up to date!</strong></div>
      <div style="color:var(--text-muted)">Git Studio ${escapeHtml(version ? `v${version}` : '')} is the latest version available.</div>
    `;
    footer.innerHTML = `
      <button type="button" class="git-btn git-btn-sm" id="updaterCheckAgainBtn">Check Again</button>
      <button type="button" class="git-btn git-btn-sm git-btn-primary" id="updaterOkBtn">OK</button>
    `;
    footer.querySelector('#updaterCheckAgainBtn').onclick = () => checkForUpdates({ silent: false });
    footer.querySelector('#updaterOkBtn').onclick = () => modal.classList.remove('open');
    return;
  }

  if (status === 'error') {
    body.innerHTML = `
      <div style="color:var(--danger, #f85149)"><strong>Update check failed</strong></div>
      <div style="color:var(--text-muted);word-break:break-word">${escapeHtml(error || message || 'Unknown error')}</div>
    `;
    footer.innerHTML = `
      <button type="button" class="git-btn git-btn-sm" id="updaterRetryBtn">Retry</button>
      <button type="button" class="git-btn git-btn-sm" id="updaterDismissBtn">Close</button>
    `;
    footer.querySelector('#updaterRetryBtn').onclick = () => checkForUpdates({ silent: false });
    footer.querySelector('#updaterDismissBtn').onclick = () => modal.classList.remove('open');
    return;
  }

  if (status === 'available') {
    const info = currentUpdateInfo || {};
    const notesHtml = info.body
      ? `<div style="max-height:180px;overflow-y:auto;padding:10px 12px;border:1px solid var(--border);border-radius:6px;background:var(--bg-subtle, rgba(127,127,127,0.08));white-space:pre-wrap;font-size:12px;line-height:1.45">${escapeHtml(info.body)}</div>`
      : '';

    body.innerHTML = `
      <div><strong>A new version of Git Studio is available!</strong></div>
      <div style="color:var(--text-muted)">
        Current: <code>v${escapeHtml(info.currentVersion)}</code> → New: <code>v${escapeHtml(info.version)}</code>
      </div>
      ${notesHtml}
    `;
    footer.innerHTML = `
      <button type="button" class="git-btn git-btn-sm" id="updaterLaterBtn">Later</button>
      <button type="button" class="git-btn git-btn-sm git-btn-primary" id="updaterDownloadBtn">Download &amp; Update</button>
    `;
    footer.querySelector('#updaterLaterBtn').onclick = () => modal.classList.remove('open');
    footer.querySelector('#updaterDownloadBtn').onclick = () => startDownloadAndInstall();
    return;
  }

  if (status === 'downloading' || status === 'installing') {
    const pct = typeof progress?.percent === 'number' ? progress.percent : null;
    const label = status === 'installing'
      ? 'Installing update...'
      : pct !== null
        ? `Downloading update... ${pct}% (${formatBytes(progress.downloaded)} / ${formatBytes(progress.total)})`
        : `Downloading update... ${formatBytes(progress?.downloaded || 0)}`;
    const barWidth = pct !== null ? `${pct}%` : '40%';

    body.innerHTML = `
      <div><strong>${status === 'installing' ? 'Installing Update' : 'Downloading Update'}</strong></div>
      <div style="color:var(--text-muted);font-size:12px">${escapeHtml(label)}</div>
      <div style="height:8px;width:100%;background:var(--border);border-radius:999px;overflow:hidden">
        <div style="height:100%;width:${barWidth};background:var(--accent, #2f81f7);transition:width 0.15s ease"></div>
      </div>
    `;
    footer.innerHTML = `
      <button type="button" class="git-btn git-btn-sm" disabled>Please wait...</button>
    `;
    return;
  }

  if (status === 'installed') {
    body.innerHTML = `
      <div><strong>Update installed!</strong></div>
      <div style="color:var(--text-muted)">Restart Git Studio to finish applying the update.</div>
    `;
    footer.innerHTML = `
      <button type="button" class="git-btn git-btn-sm" id="updaterLaterBtn">Later</button>
      <button type="button" class="git-btn git-btn-sm git-btn-primary" id="updaterRestartBtn">Restart Now</button>
    `;
    footer.querySelector('#updaterLaterBtn').onclick = () => modal.classList.remove('open');
    footer.querySelector('#updaterRestartBtn').onclick = () => invoke('relaunch_app');
  }
}

async function ensureProgressListener() {
  if (progressUnlisten) return;
  const listen = window.__TAURI__?.event?.listen;
  if (typeof listen !== 'function') return;
  try {
    progressUnlisten = await listen('updater://progress', (event) => {
      const payload = event?.payload || {};
      if (payload.status === 'downloading') {
        renderModalState({ status: 'downloading', progress: payload });
      } else if (payload.status === 'installing') {
        renderModalState({ status: 'installing', progress: payload });
      } else if (payload.status === 'installed') {
        isDownloading = false;
        isInstalled = true;
        renderModalState({ status: 'installed' });
      }
    });
  } catch (_) {
    // ignore listener setup errors outside Tauri
  }
}

export async function startDownloadAndInstall() {
  if (isDownloading) return;
  isDownloading = true;
  await ensureProgressListener();
  renderModalState({ status: 'downloading', progress: { downloaded: 0, total: null, percent: 0 } });

  try {
    await invoke('download_and_install_update');
    isDownloading = false;
    isInstalled = true;
    renderModalState({ status: 'installed' });
  } catch (err) {
    isDownloading = false;
    const msg = parseRustError(err).message;
    renderModalState({ status: 'error', error: msg });
    showToast('Update failed: ' + msg);
  }
}

export async function checkForUpdates({ silent = false } = {}) {
  if (isChecking || isDownloading) return;
  isChecking = true;

  const modal = ensureUpdaterModal();
  if (!silent) {
    modal.classList.add('open');
    renderModalState({ status: 'checking' });
  }

  try {
    const result = await invoke('check_for_update');
    currentUpdateInfo = result;
    if (result?.available) {
      modal.classList.add('open');
      renderModalState({ status: 'available' });
    } else if (!silent) {
      renderModalState({ status: 'up-to-date' });
    }
  } catch (err) {
    if (!silent) {
      renderModalState({ status: 'error', error: parseRustError(err).message });
    }
  } finally {
    isChecking = false;
  }
}

export function openUpdaterModal({ autoCheck = true } = {}) {
  const modal = ensureUpdaterModal();
  modal.classList.add('open');
  if (isInstalled) {
    renderModalState({ status: 'installed' });
    return;
  }
  if (isDownloading) return;
  if (autoCheck) {
    checkForUpdates({ silent: false });
  } else if (currentUpdateInfo?.available) {
    renderModalState({ status: 'available' });
  } else {
    checkForUpdates({ silent: false });
  }
}

export function initAutoUpdater() {
  setTimeout(() => {
    checkForUpdates({ silent: true });
  }, 3000);
}
