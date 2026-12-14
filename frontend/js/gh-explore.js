import { invoke, escapeHtml, openUrlInBrowser, parseRustError, showToast } from './utils.js';
import { appState } from './state.js';
import { openCloneModal, setCloneMode } from './clone.js';

const modal = document.getElementById('ghExploreModal');
const openBtn = document.getElementById('openGhExploreBtn');
const openMenuBtn = document.getElementById('openGhExploreMenuBtn');
const closeBtn = document.getElementById('ghExploreCloseBtn');
const form = document.getElementById('ghExploreForm');
const queryInput = document.getElementById('ghExploreQuery');
const authorInput = document.getElementById('ghExploreAuthor');
const topicInput = document.getElementById('ghExploreTopic');
const languageInput = document.getElementById('ghExploreLanguage');
const filenameInput = document.getElementById('ghExploreFilename');
const minStarsInput = document.getElementById('ghExploreMinStars');
const sortSelect = document.getElementById('ghExploreSort');
const hasReleasesCheck = document.getElementById('ghExploreHasReleases');
const installerExtSelect = document.getElementById('ghExploreInstallerExt');
const perPageSelect = document.getElementById('ghExplorePerPage');
const searchBtn = document.getElementById('ghExploreSearchBtn');
const statusEl = document.getElementById('ghExploreStatus');
const resultsEl = document.getElementById('ghExploreResults');
const releasePanelEl = document.getElementById('ghExploreReleasePanel');
const paginationEl = document.getElementById('ghExplorePagination');
const prevBtn = document.getElementById('ghExplorePrevBtn');
const nextBtn = document.getElementById('ghExploreNextBtn');
const pageInfoEl = document.getElementById('ghExplorePageInfo');

let currentItems = [];
let selectedFullName = null;
let currentPage = 1;
let totalCount = 0;
let hasInitialLoaded = false;

function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const idx = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const val = bytes / Math.pow(1024, idx);
  return `${val >= 10 || idx === 0 ? val.toFixed(0) : val.toFixed(1)} ${units[idx]}`;
}

function formatStars(n) {
  if (!Number.isFinite(n)) return '0';
  if (n >= 1000) return `${(n / 1000).toFixed(1)}k`;
  return String(n);
}

export async function openGhExploreModal() {
  const addMenu = document.getElementById('repoAddMenu');
  if (addMenu) addMenu.style.display = 'none';
  try {
    await invoke('open_explore_window');
  } catch (err) {
    if (!modal) return;
    modal.classList.add('open');
    if (queryInput) queryInput.focus();
    if (!hasInitialLoaded) {
      hasInitialLoaded = true;
      runSearch(null, 1);
    }
  }
}

export function openExploreStandalone() {
  if (!modal) return;
  modal.classList.add('open');
  if (closeBtn) closeBtn.style.display = 'none';
  if (queryInput) queryInput.focus();
  if (!hasInitialLoaded) {
    hasInitialLoaded = true;
    runSearch(null, 1);
  }
}

export function closeGhExploreModal() {
  if (!modal) return;
  modal.classList.remove('open');
}

function renderReleasePanel(owner, repo, releases, loading = false, errorMsg = '') {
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
    selectedFullName = null;
    renderResults();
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

async function loadRepoReleases(repo) {
  selectedFullName = repo.full_name;
  renderResults();
  if (repo.latest_release && repo.latest_release.assets?.length) {
    renderReleasePanel(repo.owner, repo.name, [repo.latest_release], false);
  } else {
    renderReleasePanel(repo.owner, repo.name, [], true);
  }
  try {
    const releases = await invoke('github_get_repo_releases', {
      owner: repo.owner,
      repo: repo.name,
      accountId: appState.defaultAccountId || null,
    });
    if (selectedFullName === repo.full_name) {
      renderReleasePanel(repo.owner, repo.name, releases, false);
    }
  } catch (err) {
    if (selectedFullName === repo.full_name) {
      renderReleasePanel(repo.owner, repo.name, [], false, parseRustError(err).message);
    }
  }
}

function renderResults() {
  if (!resultsEl) return;
  if (!currentItems.length) {
    resultsEl.innerHTML = '<div class="gh-explore-empty">No repositories matched your filters.</div>';
    return;
  }

  resultsEl.innerHTML = currentItems
    .map((repo) => {
      const topics = (repo.topics || [])
        .slice(0, 6)
        .map((t) => `<span class="gh-explore-topic">${escapeHtml(t)}</span>`)
        .join('');
      const releaseBadge = repo.latest_release
        ? `<span class="gh-explore-topic">Release ${escapeHtml(repo.latest_release.tag_name)} (${repo.latest_release.assets.length} files)</span>`
        : '';
      const activeCls = selectedFullName === repo.full_name ? ' active' : '';
      return `
        <div class="gh-explore-card${activeCls}" data-full-name="${escapeHtml(repo.full_name)}">
          <div class="gh-explore-card-head">
            <button type="button" class="gh-explore-repo-name" data-open-url="${escapeHtml(repo.html_url)}">${escapeHtml(repo.full_name)}</button>
            <div class="gh-explore-stats">
              <span>★ ${formatStars(repo.stargazers_count)}</span>
              <span>⑂ ${formatStars(repo.forks_count)}</span>
              ${repo.language ? `<span>${escapeHtml(repo.language)}</span>` : ''}
            </div>
          </div>
          ${repo.description ? `<div class="gh-explore-desc">${escapeHtml(repo.description)}</div>` : ''}
          <div class="gh-explore-topics">${releaseBadge}${topics}</div>
          <div class="gh-explore-card-actions">
            <button type="button" class="git-btn git-btn-sm" data-releases-repo="${escapeHtml(repo.full_name)}">View Releases &amp; Installers</button>
            <button type="button" class="git-btn git-btn-sm" data-clone-url="${escapeHtml(repo.clone_url)}">Clone...</button>
            <button type="button" class="git-btn git-btn-sm" data-open-url="${escapeHtml(repo.html_url)}">Open on GitHub</button>
          </div>
        </div>`;
    })
    .join('');

  resultsEl.querySelectorAll('[data-open-url]').forEach((el) => {
    el.addEventListener('click', async () => {
      const url = el.getAttribute('data-open-url');
      if (url) {
        try {
          await openUrlInBrowser(url);
        } catch (err) {
          showToast('Failed to open URL: ' + parseRustError(err).message);
        }
      }
    });
  });

  resultsEl.querySelectorAll('[data-releases-repo]').forEach((el) => {
    el.addEventListener('click', () => {
      const fullName = el.getAttribute('data-releases-repo');
      const repo = currentItems.find((r) => r.full_name === fullName);
      if (repo) loadRepoReleases(repo);
    });
  });

  resultsEl.querySelectorAll('[data-clone-url]').forEach((el) => {
    el.addEventListener('click', async () => {
      const cloneUrl = el.getAttribute('data-clone-url');
      if (!cloneUrl) return;
      if (!document.body.classList.contains('explore-standalone-window')) {
        closeGhExploreModal();
      }
      await openCloneModal();
      setCloneMode('url');
      const cloneUrlInput = document.getElementById('cloneUrlInput');
      if (cloneUrlInput) {
        cloneUrlInput.value = cloneUrl;
        cloneUrlInput.dispatchEvent(new Event('input', { bubbles: true }));
      }
    });
  });
}

function updatePagination(perPage) {
  if (!paginationEl || !prevBtn || !nextBtn || !pageInfoEl) return;
  if (!currentItems.length && currentPage === 1) {
    paginationEl.style.display = 'none';
    return;
  }
  paginationEl.style.display = 'flex';
  const maxAccessible = Math.min(totalCount, 1000);
  const totalPages = Math.max(1, Math.ceil(maxAccessible / perPage));
  prevBtn.disabled = currentPage <= 1;
  nextBtn.disabled = currentPage >= totalPages || currentItems.length < perPage;
  pageInfoEl.textContent = `Page ${currentPage} of ${totalPages.toLocaleString()}`;
}

async function runSearch(e, pageOverride = null) {
  if (e) e.preventDefault();
  if (!searchBtn || !resultsEl) return;
  currentPage = pageOverride !== null ? Math.max(1, pageOverride) : 1;
  const perPage = Math.min(50, Math.max(10, Number(perPageSelect?.value || 10) || 10));

  searchBtn.disabled = true;
  if (prevBtn) prevBtn.disabled = true;
  if (nextBtn) nextBtn.disabled = true;
  if (statusEl) statusEl.textContent = 'Searching GitHub...';
  resultsEl.innerHTML = '<div class="gh-explore-empty">Searching GitHub repositories...</div>';
  if (releasePanelEl) releasePanelEl.style.display = 'none';
  selectedFullName = null;

  const minStarsVal = Number(minStarsInput?.value || 0);
  const hasReleases = Boolean(hasReleasesCheck?.checked);
  const params = {
    query: (queryInput?.value || '').trim(),
    author: (authorInput?.value || '').trim() || null,
    topic: (topicInput?.value || '').trim() || null,
    language: (languageInput?.value || '').trim() || null,
    min_stars: Number.isFinite(minStarsVal) && minStarsVal > 0 ? minStarsVal : null,
    filename: (filenameInput?.value || '').trim() || null,
    sort: sortSelect?.value || 'stars',
    order: 'desc',
    per_page: perPage,
    page: currentPage,
    has_releases: hasReleases,
    installer_ext: hasReleases ? installerExtSelect?.value || 'any' : null,
    account_id: appState.defaultAccountId || null,
  };

  try {
    const res = await invoke('github_search_repositories', { params });
    currentItems = res.items || [];
    totalCount = res.total_count || 0;
    const startIdx = currentItems.length ? (currentPage - 1) * perPage + 1 : 0;
    const endIdx = (currentPage - 1) * perPage + currentItems.length;
    if (statusEl) {
      statusEl.textContent = currentItems.length
        ? `Showing ${startIdx}–${endIdx} of ${totalCount.toLocaleString()} results`
        : `0 of ${totalCount.toLocaleString()} results`;
    }
    renderResults();
    resultsEl.scrollTop = 0;
    updatePagination(perPage);
  } catch (err) {
    const msg = parseRustError(err).message;
    if (statusEl) statusEl.textContent = 'Search failed';
    resultsEl.innerHTML = `<div class="gh-explore-empty">${escapeHtml(msg)}</div>`;
    if (paginationEl) paginationEl.style.display = 'none';
  } finally {
    searchBtn.disabled = false;
  }
}

openBtn?.addEventListener('click', openGhExploreModal);
openMenuBtn?.addEventListener('click', openGhExploreModal);
closeBtn?.addEventListener('click', closeGhExploreModal);
modal?.addEventListener('click', (e) => {
  if (e.target === modal) closeGhExploreModal();
});
hasReleasesCheck?.addEventListener('change', () => {
  if (installerExtSelect) {
    installerExtSelect.disabled = !hasReleasesCheck.checked;
  }
});
form?.addEventListener('submit', (e) => runSearch(e, 1));
perPageSelect?.addEventListener('change', () => runSearch(null, 1));
prevBtn?.addEventListener('click', () => {
  if (currentPage > 1) runSearch(null, currentPage - 1);
});
nextBtn?.addEventListener('click', () => {
  runSearch(null, currentPage + 1);
});
