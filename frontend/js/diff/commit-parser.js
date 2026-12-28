export function stripDiffPathPrefix(rawPath) {
  /* v8 ignore next */
  let p = (rawPath || '').trim();
  if (p.startsWith('"') && p.endsWith('"') && p.length >= 2) {
    p = p.slice(1, -1);
  }
  if (p.startsWith('a/') || p.startsWith('b/')) {
    p = p.slice(2);
  }
  return p;
}

export function parseDiffFileSection(lines) {
  const headerLine = lines[0] || '';
  let status = 'M';
  let renameFrom = '';
  let renameTo = '';
  let plusPath = '';
  let minusPath = '';
  let additions = 0;
  let deletions = 0;
  let isBinary = false;
  let inHunk = false;

  for (let i = 1; i < lines.length; i++) {
    const line = lines[i];
    if (!inHunk) {
      if (line.startsWith('@@')) {
        inHunk = true;
        continue;
      }
      if (line.startsWith('new file mode ')) {
        status = 'A';
      } else if (line.startsWith('deleted file mode ')) {
        status = 'D';
      } else if (line.startsWith('rename from ')) {
        status = 'R';
        renameFrom = line.slice('rename from '.length).trim();
      } else if (line.startsWith('rename to ')) {
        status = 'R';
        renameTo = line.slice('rename to '.length).trim();
      } else if (line.startsWith('copy from ')) {
        status = 'C';
        renameFrom = line.slice('copy from '.length).trim();
      } else if (line.startsWith('copy to ')) {
        status = 'C';
        renameTo = line.slice('copy to '.length).trim();
      } else if (line.startsWith('+++ ')) {
        const candidate = line.slice(4).trim();
        if (candidate !== '/dev/null') plusPath = stripDiffPathPrefix(candidate);
      } else if (line.startsWith('--- ')) {
        const candidate = line.slice(4).trim();
        if (candidate !== '/dev/null') minusPath = stripDiffPathPrefix(candidate);
      } else if (line.startsWith('Binary files ') || line.startsWith('GIT binary patch')) {
        isBinary = true;
      }
    } else {
      if (line.startsWith('@@')) continue;
      if (line.startsWith('+')) additions++;
      else if (line.startsWith('-')) deletions++;
    }
  }

  let path = '';
  if (renameFrom && renameTo) {
    path = renameFrom + ' → ' + renameTo;
  } else if (plusPath) {
    path = plusPath;
  } else if (minusPath) {
    path = minusPath;
  } else if (headerLine.startsWith('diff --cc ')) {
    path = headerLine.slice('diff --cc '.length).trim();
  } else if (headerLine.startsWith('diff --combined ')) {
    path = headerLine.slice('diff --combined '.length).trim();
  } else {
    const quotedMatch = headerLine.match(/^diff --git "a\/(.+?)" "b\/(.+?)"$/);
    if (quotedMatch) {
      path = status === 'D' ? quotedMatch[1] : quotedMatch[2];
    } else {
      const simpleMatch = headerLine.match(/^diff --git a\/(.+) b\/(.+)$/);
      if (simpleMatch) {
        path = status === 'D' ? simpleMatch[1] : simpleMatch[2];
      } else {
        path = headerLine.replace(/^diff --git\s+/, '').trim() || 'Unknown file';
      }
    }
  }

  return { path, status, additions, deletions, isBinary, lines };
}

export function parseCommitDiff(diffText) {
  const allLines = diffText.split('\n');
  const preambleLines = [];
  const files = [];
  const diffHeaderRe = /^diff --(?:git|cc|combined)\s+/;
  let cur = null;

  const finalizeCurrent = () => {
    if (!cur) return;
    const sectionLines = cur.lines;
    while (sectionLines.length > 1 && !/\S/.test(sectionLines[sectionLines.length - 1])) {
      sectionLines.pop();
    }
    /* v8 ignore next */
    const headerLine = sectionLines[0] || '';
    let path = '';
    if (cur.renameFrom && cur.renameTo) {
      path = cur.renameFrom + ' → ' + cur.renameTo;
    } else if (cur.plusPath) {
      path = cur.plusPath;
    } else if (cur.minusPath) {
      path = cur.minusPath;
    } else if (headerLine.startsWith('diff --cc ')) {
      path = headerLine.slice('diff --cc '.length).trim();
    } else if (headerLine.startsWith('diff --combined ')) {
      path = headerLine.slice('diff --combined '.length).trim();
    } else {
      const quotedMatch = headerLine.match(/^diff --git "a\/(.+?)" "b\/(.+?)"$/);
      if (quotedMatch) {
        path = cur.status === 'D' ? quotedMatch[1] : quotedMatch[2];
      } else {
        const simpleMatch = headerLine.match(/^diff --git a\/(.+) b\/(.+)$/);
        if (simpleMatch) {
          path = cur.status === 'D' ? simpleMatch[1] : simpleMatch[2];
        } else {
          path = headerLine.replace(/^diff --git\s+/, '').trim() || 'Unknown file';
        }
      }
    }
    files.push({
      path,
      status: cur.status,
      additions: cur.additions,
      deletions: cur.deletions,
      isBinary: cur.isBinary,
      lines: sectionLines,
    });
  };

  for (let i = 0; i < allLines.length; i++) {
    const line = allLines[i];
    if (line.startsWith('diff --') && diffHeaderRe.test(line)) {
      finalizeCurrent();
      cur = {
        status: 'M',
        renameFrom: '',
        renameTo: '',
        plusPath: '',
        minusPath: '',
        additions: 0,
        deletions: 0,
        isBinary: false,
        inHunk: false,
        lines: [line],
      };
    } else if (cur) {
      cur.lines.push(line);
      if (!cur.inHunk) {
        if (line.startsWith('@@')) {
          cur.inHunk = true;
        } else if (line.startsWith('new file mode ')) {
          cur.status = 'A';
        } else if (line.startsWith('deleted file mode ')) {
          cur.status = 'D';
        } else if (line.startsWith('rename from ')) {
          cur.status = 'R';
          cur.renameFrom = line.slice('rename from '.length).trim();
        } else if (line.startsWith('rename to ')) {
          cur.status = 'R';
          cur.renameTo = line.slice('rename to '.length).trim();
        } else if (line.startsWith('copy from ')) {
          cur.status = 'C';
          cur.renameFrom = line.slice('copy from '.length).trim();
        } else if (line.startsWith('copy to ')) {
          cur.status = 'C';
          cur.renameTo = line.slice('copy to '.length).trim();
        } else if (line.startsWith('+++ ')) {
          const candidate = line.slice(4).trim();
          if (candidate !== '/dev/null') cur.plusPath = stripDiffPathPrefix(candidate);
        } else if (line.startsWith('--- ')) {
          const candidate = line.slice(4).trim();
          if (candidate !== '/dev/null') cur.minusPath = stripDiffPathPrefix(candidate);
        } else if (line.startsWith('Binary files ') || line.startsWith('GIT binary patch')) {
          cur.isBinary = true;
        }
      } else {
        if (line.startsWith('@@')) continue;
        if (line.startsWith('+')) cur.additions++;
        else if (line.startsWith('-')) cur.deletions++;
      }
    } else {
      preambleLines.push(line);
    }
  }

  finalizeCurrent();

  while (preambleLines.length && !/\S/.test(preambleLines[preambleLines.length - 1])) {
    preambleLines.pop();
  }

  return { preambleLines, files };
}

export function parseCommitPreamble(preambleLines) {
  let sha = '';
  let authorName = '';
  let authorEmail = '';
  let date = '';
  const msgLines = [];
  let inMsg = false;

  for (const line of preambleLines) {
    if (!inMsg) {
      if (line.startsWith('commit ')) {
        sha = line.slice(7).trim().split(/\s+/)[0];
        continue;
      }
      if (line.startsWith('Author:')) {
        const raw = line.slice(7).trim();
        const match = raw.match(/^(.*?)\s*<([^>]+)>$/);
        if (match) {
          authorName = match[1].trim();
          authorEmail = match[2].trim();
        } else {
          authorName = raw;
        }
        continue;
      }
      if (line.startsWith('Date:')) {
        date = line.slice(5).trim();
        continue;
      }
      if (line === '') {
        inMsg = true;
        continue;
      }
    } else {
      msgLines.push(line.replace(/^ {4}/, ''));
    }
  }

  while (msgLines.length && !msgLines[0].trim()) msgLines.shift();
  /* v8 ignore next */
  while (msgLines.length && !msgLines[msgLines.length - 1].trim()) msgLines.pop();

  const subject = msgLines[0] || '';
  const bodyLines = msgLines.slice(1);
  while (bodyLines.length && !bodyLines[0].trim()) bodyLines.shift();

  return { sha, authorName, authorEmail, date, subject, bodyLines };
}
