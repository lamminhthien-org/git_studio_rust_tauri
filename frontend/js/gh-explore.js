import { invoke, escapeHtml, parseRustError } from './utils.js';
import { appState } from './state.js';
import { loadRepoReleases } from './gh-explore/releases.js';
import { renderExploreResults, updateExplorePagination } from './gh-explore/results.js';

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

function renderResults() {
  renderExploreResults({
    resultsEl,
    currentItems,
    selectedFullName,
    onSelectReleases: (repo) =>
      loadRepoReleases(repo, {
        releasePanelEl,
        getSelectedFullName: () => selectedFullName,
        setSelectedFullName: (val) => {
          selectedFullName = val;
        },
        onRenderResults: renderResults,
      }),
    onCloseModal: closeGhExploreModal,
  });
}

async function runSearch(e, pageOverride = 1) {
  if (e) e.preventDefault();
  if (!searchBtn || !resultsEl) return;
  currentPage = Math.max(1, pageOverride);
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
    updateExplorePagination({
      paginationEl,
      prevBtn,
      nextBtn,
      pageInfoEl,
      currentItems,
      currentPage,
      totalCount,
      perPage,
    });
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
