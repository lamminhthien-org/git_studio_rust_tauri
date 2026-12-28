import { showToast } from '../utils.js';
import { gitState } from '../state.js';

export function extractTagsFromRefs(refs) {
  if (!refs) return [];
  return refs
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part.startsWith('tag: '))
    .map((part) => part.slice(5).trim())
    .filter(Boolean);
}

export function getGitHubRemoteInfo(remotes) {
  const list = Array.isArray(remotes)
    ? remotes
    : (gitState.credentials && gitState.credentials.remotes) || [];
  if (!list.length) return null;
  const remote = list.find((r) => r.name === 'origin') || list[0];
  const url = (remote && remote.url ? remote.url : '').trim();
  if (!url) return null;

  let host = '';
  let repoPath = '';

  const sshMatch = url.match(/^git@([^:]+):(.+)$/);
  const sshProtoMatch = url.match(/^ssh:\/\/(?:[^@]+@)?([^/]+)\/(.+)$/);
  const httpMatch = url.match(/^https?:\/\/(?:[^@]+@)?([^/]+)\/(.+)$/);

  if (sshMatch) {
    host = sshMatch[1];
    repoPath = sshMatch[2];
  } else if (sshProtoMatch) {
    host = sshProtoMatch[1];
    repoPath = sshProtoMatch[2];
  } else if (httpMatch) {
    host = httpMatch[1];
    repoPath = httpMatch[2];
  } else {
    return null;
  }

  repoPath = repoPath.replace(/\.git$/i, '').replace(/\/+$/, '');
  if (!host || !repoPath.includes('/')) return null;
  return {
    baseUrl: 'https://' + host + '/' + repoPath,
    remoteName: remote.name || 'origin',
  };
}

export function encodeGitHubPath(path) {
  return String(path || '')
    .replace(/^\/+/, '')
    .split('/')
    .filter(Boolean)
    .map(encodeURIComponent)
    .join('/');
}

export function buildGitHubCommitUrl(sha, remotes) {
  if (!sha) return null;
  const info = getGitHubRemoteInfo(remotes);
  if (!info) return null;
  return info.baseUrl + '/commit/' + encodeURIComponent(sha);
}

export function isBranchPublished(branchName, branchesData, statusData) {
  const name = String(branchName || '').trim();
  if (!name) return false;
  const data = branchesData || gitState.branches || {};
  const status = statusData || gitState.status || null;
  const local = Array.isArray(data.local) ? data.local : [];
  const remote = Array.isArray(data.remote) ? data.remote : [];

  const localBranch = local.find((b) => b.name === name);
  if (localBranch) {
    if (localBranch.upstream && String(localBranch.upstream).trim()) return true;
    if (status && status.branch === name && status.upstream && String(status.upstream).trim()) return true;
    return false;
  }

  if (remote.some((b) => b.name === name)) return true;

  if (status && status.branch === name) {
    return Boolean(status.upstream && String(status.upstream).trim());
  }

  return false;
}

export function buildGitHubBranchUrl(branchName, remotes) {
  if (!branchName) return null;
  const info = getGitHubRemoteInfo(remotes);
  if (!info) return null;
  let name = String(branchName).trim();
  const prefix = info.remoteName + '/';
  if (name.startsWith(prefix)) {
    name = name.slice(prefix.length);
  }
  const encoded = encodeGitHubPath(name);
  if (!encoded) return null;
  return info.baseUrl + '/tree/' + encoded;
}

export function buildGitHubFileUrl(filePath, ref, remotes) {
  const encodedPath = encodeGitHubPath(filePath);
  if (!encodedPath) return null;
  const info = getGitHubRemoteInfo(remotes);
  if (!info) return null;
  const targetRef = ref || (gitState.branches && gitState.branches.current) || 'HEAD';
  const encodedRef = encodeGitHubPath(targetRef);
  if (!encodedRef) return null;
  return info.baseUrl + '/blob/' + encodedRef + '/' + encodedPath;
}

export async function copyTextToClipboard(text) {
  if (navigator.clipboard && navigator.clipboard.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return;
    } catch {}
  }
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  ta.select();
  document.execCommand('copy');
  document.body.removeChild(ta);
}

export function joinRepoPath(rel) {
  const root = (gitState.repoRoot || '').replace(/\/+$/, '');
  return root + '/' + rel;
}

export async function copyWithToast(text, msg) {
  await copyTextToClipboard(text);
  showToast(msg);
}
