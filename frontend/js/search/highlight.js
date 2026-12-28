import { escapeHtml } from '../utils.js';
import { tokenizeCodeLine, highlightCodeLine } from '../syntax.js';

export const LANGUAGE_COLORS = {
  Rust: '#dea584',
  TypeScript: '#3178c6',
  JavaScript: '#f1e05a',
  Markdown: '#083fa1',
  HTML: '#e34c26',
  CSS: '#563d7c',
  JSON: '#292929',
  Python: '#3572A5',
  Go: '#00ADD8',
  YAML: '#cb171e',
  TOML: '#9c4221',
  Shell: '#89e051',
  SQL: '#e38c00',
  Swift: '#F05138',
  Kotlin: '#A97BFF',
  Java: '#b07219',
  C: '#555555',
  'C++': '#f34b7d',
  Ruby: '#701516',
  PHP: '#4F5D95',
  XML: '#0060ac',
  Other: '#8b949e',
};

export function getLanguageColor(lang) {
  return LANGUAGE_COLORS[lang] || LANGUAGE_COLORS.Other;
}

export function getTopDirectory(filePath) {
  const idx = filePath.indexOf('/');
  if (idx === -1) return null;
  return filePath.slice(0, idx + 1);
}

export function getMatchRanges(text, query, caseSensitive, useRegex) {
  if (!query) return [];
  try {
    const flags = caseSensitive ? 'g' : 'gi';
    const pattern = useRegex ? query : query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(pattern, flags);
    const ranges = [];
    let match;
    while ((match = regex.exec(text)) !== null) {
      if (match[0].length === 0) {
        regex.lastIndex += 1;
        continue;
      }
      ranges.push({ start: match.index, end: match.index + match[0].length });
    }
    return ranges;
  } catch {
    return [];
  }
}

export function highlightMatchInLine(text, query, caseSensitive, useRegex) {
  const ranges = getMatchRanges(text, query, caseSensitive, useRegex);
  if (!ranges.length) return escapeHtml(text);
  let result = '';
  let lastIndex = 0;
  for (const r of ranges) {
    result += escapeHtml(text.slice(lastIndex, r.start));
    result += `<mark class="search-match">${escapeHtml(text.slice(r.start, r.end))}</mark>`;
    lastIndex = r.end;
  }
  result += escapeHtml(text.slice(lastIndex));
  return result;
}

export function highlightSyntaxAndMatches(text, lang, query, caseSensitive, useRegex) {
  if (!text) return '';
  if (text.length > 2000) {
    return highlightMatchInLine(text, query, caseSensitive, useRegex);
  }
  const ranges = getMatchRanges(text, query, caseSensitive, useRegex);
  if (!ranges.length) return highlightCodeLine(text, lang);

  const tokens = tokenizeCodeLine(text, lang);
  let html = '';
  let pos = 0;
  let rangeIdx = 0;

  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    const tStart = pos;
    const tEnd = pos + t.text.length;
    pos = tEnd;

    while (rangeIdx < ranges.length && ranges[rangeIdx].end <= tStart) {
      rangeIdx++;
    }

    let inner = '';
    if (rangeIdx >= ranges.length || ranges[rangeIdx].start >= tEnd) {
      inner = escapeHtml(t.text);
    } else {
      let cur = tStart;
      let rIdx = rangeIdx;
      while (rIdx < ranges.length && ranges[rIdx].start < tEnd) {
        const mStart = Math.max(cur, ranges[rIdx].start);
        const mEnd = Math.min(tEnd, ranges[rIdx].end);
        if (mStart > cur) {
          inner += escapeHtml(text.slice(cur, mStart));
        }
        if (mEnd > mStart) {
          inner += `<mark class="search-match">${escapeHtml(text.slice(mStart, mEnd))}</mark>`;
        }
        cur = mEnd;
        if (ranges[rIdx].end <= tEnd) {
          rIdx++;
        } else {
          break;
        }
      }
      if (cur < tEnd) {
        inner += escapeHtml(text.slice(cur, tEnd));
      }
    }

    if (t.type === 'plain') {
      html += inner;
    } else {
      html += `<span class="syn-${t.type}">${inner}</span>`;
    }
  }

  return html;
}
