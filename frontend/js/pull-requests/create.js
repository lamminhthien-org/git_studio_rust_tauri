import { escapeHtml, invoke, parseRustError, showToast } from '../utils.js';
import { getActiveRepo, gitState } from '../state.js';
import { withLoading } from '../repository.js';
import { pollBranchCi } from '../ci.js';
import { isFeatureEnabled } from '../feature-flags.js';
import { isPrTabActive } from '../tabs.js';
import { prArgs, prCallbacks, prSeq, prState, prUI } from './state.js';
import { prStopPolling } from './checks.js';

export async function openCreatePrView() {
  prSeq.detail += 1;
  prStopPolling();
  prState.number = null;
  prUI.title.textContent = '🔃 Create Pull Request';
  prUI.backBtn.style.display = '';
  if (prUI.attachTabBtn) {
    prUI.attachTabBtn.style.display = isFeatureEnabled('tabs') && !isPrTabActive() ? '' : 'none';
  }
  prUI.listView.style.display = 'none';
  prUI.detailView.style.display = 'none';
  prUI.createView.style.display = '';
  const active = getActiveRepo();
  const repoPath = gitState.repoRoot || (active && active.path);
  let gb = gitState.branches;
  if (repoPath) {
    try {
      const fresh = await invoke('git_branches', { repoPath });
      if (fresh) {
        gb = fresh;
        gitState.branches = fresh;
      }
    } catch (_) {
      // Fall back to cached gitState.branches
    }
  }
  if (prUI.createView.style.display === 'none') return;
  let branches = [];
  if (Array.isArray(gb)) {
    branches = gb.map((b) => (typeof b === 'string' ? b : b.name)).filter(Boolean);
  } else if (gb) {
    const names = (gb.local || []).map((b) => b.name).filter(Boolean);
    (gb.remote || []).forEach((b) => {
      const n = String(b.name).replace(/^[^/]+\//, '');
      if (n && n !== 'HEAD' && !names.includes(n)) names.push(n);
    });
    branches = names;
  }
  const headDefault = (gb && gb.current) || gitState.currentBranch || (gitState.status && gitState.status.branch) || branches[0] || '';
  const baseDefault = branches.includes('main') ? 'main' : (branches.includes('master') ? 'master' : (branches[0] || 'main'));
  const buildBranchOptions = (selected) => {
    const list = [...branches];
    if (selected && !list.includes(selected)) {
      list.unshift(selected);
    }
    if (list.length === 0) {
      return '<option value="" disabled selected>Select branch...</option>';
    }
    return list
      .map((b) => '<option value="' + escapeHtml(b) + '"' + (b === selected ? ' selected' : '') + '>' + escapeHtml(b) + '</option>')
      .join('');
  };
  prUI.createView.innerHTML =
    '<form id="prCreateForm" class="pr-create-form">' +
      '<div class="pr-create-row">' +
        '<label class="pr-create-field"><span>Source (head)</span>' +
          '<select id="prCreateHead" required>' + buildBranchOptions(headDefault) + '</select>' +
        '</label>' +
        '<span class="pr-create-arrow">→</span>' +
        '<label class="pr-create-field"><span>Target (base)</span>' +
          '<select id="prCreateBase" required>' + buildBranchOptions(baseDefault) + '</select>' +
        '</label>' +
      '</div>' +
      '<label class="pr-create-field"><span>Title</span>' +
        '<input id="prCreateTitle" type="text" placeholder="Pull request title" required />' +
      '</label>' +
      '<label class="pr-create-field"><span>Description</span>' +
        '<textarea id="prCreateBody" rows="6" placeholder="Describe your changes (optional)"></textarea>' +
      '</label>' +
      '<label class="pr-create-draft">' +
        '<input id="prCreateDraft" type="checkbox" /> <span>Create as draft pull request</span>' +
      '</label>' +
      '<div id="prCreateError" class="pr-error" style="display:none"></div>' +
      '<div class="pr-create-actions">' +
        '<button type="button" id="prCreateCancelBtn" class="ghd-btn ghd-btn-sm">Cancel</button>' +
        '<button type="submit" id="prCreateSubmitBtn" class="ghd-btn ghd-btn-sm ghd-btn-primary">Create Pull Request</button>' +
      '</div>' +
    '</form>';
  document.getElementById('prCreateCancelBtn').onclick = () => prCallbacks.showPrList();
  document.getElementById('prCreateTitle').focus();
  document.getElementById('prCreateForm').onsubmit = async (e) => {
    e.preventDefault();
    const errEl = document.getElementById('prCreateError');
    const submitBtn = document.getElementById('prCreateSubmitBtn');
    const head = document.getElementById('prCreateHead').value.trim();
    const base = document.getElementById('prCreateBase').value.trim();
    const title = document.getElementById('prCreateTitle').value.trim();
    const body = document.getElementById('prCreateBody').value;
    const draft = document.getElementById('prCreateDraft').checked;
    errEl.style.display = 'none';
    await withLoading(submitBtn, async () => {
      try {
        const created = await invoke('pr_create', prArgs({ title, body, head, base, draft }));
        showToast('Pull request #' + created.number + ' created');
        pollBranchCi(true);
        await prCallbacks.openPrDetail(created.number);
      } catch (err) {
        errEl.textContent = parseRustError(err).message;
        errEl.style.display = '';
      }
    });
  };
}
