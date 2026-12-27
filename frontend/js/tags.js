import { escapeHtml, invoke, parseRustError, showToast } from './utils.js';
import { getActiveRepo, gitState } from './state.js';
import { renderUnifiedDiff } from './diff.js';

let cachedTags = [];
let selectedTagName = null;
let uiInitialized = false;

function getTagsDom() {
  return {
    list: document.getElementById('gitTagsList'),
    count: document.getElementById('gitTagsCount'),
    filterInput: document.getElementById('gitTagFilterInput'),
    nameInput: document.getElementById('gitTagNameInput'),
    targetInput: document.getElementById('gitTagTargetInput'),
    messageInput: document.getElementById('gitTagMessageInput'),
    createBtn: document.getElementById('gitTagCreateBtn'),
    pushAllBtn: document.getElementById('gitTagPushAllBtn'),
    diffHead: document.getElementById('gitTagDiffHead'),
    diffBody: document.getElementById('gitTagDiffBody'),
  };
}

function getActiveAccountId() {
  const active = getActiveRepo();
  return active && active.accountId ? active.accountId : null;
}

async function loadTags() {
  const repoPath = gitState.repoRoot;
  const dom = getTagsDom();
  if (!repoPath || !dom.list) return [];

  try {
    const tags = await invoke('git_list_tags', { repoPath });
    if (gitState.repoRoot !== repoPath) return [];
    cachedTags = Array.isArray(tags) ? tags : [];
    renderTags(cachedTags);
    return cachedTags;
  } catch (err) {
    if (gitState.repoRoot !== repoPath) return [];
    dom.list.innerHTML =
      '<div class="git-empty error">' + escapeHtml(parseRustError(err).message) + '</div>';
    if (dom.count) dom.count.textContent = '';
    return [];
  }
}

async function selectTag(tag) {
  const repoPath = gitState.repoRoot;
  const dom = getTagsDom();
  if (!repoPath || !tag) return;

  selectedTagName = tag.name;
  renderTags(cachedTags);

  if (dom.diffHead) {
    dom.diffHead.textContent = tag.name + (tag.shortSha ? ' (' + tag.shortSha + ')' : '');
  }
  if (dom.diffBody) {
    dom.diffBody.innerHTML = '<div class="git-empty">Loading tag diff...</div>';
  }

  try {
    const diff = await invoke('git_commit_diff', { repoPath, sha: tag.sha });
    if (gitState.repoRoot !== repoPath || selectedTagName !== tag.name) return;
    if (dom.diffBody) {
      renderUnifiedDiff(dom.diffBody, diff);
    }
  } catch (err) {
    if (gitState.repoRoot !== repoPath || selectedTagName !== tag.name) return;
    if (dom.diffBody) {
      dom.diffBody.innerHTML =
        '<div class="git-empty error">' + escapeHtml(parseRustError(err).message) + '</div>';
    }
  }
}

async function handleCreateTag() {
  const repoPath = gitState.repoRoot;
  const dom = getTagsDom();
  if (!repoPath || !dom.nameInput) return;

  const name = dom.nameInput.value.trim();
  if (!name) {
    showToast('Tag name is required');
    return;
  }
  const target = dom.targetInput ? dom.targetInput.value.trim() : '';
  const message = dom.messageInput ? dom.messageInput.value.trim() : '';

  try {
    await invoke('git_create_tag', {
      repoPath,
      name,
      target: target || 'HEAD',
      message,
    });
    dom.nameInput.value = '';
    if (dom.targetInput) dom.targetInput.value = '';
    if (dom.messageInput) dom.messageInput.value = '';
    showToast('Created tag ' + name);
    await loadTags();
  } catch (err) {
    showToast('Create tag error: ' + parseRustError(err).message);
  }
}

async function handleDeleteTag(name, deleteRemote = false) {
  const repoPath = gitState.repoRoot;
  if (!repoPath || !name) return;

  try {
    await invoke('git_delete_tag', {
      repoPath,
      name,
      deleteRemote,
      accountId: getActiveAccountId(),
    });
    if (selectedTagName === name) {
      selectedTagName = null;
      const dom = getTagsDom();
      if (dom.diffHead) dom.diffHead.textContent = '';
      if (dom.diffBody) dom.diffBody.innerHTML = '';
    }
    showToast(deleteRemote ? 'Deleted tag ' + name + ' (local & remote)' : 'Deleted tag ' + name);
    await loadTags();
  } catch (err) {
    showToast('Delete tag error: ' + parseRustError(err).message);
  }
}

async function handlePushTag(name = null) {
  const repoPath = gitState.repoRoot;
  if (!repoPath) return;

  try {
    await invoke('git_push_tag', {
      repoPath,
      name: name || null,
      accountId: getActiveAccountId(),
    });
    showToast(name ? 'Pushed tag ' + name : 'Pushed all tags');
  } catch (err) {
    showToast('Push tag error: ' + parseRustError(err).message);
  }
}

async function handleCheckoutTag(name) {
  const repoPath = gitState.repoRoot;
  if (!repoPath || !name) return;

  try {
    await invoke('git_checkout_tag', { repoPath, name });
    showToast('Checked out tag ' + name);
  } catch (err) {
    showToast('Checkout tag error: ' + parseRustError(err).message);
  }
}

function renderTags(tags = cachedTags) {
  const dom = getTagsDom();
  if (!dom.list) return;

  const list = Array.isArray(tags) ? tags : [];
  const query = dom.filterInput ? dom.filterInput.value.trim().toLowerCase() : '';
  const filtered = query
    ? list.filter(
        (t) =>
          (t.name || '').toLowerCase().includes(query) ||
          (t.message || '').toLowerCase().includes(query) ||
          (t.shortSha || '').toLowerCase().includes(query)
      )
    : list;

  if (dom.count) {
    dom.count.textContent = list.length ? '(' + list.length + ')' : '';
  }

  dom.list.innerHTML = '';
  if (!filtered.length) {
    dom.list.innerHTML =
      '<div class="git-empty">' +
      (list.length ? 'No tags match filter.' : 'No tags found.') +
      '</div>';
    return;
  }

  const frag = document.createDocumentFragment();
  filtered.forEach((tag) => {
    const row = document.createElement('div');
    row.className = 'git-item' + (selectedTagName === tag.name ? ' active' : '');
    row.style.flexDirection = 'column';
    row.style.alignItems = 'stretch';
    const badge = tag.isAnnotated ? 'annotated' : 'lightweight';
    row.innerHTML =
      '<div style="display:flex;align-items:center;justify-content:space-between;gap:6px">' +
        '<span class="git-item-name" style="font-weight:600">' + escapeHtml(tag.name) + '</span>' +
        '<span style="font-size:10.5px;color:var(--muted)">' +
          escapeHtml(tag.shortSha || '') + ' · ' + badge +
        '</span>' +
      '</div>' +
      (tag.message
        ? '<div class="git-tag-msg" style="font-size:11.5px;color:var(--muted);margin-top:2px">' +
            escapeHtml(tag.message) +
          '</div>'
        : '') +
      '<div style="display:flex;align-items:center;justify-content:space-between;gap:4px;margin-top:4px">' +
        '<span style="font-size:11px;color:var(--muted)">' + escapeHtml(tag.date || '') + '</span>' +
        '<div style="display:flex;gap:4px">' +
          '<button class="git-btn git-btn-sm checkout-tag-btn" title="Checkout tag">Checkout</button>' +
          '<button class="git-btn git-btn-sm push-tag-btn" title="Push tag to origin">Push</button>' +
          '<button class="git-btn git-btn-danger git-btn-sm delete-tag-btn" title="Delete local tag">Delete</button>' +
          '<button class="git-btn git-btn-danger git-btn-sm delete-remote-tag-btn" title="Delete local and remote tag">Delete Remote</button>' +
        '</div>' +
      '</div>';

    row.querySelector('.checkout-tag-btn').onclick = (e) => {
      e.stopPropagation();
      handleCheckoutTag(tag.name);
    };
    row.querySelector('.push-tag-btn').onclick = (e) => {
      e.stopPropagation();
      handlePushTag(tag.name);
    };
    row.querySelector('.delete-tag-btn').onclick = (e) => {
      e.stopPropagation();
      handleDeleteTag(tag.name, false);
    };
    row.querySelector('.delete-remote-tag-btn').onclick = (e) => {
      e.stopPropagation();
      handleDeleteTag(tag.name, true);
    };
    row.onclick = () => selectTag(tag);
    frag.appendChild(row);
  });

  dom.list.appendChild(frag);
}

function initTagsUI() {
  if (uiInitialized) return;
  const dom = getTagsDom();
  if (dom.filterInput) {
    dom.filterInput.addEventListener('input', () => renderTags(cachedTags));
  }
  if (dom.createBtn) {
    dom.createBtn.addEventListener('click', () => handleCreateTag());
  }
  if (dom.pushAllBtn) {
    dom.pushAllBtn.addEventListener('click', () => handlePushTag(null));
  }
  uiInitialized = true;
}

export { loadTags, renderTags, initTagsUI };
