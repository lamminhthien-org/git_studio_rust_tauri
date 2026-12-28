export function pushToken(tokens, type, text) {
  /* v8 ignore next */
  if (!text) return;
  if (tokens.length > 0 && tokens[tokens.length - 1].type === type) {
    tokens[tokens.length - 1].text += text;
  } else {
    tokens.push({ type, text });
  }
}

export function tokenizeMarkupLine(line) {
  const tokens = [];
  let i = 0;
  const len = line.length;
  while (i < len) {
    if (line.startsWith('<!--', i)) {
      const end = line.indexOf('-->', i + 4);
      const stop = end === -1 ? len : end + 3;
      pushToken(tokens, 'comment', line.slice(i, stop));
      i = stop;
      continue;
    }
    if (line[i] === '<') {
      const tagMatch = line.slice(i).match(/^<\/?([A-Za-z][A-Za-z0-9:._-]*)/);
      if (tagMatch) {
        const prefixLen = line[i + 1] === '/' ? 2 : 1;
        pushToken(tokens, 'punctuation', line.slice(i, i + prefixLen));
        pushToken(tokens, 'tag', tagMatch[1]);
        i += tagMatch[0].length;
        // Parse attributes until '>'
        while (i < len && line[i] !== '>') {
          if (/\s/.test(line[i])) {
            let s = i;
            while (i < len && /\s/.test(line[i])) i++;
            pushToken(tokens, 'plain', line.slice(s, i));
            continue;
          }
          if (line[i] === '/' && line[i + 1] === '>') {
            pushToken(tokens, 'punctuation', '/>');
            i += 2;
            break;
          }
          if (line[i] === '"' || line[i] === "'") {
            const q = line[i];
            let j = i + 1;
            while (j < len && line[j] !== q) {
              if (line[j] === '\\' && j + 1 < len) j += 2;
              else j++;
            }
            const stop = j < len ? j + 1 : len;
            pushToken(tokens, 'string', line.slice(i, stop));
            i = stop;
            continue;
          }
          const attrMatch = line.slice(i).match(/^[A-Za-z_:@][A-Za-z0-9_.:@-]*/);
          if (attrMatch) {
            pushToken(tokens, 'attr', attrMatch[0]);
            i += attrMatch[0].length;
            continue;
          }
          pushToken(tokens, 'punctuation', line[i]);
          i++;
        }
        if (i < len && line[i] === '>') {
          pushToken(tokens, 'punctuation', '>');
          i++;
        }
        continue;
      }
    }
    let start = i;
    i++;
    while (i < len && line[i] !== '<') i++;
    pushToken(tokens, 'plain', line.slice(start, i));
  }
  return tokens;
}

export function tokenizeJsonLine(line) {
  const tokens = [];
  let i = 0;
  const len = line.length;
  while (i < len) {
    const ch = line[i];
    if (ch === '/' && line[i + 1] === '/') {
      pushToken(tokens, 'comment', line.slice(i));
      break;
    }
    if (ch === '"') {
      let j = i + 1;
      while (j < len && line[j] !== '"') {
        if (line[j] === '\\' && j + 1 < len) j += 2;
        else j++;
      }
      const stop = j < len ? j + 1 : len;
      const str = line.slice(i, stop);
      let k = stop;
      while (k < len && (line[k] === ' ' || line[k] === '\t')) k++;
      pushToken(tokens, line[k] === ':' ? 'property' : 'string', str);
      i = stop;
      continue;
    }
    const numMatch = line.slice(i).match(/^-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/);
    if (numMatch && (i === 0 || !/[A-Za-z0-9_]/.test(line[i - 1]))) {
      pushToken(tokens, 'number', numMatch[0]);
      i += numMatch[0].length;
      continue;
    }
    const kwMatch = line.slice(i).match(/^(?:true|false|null)\b/);
    if (kwMatch) {
      pushToken(tokens, 'keyword', kwMatch[0]);
      i += kwMatch[0].length;
      continue;
    }
    if ('{}[]:,'.includes(ch)) {
      pushToken(tokens, 'punctuation', ch);
      i++;
      continue;
    }
    pushToken(tokens, 'plain', ch);
    i++;
  }
  return tokens;
}

export function tokenizeCssLine(line) {
  const tokens = [];
  let i = 0;
  const len = line.length;
  while (i < len) {
    const ch = line[i];
    if (ch === '/' && line[i + 1] === '*') {
      const end = line.indexOf('*/', i + 2);
      const stop = end === -1 ? len : end + 2;
      pushToken(tokens, 'comment', line.slice(i, stop));
      i = stop;
      continue;
    }
    if (ch === '/' && line[i + 1] === '/') {
      pushToken(tokens, 'comment', line.slice(i));
      break;
    }
    if (ch === '"' || ch === "'") {
      let j = i + 1;
      while (j < len && line[j] !== ch) {
        if (line[j] === '\\' && j + 1 < len) j += 2;
        else j++;
      }
      const stop = j < len ? j + 1 : len;
      pushToken(tokens, 'string', line.slice(i, stop));
      i = stop;
      continue;
    }
    if (ch === '@') {
      const atMatch = line.slice(i).match(/^@[A-Za-z-]+/);
      if (atMatch) {
        pushToken(tokens, 'keyword', atMatch[0]);
        i += atMatch[0].length;
        continue;
      }
    }
    if (ch === '#') {
      const hexMatch = line.slice(i).match(/^#[0-9A-Fa-f]{3,8}\b/);
      if (hexMatch) {
        pushToken(tokens, 'number', hexMatch[0]);
        i += hexMatch[0].length;
        continue;
      }
    }
    if (ch === '-' && line[i + 1] === '-') {
      const varMatch = line.slice(i).match(/^--[A-Za-z0-9_-]+/);
      if (varMatch) {
        pushToken(tokens, 'variable', varMatch[0]);
        i += varMatch[0].length;
        continue;
      }
    }
    const numMatch = line.slice(i).match(/^-?\d+(?:\.\d+)?(?:px|rem|em|vh|vw|%|s|ms|deg|fr)?\b/);
    if (numMatch && (i === 0 || !/[A-Za-z0-9_-]/.test(line[i - 1]))) {
      pushToken(tokens, 'number', numMatch[0]);
      i += numMatch[0].length;
      continue;
    }
    const propMatch = line.slice(i).match(/^([A-Za-z-]+)(\s*:)/);
    if (propMatch && (i === 0 || /[\s{;]/.test(line[i - 1]))) {
      pushToken(tokens, 'property', propMatch[1]);
      pushToken(tokens, 'punctuation', propMatch[2]);
      i += propMatch[0].length;
      continue;
    }
    const fnMatch = line.slice(i).match(/^([A-Za-z-]+)(?=\()/);
    if (fnMatch) {
      pushToken(tokens, 'function', fnMatch[1]);
      i += fnMatch[1].length;
      continue;
    }
    if ('{}:;(),'.includes(ch)) {
      pushToken(tokens, 'punctuation', ch);
      i++;
      continue;
    }
    pushToken(tokens, 'plain', ch);
    i++;
  }
  return tokens;
}

export function tokenizeKeyValueLine(line, lang, tokenizeCodeLine) {
  const tokens = [];
  const trimmed = line.trimStart();
  if (trimmed.startsWith('#') || (lang === 'ini' && trimmed.startsWith(';'))) {
    return [{ type: 'comment', text: line }];
  }
  if ((lang === 'toml' || lang === 'ini') && /^\s*\[.*\]\s*$/.test(line)) {
    return [{ type: 'type', text: line }];
  }
  const sep = lang === 'yaml' ? ':' : '=';
  const idx = line.indexOf(sep);
  if (idx > 0) {
    const keyPart = line.slice(0, idx);
    if (/^[\s-]*[A-Za-z0-9_."'-]+$/.test(keyPart)) {
      pushToken(tokens, 'property', keyPart);
      pushToken(tokens, 'punctuation', sep);
      const rest = line.slice(idx + 1);
      const restTokens = tokenizeCodeLine(rest, 'generic');
      for (const t of restTokens) pushToken(tokens, t.type, t.text);
      return tokens;
    }
  }
  return tokenizeCodeLine(line, 'generic');
}

export function tokenizeMarkdownLine(line) {
  const trimmed = line.trimStart();
  if (/^#{1,6}\s/.test(trimmed)) return [{ type: 'keyword', text: line }];
  if (/^```/.test(trimmed)) return [{ type: 'comment', text: line }];
  if (/^>\s?/.test(trimmed)) return [{ type: 'comment', text: line }];
  const tokens = [];
  let i = 0;
  const len = line.length;
  while (i < len) {
    if (line[i] === '`') {
      const end = line.indexOf('`', i + 1);
      if (end !== -1) {
        pushToken(tokens, 'string', line.slice(i, end + 1));
        i = end + 1;
        continue;
      }
    }
    pushToken(tokens, 'plain', line[i]);
    i++;
  }
  return tokens;
}
