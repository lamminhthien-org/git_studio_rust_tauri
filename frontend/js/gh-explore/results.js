import { escapeHtml, openUrlInBrowser, parseRustError, showToast } from '../utils.js';
import { openCloneModal, setCloneMode } from '../clone.js';
import { formatStars } from './releases.js';

export function renderExploreResults({
  resultsEl,
  currentItems,
  selectedFullName,
  onSelectReleases,
  onCloseModal,
}) {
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
      if (repo) onSelectReleases(repo);
    });
  });

  resultsEl.querySelectorAll('[data-clone-url]').forEach((el) => {
    el.addEventListener('click', async () => {
      const cloneUrl = el.getAttribute('data-clone-url');
      if (!cloneUrl) return;
      if (!document.body.classList.contains('explore-standalone-window')) {
        onCloseModal();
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

export function updateExplorePagination({
  paginationEl,
  prevBtn,
  nextBtn,
  pageInfoEl,
  currentItems,
  currentPage,
  totalCount,
  perPage,
}) {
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
