import { escapeHtml } from '../utils.js';
import {
  SYNTAX_LANG_KEYWORDS,
  SYNTAX_HASH_COMMENT_LANGS,
  SYNTAX_DASH_COMMENT_LANGS,
} from './languages.js';
import {
  pushToken,
  tokenizeMarkupLine,
  tokenizeJsonLine,
  tokenizeCssLine,
  tokenizeKeyValueLine,
  tokenizeMarkdownLine,
} from './special-tokenizers.js';

export function tokenizeCodeLine(line, lang = 'generic') {
  if (!line) return [];
  if (lang === 'html' || lang === 'xml') return tokenizeMarkupLine(line);
  if (lang === 'json') return tokenizeJsonLine(line);
  if (lang === 'css') return tokenizeCssLine(line);
  if (lang === 'yaml' || lang === 'toml' || lang === 'ini') return tokenizeKeyValueLine(line, lang, tokenizeCodeLine);
  if (lang === 'markdown') return tokenizeMarkdownLine(line);

  const keywords = SYNTAX_LANG_KEYWORDS[lang] || SYNTAX_LANG_KEYWORDS.generic;
  const isCaseInsensitive = lang === 'sql' || lang === 'dockerfile';
  const hashComments = SYNTAX_HASH_COMMENT_LANGS.has(lang);
  const dashComments = SYNTAX_DASH_COMMENT_LANGS.has(lang);

  const tokens = [];
  let i = 0;
  const len = line.length;

  while (i < len) {
    const ch = line[i];
    const next = line[i + 1];

    // Whitespace
    if (ch === ' ' || ch === '\t') {
      let s = i;
      while (i < len && (line[i] === ' ' || line[i] === '\t')) i++;
      pushToken(tokens, 'plain', line.slice(s, i));
      continue;
    }

    // Line comments: //, #, --
    if (ch === '/' && next === '/') {
      pushToken(tokens, 'comment', line.slice(i));
      break;
    }
    if (ch === '#' && hashComments) {
      pushToken(tokens, 'comment', line.slice(i));
      break;
    }
    if (ch === '-' && next === '-' && dashComments) {
      pushToken(tokens, 'comment', line.slice(i));
      break;
    }

    // Block comment /* ... */
    if (ch === '/' && next === '*') {
      const end = line.indexOf('*/', i + 2);
      const stop = end === -1 ? len : end + 2;
      pushToken(tokens, 'comment', line.slice(i, stop));
      i = stop;
      continue;
    }

    // Preprocessor / macro / attribute (#include, #[derive(...)], @decorator)
    if (ch === '#' && (lang === 'c' || lang === 'cpp' || lang === 'objc' || lang === 'csharp')) {
      const m = line.slice(i).match(/^#[A-Za-z_][A-Za-z0-9_]*/);
      if (m) {
        pushToken(tokens, 'macro', m[0]);
        i += m[0].length;
        continue;
      }
    }
    if (ch === '@' && (lang === 'python' || lang === 'java' || lang === 'typescript' || lang === 'kotlin' || lang === 'swift' || lang === 'dart')) {
      const m = line.slice(i).match(/^@[A-Za-z_][A-Za-z0-9_.]*/);
      if (m) {
        pushToken(tokens, 'macro', m[0]);
        i += m[0].length;
        continue;
      }
    }

    // Strings: "...", '...', `...`
    if (ch === '"' || ch === "'" || ch === '`') {
      // Rust lifetimes like 'a or 'static
      if (ch === "'" && lang === 'rust') {
        const life = line.slice(i).match(/^'[A-Za-z_][A-Za-z0-9_]*/);
        if (life && line[i + life[0].length] !== "'") {
          pushToken(tokens, 'type', life[0]);
          i += life[0].length;
          continue;
        }
      }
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

    // Variables ($var in shell/php/perl)
    if (ch === '$' && (lang === 'shell' || lang === 'php' || lang === 'perl')) {
      const m = line.slice(i).match(/^\$(?:\{[A-Za-z0-9_]+\}|[A-Za-z_][A-Za-z0-9_]*|[0-9@#?*!$])/);
      if (m) {
        pushToken(tokens, 'variable', m[0]);
        i += m[0].length;
        continue;
      }
    }

    // Numbers (hex, binary, octal, float, int)
    if (/[0-9]/.test(ch) && (i === 0 || !/[A-Za-z0-9_$]/.test(line[i - 1]))) {
      const m = line.slice(i).match(/^(?:0[xX][0-9a-fA-F_]+|0[bB][01_]+|0[oO][0-7_]+|\d[\d_]*(?:\.[\d_]+)?(?:[eE][+-]?[\d_]+)?)(?:[uUiIfF]\d*|[lLuUfFdD])?/);
      /* v8 ignore else */
      if (m) {
        pushToken(tokens, 'number', m[0]);
        i += m[0].length;
        continue;
      }
    }

    // Identifiers, keywords, types, functions, macros
    if (/[A-Za-z_$]/.test(ch)) {
      let j = i + 1;
      while (j < len && /[A-Za-z0-9_$]/.test(line[j])) j++;
      const word = line.slice(i, j);
      const lookup = isCaseInsensitive ? word.toUpperCase() : word;

      if (lang === 'rust' && line[j] === '!') {
        pushToken(tokens, 'macro', word + '!');
        i = j + 1;
        continue;
      }
      if (keywords.has(lookup)) {
        pushToken(tokens, 'keyword', word);
      } else if (line[j] === '(') {
        pushToken(tokens, 'function', word);
      } else if (/^[A-Z][A-Za-z0-9_]*$/.test(word) && /[a-z]/.test(word)) {
        pushToken(tokens, 'type', word);
      } else {
        pushToken(tokens, 'plain', word);
      }
      i = j;
      continue;
    }

    // Operators
    if ('=+-*/%<>!&|^~?:'.includes(ch)) {
      pushToken(tokens, 'operator', ch);
      i++;
      continue;
    }

    // Punctuation
    if ('{}[]().,;'.includes(ch)) {
      pushToken(tokens, 'punctuation', ch);
      i++;
      continue;
    }

    pushToken(tokens, 'plain', ch);
    i++;
  }

  return tokens;
}

export function highlightCodeLine(line, lang = 'generic') {
  if (!line) return ' ';
  // Skip expensive tokenization on extremely long minified lines
  if (line.length > 2000) return escapeHtml(line);
  const tokens = tokenizeCodeLine(line, lang);
  let html = '';
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    const escaped = escapeHtml(t.text);
    if (t.type === 'plain') {
      html += escaped;
    } else {
      html += '<span class="syn-' + t.type + '">' + escaped + '</span>';
    }
  }
  /* v8 ignore next */
  return html || ' ';
}
