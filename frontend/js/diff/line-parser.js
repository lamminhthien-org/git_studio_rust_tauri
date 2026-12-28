import { detectLanguage, extractDiffHeaderPath } from '../syntax.js';

export function parseUnifiedDiffLines(lines) {
  const rows = [];
  let oldLine = 0;
  let newLine = 0;
  let inHunk = false;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    if (
      line.startsWith('+++') ||
      line.startsWith('---') ||
      line.startsWith('diff ') ||
      line.startsWith('index ')
    ) {
      if (line.startsWith('diff ')) inHunk = false;
      rows.push({ type: 'meta', text: line, oldNum: null, newNum: null });
      continue;
    }

    if (line.startsWith('@@')) {
      inHunk = true;
      const match = line.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
      if (match) {
        oldLine = parseInt(match[1], 10);
        newLine = parseInt(match[2], 10);
      }
      rows.push({ type: 'hunk', text: line, oldNum: null, newNum: null });
      continue;
    }

    if (line.startsWith('\\')) {
      rows.push({ type: 'meta', text: line, oldNum: null, newNum: null });
      continue;
    }

    if (inHunk) {
      if (line.startsWith('+')) {
        rows.push({ type: 'add', text: line.slice(1), oldNum: null, newNum: newLine++ });
        continue;
      }
      if (line.startsWith('-')) {
        rows.push({ type: 'del', text: line.slice(1), oldNum: oldLine++, newNum: null });
        continue;
      }
      if (line.startsWith(' ')) {
        rows.push({ type: 'ctx', text: line.slice(1), oldNum: oldLine++, newNum: newLine++ });
        continue;
      }
      if (line === '' && i === lines.length - 1) {
        continue;
      }
      rows.push({ type: 'plain', text: line, oldNum: null, newNum: null });
      continue;
    }

    if (line.startsWith('+')) {
      rows.push({ type: 'add', text: line.slice(1), oldNum: null, newNum: null });
    } else if (line.startsWith('-')) {
      rows.push({ type: 'del', text: line.slice(1), oldNum: null, newNum: null });
    } else if (line.startsWith(' ')) {
      rows.push({ type: 'ctx', text: line.slice(1), oldNum: null, newNum: null });
    } else {
      rows.push({ type: 'plain', text: line, oldNum: null, newNum: null });
    }
  }

  return rows;
}

export function resolveLangAtIndex(rows, start, filePath) {
  for (let k = Math.min(start, rows.length) - 1; k >= 0; k--) {
    const p = extractDiffHeaderPath(rows[k].text);
    if (p) return detectLanguage(p);
  }
  return detectLanguage(filePath);
}

export function annotateHunkRows(rows, isSplit, addBottom) {
  let seenHunk = false;
  let lastOldEnd = 0;
  let lastNewEnd = 0;

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    if (row.type === 'meta') {
      if (row.text && row.text.startsWith('diff ')) {
        seenHunk = false;
        lastOldEnd = 0;
        lastNewEnd = 0;
      }
      continue;
    }
    if (row.type === 'hunk') {
      const m = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(row.text || '');
      const oldStart = m ? parseInt(m[1], 10) : 0;
      const newStart = m ? parseInt(m[2], 10) : 0;
      row.hunkMeta = {
        oldStart,
        newStart,
        prevOldEnd: seenHunk ? lastOldEnd : 0,
        prevNewEnd: seenHunk ? lastNewEnd : 0,
        isFirstHunk: !seenHunk,
      };
      seenHunk = true;
      continue;
    }
    if (isSplit) {
      if (row.left && row.left.num != null) lastOldEnd = row.left.num;
      if (row.right && row.right.num != null) lastNewEnd = row.right.num;
    } else {
      if (row.oldNum != null) lastOldEnd = row.oldNum;
      if (row.newNum != null) lastNewEnd = row.newNum;
    }
  }

  if (addBottom && seenHunk && (lastNewEnd > 0 || lastOldEnd > 0)) {
    rows.push({
      type: 'expand-bottom',
      lastOldEnd,
      lastNewEnd,
    });
  }
  return rows;
}

export function parseSplitDiffRows(lines) {
  const rows = [];
  let oldLine = 0;
  let newLine = 0;
  let inHunk = false;
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    if (
      line.startsWith('diff ') ||
      line.startsWith('index ') ||
      line.startsWith('--- ') ||
      line.startsWith('+++ ') ||
      line.startsWith('new file mode ') ||
      line.startsWith('deleted file mode ') ||
      line.startsWith('old mode ') ||
      line.startsWith('new mode ') ||
      line.startsWith('rename from ') ||
      line.startsWith('rename to ') ||
      line.startsWith('copy from ') ||
      line.startsWith('copy to ') ||
      line.startsWith('similarity index ') ||
      line.startsWith('dissimilarity index ') ||
      line.startsWith('Binary files ') ||
      line.startsWith('GIT binary patch')
    ) {
      if (line.startsWith('diff ')) inHunk = false;
      rows.push({ type: 'meta', text: line });
      i++;
      continue;
    }

    if (line.startsWith('@@')) {
      inHunk = true;
      const match = line.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
      if (match) {
        oldLine = parseInt(match[1], 10);
        newLine = parseInt(match[2], 10);
      }
      rows.push({ type: 'hunk', text: line });
      i++;
      continue;
    }

    if (!inHunk) {
      if (line === '' && i === lines.length - 1) {
        i++;
        continue;
      }
      rows.push({ type: 'meta', text: line });
      i++;
      continue;
    }

    if (line.startsWith('\\')) {
      rows.push({ type: 'meta', text: line });
      i++;
      continue;
    }

    if (line.startsWith('-') || line.startsWith('+')) {
      const delLines = [];
      const addLines = [];
      while (i < lines.length && lines[i].startsWith('-')) {
        delLines.push({ num: oldLine++, text: lines[i].slice(1) });
        i++;
      }
      while (i < lines.length && lines[i].startsWith('+')) {
        addLines.push({ num: newLine++, text: lines[i].slice(1) });
        i++;
      }
      const pairCount = Math.max(delLines.length, addLines.length);
      for (let k = 0; k < pairCount; k++) {
        rows.push({
          type: 'change',
          left: delLines[k] ? { num: delLines[k].num, text: delLines[k].text, kind: 'del' } : null,
          right: addLines[k] ? { num: addLines[k].num, text: addLines[k].text, kind: 'add' } : null,
        });
      }
      continue;
    }

    if (line === '' && i === lines.length - 1) {
      i++;
      continue;
    }

    const text = line.startsWith(' ') ? line.slice(1) : line;
    rows.push({
      type: 'context',
      left: { num: oldLine++, text, kind: 'ctx' },
      right: { num: newLine++, text, kind: 'ctx' },
    });
    i++;
  }

  return rows;
}

export function resolveSplitLangAtIndex(rows, start, filePath) {
  for (let k = Math.min(start, rows.length) - 1; k >= 0; k--) {
    if (rows[k].type === 'meta') {
      const p = extractDiffHeaderPath(rows[k].text);
      if (p) return detectLanguage(p);
    }
  }
  return detectLanguage(filePath);
}
