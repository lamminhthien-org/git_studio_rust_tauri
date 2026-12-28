import { invoke, escapeHtml, openUrlInBrowser, parseRustError, showToast } from '../utils.js';
import { appState } from '../state.js';

export function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const idx = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const val = bytes / Math.pow(1024, idx);
  return `${val >= 10 || idx === 0 ? val.toFixed(0) : val.toFixed(1)} ${units[idx]}`;
}

export function formatStars(n) {
  if (!Number.isFinite(n)) return '0';
  if (n >= 1000) return `${(n / 1000).toFixed(1)}k`;
  return String(n);
}

export function renderReleasePanel(releasePanelEl, owner, repo, releases, loading = false, errorMsg = '', onClose) {
  if (!releasePanelEl) return;
  releasePanelEl.style.display = 'flex';
  if (loading) {
    releasePanelEl.innerHTML = `<div class="gh-explore-empty">Loading releases for <b>${escapeHtml(owner)}/${escapeHtml(repo)}</b>...</div>`;
    return;
  }
  if (errorMsg) {
    releasePanelEl.innerHTML = `<div class="gh-explore-empty">${escapeHtml(errorMsg)}</div>`;
    return;
  }
  if (!releases || releases.length === 0) {
    releasePanelEl.innerHTML = `<div class="gh-explore-empty">No releases found for ${escapeHtml(owner)}/${escapeHtml(repo)}.</div>`;
    return;
  }

  releasePanelEl.innerHTML = `
    <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
      <strong style="font-size:13px;">Releases: ${escapeHtml(owner)}/${escapeHtml(repo)}</strong>
      <button type="button" class="git-btn git-btn-sm" id="ghExploreCloseReleasesBtn">Hide</button>
    </div>
    ${releases
      .map((rel) => {
        const assetsHtml =
          rel.assets && rel.assets.length > 0
            ? rel.assets
                .map(
                  (a) => `
                <div class="gh-explore-asset-row">
                  <span class="gh-explore-asset-name" title="${escapeHtml(a.name)}">${escapeHtml(a.name)}</span>
                  <span style="color:var(--muted);flex-shrink:0;">${formatBytes(a.size)}</span>
                  <button type="button" class="git-btn git-btn-sm" data-download-url="${escapeHtml(a.browser_download_url)}">Download</button>
                </div>`
                )
                .join('')
            : '<div style="font-size:12px;color:var(--muted);">No binary assets in this release.</div>';
        return `
          <div class="gh-explore-release-item">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;">
              <strong style="font-size:12.5px;">${escapeHtml(rel.name || rel.tag_name)}</strong>
              <span class="gh-explore-topic">${escapeHtml(rel.tag_name)}</span>
            </div>
            ${assetsHtml}
          </div>`;
      })
      .join('')}
  `;

  releasePanelEl.querySelector('#ghExploreCloseReleasesBtn')?.addEventListener('click', () => {
    releasePanelEl.style.display = 'none';
    if (onClose) onClose();
  });

  releasePanelEl.querySelectorAll('[data-download-url]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const url = btn.getAttribute('data-download-url');
      if (!url) return;
      try {
        await openUrlInBrowser(url);
      } catch (err) {
        showToast('Failed to open download URL: ' + parseRustError(err).message);
      }
    });
  });
}

export async function loadRepoReleases(repo, { releasePanelEl, getSelectedFullName, setSelectedFullName, onRenderResults }) {
  setSelectedFullName(repo.full_name);
  onRenderResults();
  const onClose = () => {
    setSelectedFullName(null);
    onRenderResults();
  };
  if (repo.latest_release && repo.latest_release.assets?.length) {
    renderReleasePanel(releasePanelEl, repo.owner, repo.name, [repo.latest_release], false, '', onClose);
  } else {
    renderReleasePanel(releasePanelEl, repo.owner, repo.name, [], true, '', onClose);
  }
  try {
    const releases = await invoke('github_get_repo_releases', {
      owner: repo.owner,
      repo: repo.name,
      accountId: appState.defaultAccountId || null,
    });
    if (getSelectedFullName() === repo.full_name) {
      renderReleasePanel(releasePanelEl, repo.owner, repo.name, releases, false, '', onClose);
    }
  } catch (err) {
    if (getSelectedFullName() === repo.full_name) {
      renderReleasePanel(releasePanelEl, repo.owner, repo.name, [], false, parseRustError(err).message, onClose);
    }
  }
}
