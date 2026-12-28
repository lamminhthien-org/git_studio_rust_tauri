/**
 * Computes a fuzzy match score for `query` against `text`.
 * Returns `0` when `query` does not match `text`, and a positive number
 * (higher = better match) when it does.
 *
 * @param {string} query
 * @param {string} text
 * @returns {number}
 */
export function fuzzyScore(query, text) {
  const q = String(query ?? '').trim().toLowerCase();
  if (!q) return 1;
  const t = String(text ?? '').toLowerCase();
  if (!t) return 0;

  if (t === q) return 1000;

  let score = 0;
  if (t.startsWith(q)) {
    score += 200;
  } else {
    const subIdx = t.indexOf(q);
    if (subIdx !== -1) {
      score += 100 - Math.min(subIdx, 50);
    }
  }

  let qi = 0;
  let consecutive = 0;
  let lastMatchIdx = -1;

  for (let ti = 0; ti < t.length && qi < q.length; ti++) {
    if (t[ti] === q[qi]) {
      score += 10;

      // Bonus for consecutive character matches
      if (lastMatchIdx === ti - 1) {
        consecutive += 1;
        score += consecutive * 8;
      } else {
        consecutive = 0;
      }

      // Bonus for matching at start or word boundary
      if (ti === 0 || /[\s\-_/.:]/.test(t[ti - 1])) {
        score += 15;
      }

      // Slight preference for earlier matches
      score += Math.max(0, 10 - ti) * 0.5;

      lastMatchIdx = ti;
      qi += 1;
    }
  }

  if (qi < q.length) {
    return 0;
  }

  // Slight preference for tighter (shorter) target strings
  score += Math.max(0, 20 - (t.length - q.length) * 0.25);

  return score;
}

export function scoreCommand(query, cmd) {
  const q = String(query ?? '').trim();
  if (!q) return 1;

  const titleScore = fuzzyScore(q, cmd.title || '');
  const categoryScore = fuzzyScore(q, cmd.category || '') * 0.7;

  let keywordScore = 0;
  if (Array.isArray(cmd.keywords)) {
    for (const kw of cmd.keywords) {
      keywordScore = Math.max(keywordScore, fuzzyScore(q, kw) * 0.85);
    }
  } else if (typeof cmd.keywords === 'string') {
    keywordScore = fuzzyScore(q, cmd.keywords) * 0.85;
  }

  const combined = [
    cmd.category || '',
    cmd.title || '',
    Array.isArray(cmd.keywords) ? cmd.keywords.join(' ') : cmd.keywords || '',
  ]
    .filter(Boolean)
    .join(' ');
  const combinedScore = fuzzyScore(q, combined) * 0.6;

  return Math.max(titleScore, categoryScore, keywordScore, combinedScore);
}

export function filterCommands(allCommands, query) {
  const q = String(query ?? '').trim();
  if (!q) {
    return [...allCommands];
  }

  const scored = [];
  for (let i = 0; i < allCommands.length; i++) {
    const cmd = allCommands[i];
    const score = scoreCommand(q, cmd);
    if (score > 0) {
      scored.push({ cmd, score, index: i });
    }
  }

  scored.sort((a, b) => b.score - a.score || a.index - b.index);
  return scored.map((entry) => entry.cmd);
}
