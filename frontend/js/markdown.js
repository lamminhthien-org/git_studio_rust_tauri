/**
 * @module markdown
 * Safe, zero-dependency Markdown renderer for GitHub Pull Request descriptions and comments.
 * Validates all links/images via `URL` to prevent `javascript:` XSS injection.
 *
 * @example
 * import { renderPrBody, renderMdInline } from './markdown.js';
 * container.innerHTML = renderPrBody(pr.body);
 */
import { escapeHtml } from './utils.js';

/**
 * Checks whether a URL uses an allowed `http:` or `https:` protocol.
 * @param {string} url - Candidate URL string.
 * @returns {boolean} `true` if the URL is a valid HTTP(S) URL.
 */
function isSafeHttpUrl(url) {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function renderMdInline(raw) {
  if (!raw) return '';
  const slots = [];
  const stash = (html) => {
    const id = '\x00MD' + slots.length + '\x00';
    slots.push(html);
    return id;
  };
  let s = String(raw);
  // Inline code first so contents are not parsed as markdown.
  s = s.replace(/`([^`\n]+)`/g, (_, code) => stash('<code>' + escapeHtml(code) + '</code>'));
  // Safe HTML <img> tags (e.g. GitHub user-attachment screenshots).
  s = s.replace(/<img\b([^>]*?)\/?>/gi, (full, attrs) => {
    const srcM = /\bsrc\s*=\s*["']([^"']+)["']/i.exec(attrs);
    if (!srcM || !isSafeHttpUrl(srcM[1])) return full;
    const altM = /\balt\s*=\s*["']([^"']*)["']/i.exec(attrs);
    return stash('<img class="pr-md-img" src="' + escapeHtml(srcM[1]) + '" alt="' + escapeHtml(altM ? altM[1] : '') + '" loading="lazy" />');
  });
  // Markdown images ![alt](url)
  s = s.replace(/!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g, (full, alt, url) => {
    if (!isSafeHttpUrl(url)) return full;
    return stash('<img class="pr-md-img" src="' + escapeHtml(url) + '" alt="' + escapeHtml(alt) + '" loading="lazy" />');
  });
  // Markdown links [label](url)
  s = s.replace(/\[([^\]]+)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g, (full, label, url) => {
    if (!isSafeHttpUrl(url)) return full;
    return stash('<a class="pr-md-link" data-open-url="' + escapeHtml(url) + '" title="' + escapeHtml(url) + '">' + renderMdInline(label) + '</a>');
  });
  // Bare http(s) URLs
  s = s.replace(/(^|[\s(])(https?:\/\/[^\s<>()]+)(?=[)\s.,;:!?]*(?:\s|$))/g, (_, pre, url) => {
    return pre + stash('<a class="pr-md-link" data-open-url="' + escapeHtml(url) + '" title="' + escapeHtml(url) + '">' + escapeHtml(url) + '</a>');
  });

  s = escapeHtml(s);
  s = s.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
  s = s.replace(/__([^_\n]+)__/g, '<strong>$1</strong>');
  s = s.replace(/~~([^~\n]+)~~/g, '<del>$1</del>');
  s = s.replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, '$1<em>$2</em>');
  s = s.replace(/(^|[^_])_([^_\n]+)_(?!_)/g, '$1<em>$2</em>');
  return s.replace(/\x00MD(\d+)\x00/g, (_, i) => slots[Number(i)]);
}

function renderPrBody(text) {
  if (!text || !text.trim()) return '';
  const lines = String(text).replace(/\r\n?/g, '\n').split('\n');
  const out = [];
  let i = 0;
  const isBlockStart = (l) => /^\s*(```|#{1,6}\s|>\s?|[-*+]\s|\d+\.\s|([-*_])\s*\2\s*\2[\s\2]*$)/.test(l);

  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) { i++; continue; }

    // Fenced code block
    const fence = /^\s*```(.*)$/.exec(line);
    if (fence) {
      const code = [];
      i++;
      while (i < lines.length && !/^\s*```\s*$/.test(lines[i])) {
        code.push(lines[i]);
        i++;
      }
      if (i < lines.length) i++;
      out.push('<pre class="pr-md-pre"><code>' + escapeHtml(code.join('\n')) + '</code></pre>');
      continue;
    }

    // Horizontal rule
    if (/^\s*([-*_])(?:\s*\1){2,}\s*$/.test(line)) {
      out.push('<hr class="pr-md-hr" />');
      i++;
      continue;
    }

    // Heading
    const heading = /^\s*(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line);
    if (heading) {
      const lvl = heading[1].length;
      out.push('<h' + lvl + ' class="pr-md-h">' + renderMdInline(heading[2]) + '</h' + lvl + '>');
      i++;
      continue;
    }

    // Blockquote
    if (/^\s*>\s?/.test(line)) {
      const q = [];
      while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
        q.push(lines[i].replace(/^\s*>\s?/, ''));
        i++;
      }
      out.push('<blockquote class="pr-md-quote">' + renderPrBody(q.join('\n')) + '</blockquote>');
      continue;
    }

    // GFM Table
    if (line.includes('|') && i + 1 < lines.length && /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?\s*$/.test(lines[i + 1])) {
      const splitRow = (r) => r.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());
      const headers = splitRow(line);
      i += 2;
      const rows = [];
      while (i < lines.length && lines[i].includes('|') && lines[i].trim()) {
        rows.push(splitRow(lines[i]));
        i++;
      }
      out.push('<table class="pr-md-table"><thead><tr>' +
        headers.map((h) => '<th>' + renderMdInline(h) + '</th>').join('') +
        '</tr></thead><tbody>' +
        rows.map((r) => '<tr>' + headers.map((_, idx) => '<td>' + renderMdInline(r[idx] || '') + '</td>').join('') + '</tr>').join('') +
        '</tbody></table>');
      continue;
    }

    // Unordered / ordered list
    const ulMatch = /^\s*[-*+]\s+(.*)$/.exec(line);
    const olMatch = /^\s*\d+\.\s+(.*)$/.exec(line);
    if (ulMatch || olMatch) {
      const tag = ulMatch ? 'ul' : 'ol';
      const re = ulMatch ? /^\s*[-*+]\s+(.*)$/ : /^\s*\d+\.\s+(.*)$/;
      const items = [];
      while (i < lines.length) {
        const m = re.exec(lines[i]);
        if (!m) break;
        const task = /^\[([ xX])\]\s+(.*)$/.exec(m[1]);
        if (task) {
          const checked = task[1].toLowerCase() === 'x';
          items.push('<li class="pr-md-task"><input type="checkbox" disabled' + (checked ? ' checked' : '') + ' /> ' + renderMdInline(task[2]) + '</li>');
        } else {
          items.push('<li>' + renderMdInline(m[1]) + '</li>');
        }
        i++;
      }
      out.push('<' + tag + ' class="pr-md-list">' + items.join('') + '</' + tag + '>');
      continue;
    }

    // Paragraph
    const para = [];
    while (i < lines.length && lines[i].trim() && !isBlockStart(lines[i])) {
      para.push(lines[i]);
      i++;
    }
    out.push('<p class="pr-md-p">' + para.map(renderMdInline).join('<br />') + '</p>');
  }
  return out.join('');
}

export { isSafeHttpUrl, renderMdInline, renderPrBody };
