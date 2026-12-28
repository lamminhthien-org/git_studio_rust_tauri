import { escapeHtml } from './utils.js';

const SYNTAX_EXT_MAP = {
  // JavaScript / TypeScript
  js: 'javascript', mjs: 'javascript', cjs: 'javascript', jsx: 'javascript',
  ts: 'typescript', mts: 'typescript', cts: 'typescript', tsx: 'typescript',
  // Rust
  rs: 'rust',
  // Python
  py: 'python', pyw: 'python', pyi: 'python',
  // Go
  go: 'go',
  // C / C++ / Objective-C
  c: 'c', h: 'c',
  cpp: 'cpp', cc: 'cpp', cxx: 'cpp', hpp: 'cpp', hh: 'cpp', hxx: 'cpp',
  m: 'objc', mm: 'objc',
  // C# / Java / Kotlin / Scala / Swift / Dart
  cs: 'csharp',
  java: 'java',
  kt: 'kotlin', kts: 'kotlin',
  scala: 'scala', sc: 'scala',
  swift: 'swift',
  dart: 'dart',
  // Web / Markup / Styles
  html: 'html', htm: 'html', xhtml: 'html', vue: 'html', svelte: 'html',
  xml: 'xml', svg: 'xml', plist: 'xml', xaml: 'xml', csproj: 'xml',
  css: 'css', scss: 'css', sass: 'css', less: 'css',
  // Data / Config
  json: 'json', jsonc: 'json', json5: 'json',
  yml: 'yaml', yaml: 'yaml',
  toml: 'toml',
  ini: 'ini', cfg: 'ini', conf: 'ini', env: 'ini', properties: 'ini',
  // Scripting / Shell
  sh: 'shell', bash: 'shell', zsh: 'shell', fish: 'shell', ksh: 'shell',
  ps1: 'shell', psm1: 'shell',
  rb: 'ruby', rake: 'ruby', gemspec: 'ruby',
  php: 'php', phtml: 'php',
  pl: 'perl', pm: 'perl',
  lua: 'lua',
  r: 'r',
  ex: 'elixir', exs: 'elixir',
  erl: 'erlang', hrl: 'erlang',
  hs: 'haskell',
  zig: 'zig',
  // Query / Docs / Build
  sql: 'sql',
  graphql: 'graphql', gql: 'graphql',
  md: 'markdown', markdown: 'markdown', mdx: 'markdown',
  dockerfile: 'dockerfile',
  mk: 'makefile',
  tf: 'hcl', hcl: 'hcl',
  proto: 'protobuf',
};

const SYNTAX_FILENAME_MAP = {
  dockerfile: 'dockerfile',
  makefile: 'makefile',
  gnumakefile: 'makefile',
  cmakelists: 'makefile',
  gemfile: 'ruby',
  rakefile: 'ruby',
  podfile: 'ruby',
  vagrantfile: 'ruby',
  jenkinsfile: 'java',
  '.bashrc': 'shell',
  '.zshrc': 'shell',
  '.profile': 'shell',
  '.bash_profile': 'shell',
  '.env': 'ini',
  '.gitignore': 'ini',
  '.gitattributes': 'ini',
  '.editorconfig': 'ini',
};

const SYNTAX_LANG_KEYWORDS = {
  javascript: new Set([
    'async', 'await', 'break', 'case', 'catch', 'class', 'const', 'continue', 'debugger',
    'default', 'delete', 'do', 'else', 'export', 'extends', 'false', 'finally', 'for',
    'from', 'function', 'get', 'if', 'import', 'in', 'instanceof', 'let', 'new', 'null',
    'of', 'return', 'set', 'static', 'super', 'switch', 'this', 'throw', 'true', 'try',
    'typeof', 'undefined', 'var', 'void', 'while', 'with', 'yield',
  ]),
  typescript: new Set([
    'abstract', 'any', 'as', 'asserts', 'async', 'await', 'bigint', 'boolean', 'break',
    'case', 'catch', 'class', 'const', 'continue', 'debugger', 'declare', 'default',
    'delete', 'do', 'else', 'enum', 'export', 'extends', 'false', 'finally', 'for',
    'from', 'function', 'get', 'if', 'implements', 'import', 'in', 'infer', 'instanceof',
    'interface', 'is', 'keyof', 'let', 'module', 'namespace', 'never', 'new', 'null',
    'number', 'object', 'of', 'override', 'private', 'protected', 'public', 'readonly',
    'return', 'satisfies', 'set', 'static', 'string', 'super', 'switch', 'symbol', 'this',
    'throw', 'true', 'try', 'type', 'typeof', 'undefined', 'unique', 'unknown', 'var',
    'void', 'while', 'with', 'yield',
  ]),
  rust: new Set([
    'as', 'async', 'await', 'break', 'const', 'continue', 'crate', 'dyn', 'else', 'enum',
    'extern', 'false', 'fn', 'for', 'if', 'impl', 'in', 'let', 'loop', 'match', 'mod',
    'move', 'mut', 'pub', 'ref', 'return', 'self', 'Self', 'static', 'struct', 'super',
    'trait', 'true', 'type', 'unsafe', 'use', 'where', 'while',
    'bool', 'char', 'f32', 'f64', 'i8', 'i16', 'i32', 'i64', 'i128', 'isize',
    'str', 'u8', 'u16', 'u32', 'u64', 'u128', 'usize', 'Option', 'Result', 'Some', 'None', 'Ok', 'Err',
  ]),
  python: new Set([
    'and', 'as', 'assert', 'async', 'await', 'break', 'class', 'continue', 'def', 'del',
    'elif', 'else', 'except', 'False', 'finally', 'for', 'from', 'global', 'if', 'import',
    'in', 'is', 'lambda', 'None', 'nonlocal', 'not', 'or', 'pass', 'raise', 'return',
    'True', 'try', 'while', 'with', 'yield', 'match', 'case', 'self', 'cls',
  ]),
  go: new Set([
    'break', 'case', 'chan', 'const', 'continue', 'default', 'defer', 'else', 'fallthrough',
    'for', 'func', 'go', 'goto', 'if', 'import', 'interface', 'map', 'package', 'range',
    'return', 'select', 'struct', 'switch', 'type', 'var', 'true', 'false', 'nil', 'iota',
    'bool', 'byte', 'error', 'float32', 'float64', 'int', 'int8', 'int16', 'int32', 'int64',
    'rune', 'string', 'uint', 'uint8', 'uint16', 'uint32', 'uint64', 'uintptr', 'any',
  ]),
  c: new Set([
    'auto', 'break', 'case', 'char', 'const', 'continue', 'default', 'do', 'double', 'else',
    'enum', 'extern', 'float', 'for', 'goto', 'if', 'inline', 'int', 'long', 'register',
    'restrict', 'return', 'short', 'signed', 'sizeof', 'static', 'struct', 'switch',
    'typedef', 'union', 'unsigned', 'void', 'volatile', 'while', 'NULL', 'true', 'false',
    'size_t', 'uint8_t', 'uint16_t', 'uint32_t', 'uint64_t', 'int32_t', 'int64_t', 'bool',
  ]),
  cpp: new Set([
    'alignas', 'alignof', 'auto', 'bool', 'break', 'case', 'catch', 'char', 'class', 'const',
    'constexpr', 'const_cast', 'continue', 'decltype', 'default', 'delete', 'do', 'double',
    'dynamic_cast', 'else', 'enum', 'explicit', 'export', 'extern', 'false', 'final', 'float',
    'for', 'friend', 'goto', 'if', 'inline', 'int', 'long', 'mutable', 'namespace', 'new',
    'noexcept', 'nullptr', 'operator', 'override', 'private', 'protected', 'public', 'return',
    'short', 'signed', 'sizeof', 'static', 'static_assert', 'static_cast', 'struct', 'switch',
    'template', 'this', 'throw', 'true', 'try', 'typedef', 'typeid', 'typename', 'union',
    'unsigned', 'using', 'virtual', 'void', 'volatile', 'while', 'NULL', 'size_t', 'std',
  ]),
  java: new Set([
    'abstract', 'assert', 'boolean', 'break', 'byte', 'case', 'catch', 'char', 'class',
    'const', 'continue', 'default', 'do', 'double', 'else', 'enum', 'extends', 'false',
    'final', 'finally', 'float', 'for', 'if', 'implements', 'import', 'instanceof', 'int',
    'interface', 'long', 'native', 'new', 'null', 'package', 'private', 'protected', 'public',
    'record', 'return', 'sealed', 'short', 'static', 'super', 'switch', 'synchronized',
    'this', 'throw', 'throws', 'transient', 'true', 'try', 'var', 'void', 'volatile', 'while',
  ]),
  kotlin: new Set([
    'abstract', 'actual', 'annotation', 'as', 'break', 'by', 'catch', 'class', 'companion',
    'const', 'constructor', 'continue', 'data', 'do', 'else', 'enum', 'expect', 'false',
    'final', 'finally', 'for', 'fun', 'if', 'import', 'in', 'infix', 'init', 'inline',
    'interface', 'internal', 'is', 'lateinit', 'null', 'object', 'open', 'operator', 'out',
    'override', 'package', 'private', 'protected', 'public', 'reified', 'return', 'sealed',
    'super', 'suspend', 'this', 'throw', 'true', 'try', 'typealias', 'val', 'var', 'when', 'while',
  ]),
  csharp: new Set([
    'abstract', 'as', 'async', 'await', 'base', 'bool', 'break', 'byte', 'case', 'catch',
    'char', 'checked', 'class', 'const', 'continue', 'decimal', 'default', 'delegate', 'do',
    'double', 'else', 'enum', 'event', 'explicit', 'extern', 'false', 'finally', 'fixed',
    'float', 'for', 'foreach', 'goto', 'if', 'implicit', 'in', 'int', 'interface', 'internal',
    'is', 'lock', 'long', 'namespace', 'new', 'null', 'object', 'operator', 'out', 'override',
    'params', 'private', 'protected', 'public', 'readonly', 'record', 'ref', 'return', 'sbyte',
    'sealed', 'short', 'sizeof', 'static', 'string', 'struct', 'switch', 'this', 'throw',
    'true', 'try', 'typeof', 'uint', 'ulong', 'unchecked', 'unsafe', 'ushort', 'using',
    'var', 'virtual', 'void', 'volatile', 'while', 'yield',
  ]),
  swift: new Set([
    'actor', 'as', 'associatedtype', 'async', 'await', 'break', 'case', 'catch', 'class',
    'continue', 'default', 'defer', 'deinit', 'do', 'else', 'enum', 'extension', 'fallthrough',
    'false', 'fileprivate', 'for', 'func', 'guard', 'if', 'import', 'in', 'init', 'inout',
    'internal', 'is', 'let', 'nil', 'open', 'operator', 'override', 'private', 'protocol',
    'public', 'repeat', 'rethrows', 'return', 'self', 'Self', 'some', 'static', 'struct',
    'subscript', 'super', 'switch', 'throw', 'throws', 'true', 'try', 'typealias', 'var', 'where', 'while',
  ]),
  ruby: new Set([
    'alias', 'and', 'begin', 'break', 'case', 'class', 'def', 'defined?', 'do', 'else',
    'elsif', 'end', 'ensure', 'false', 'for', 'if', 'in', 'module', 'next', 'nil', 'not',
    'or', 'redo', 'rescue', 'retry', 'return', 'self', 'super', 'then', 'true', 'undef',
    'unless', 'until', 'when', 'while', 'yield', 'require', 'require_relative', 'include', 'attr_accessor', 'attr_reader',
  ]),
  php: new Set([
    'abstract', 'and', 'array', 'as', 'break', 'callable', 'case', 'catch', 'class', 'clone',
    'const', 'continue', 'declare', 'default', 'do', 'echo', 'else', 'elseif', 'empty',
    'extends', 'false', 'final', 'finally', 'fn', 'for', 'foreach', 'function', 'global',
    'if', 'implements', 'include', 'include_once', 'instanceof', 'interface', 'isset', 'list',
    'match', 'namespace', 'new', 'null', 'or', 'print', 'private', 'protected', 'public',
    'readonly', 'require', 'require_once', 'return', 'static', 'switch', 'throw', 'trait',
    'true', 'try', 'unset', 'use', 'var', 'while', 'yield',
  ]),
  shell: new Set([
    'if', 'then', 'else', 'elif', 'fi', 'case', 'esac', 'for', 'select', 'while', 'until',
    'do', 'done', 'in', 'function', 'time', 'local', 'export', 'readonly', 'return', 'exit',
    'break', 'continue', 'shift', 'unset', 'declare', 'typeset', 'source', 'true', 'false',
    'echo', 'printf', 'cd', 'pwd', 'set', 'eval', 'exec', 'trap',
  ]),
  sql: new Set([
    'SELECT', 'FROM', 'WHERE', 'INSERT', 'INTO', 'VALUES', 'UPDATE', 'SET', 'DELETE', 'CREATE',
    'TABLE', 'ALTER', 'DROP', 'INDEX', 'VIEW', 'JOIN', 'INNER', 'LEFT', 'RIGHT', 'FULL', 'OUTER',
    'ON', 'AS', 'AND', 'OR', 'NOT', 'IN', 'IS', 'NULL', 'LIKE', 'ILIKE', 'BETWEEN', 'EXISTS',
    'GROUP', 'BY', 'HAVING', 'ORDER', 'ASC', 'DESC', 'LIMIT', 'OFFSET', 'UNION', 'ALL', 'DISTINCT',
    'CASE', 'WHEN', 'THEN', 'ELSE', 'END', 'PRIMARY', 'KEY', 'FOREIGN', 'REFERENCES', 'DEFAULT',
    'CONSTRAINT', 'UNIQUE', 'CHECK', 'BEGIN', 'COMMIT', 'ROLLBACK', 'TRANSACTION', 'WITH', 'TRUE', 'FALSE',
  ]),
  dockerfile: new Set([
    'FROM', 'RUN', 'CMD', 'LABEL', 'MAINTAINER', 'EXPOSE', 'ENV', 'ADD', 'COPY', 'ENTRYPOINT',
    'VOLUME', 'USER', 'WORKDIR', 'ARG', 'ONBUILD', 'STOPSIGNAL', 'HEALTHCHECK', 'SHELL', 'AS',
  ]),
  dart: new Set([
    'abstract', 'as', 'assert', 'async', 'await', 'break', 'case', 'catch', 'class', 'const',
    'continue', 'default', 'deferred', 'do', 'dynamic', 'else', 'enum', 'export', 'extends',
    'extension', 'external', 'factory', 'false', 'final', 'finally', 'for', 'get', 'if',
    'implements', 'import', 'in', 'is', 'late', 'library', 'mixin', 'new', 'null', 'on',
    'operator', 'part', 'required', 'rethrow', 'return', 'set', 'show', 'static', 'super',
    'switch', 'sync', 'this', 'throw', 'true', 'try', 'typedef', 'var', 'void', 'while', 'with', 'yield',
  ]),
  lua: new Set([
    'and', 'break', 'do', 'else', 'elseif', 'end', 'false', 'for', 'function', 'goto', 'if',
    'in', 'local', 'nil', 'not', 'or', 'repeat', 'return', 'then', 'true', 'until', 'while',
  ]),
  elixir: new Set([
    'after', 'and', 'catch', 'cond', 'def', 'defdelegate', 'defexception', 'defimpl', 'defmacro',
    'defmodule', 'defp', 'defprotocol', 'defstruct', 'do', 'else', 'end', 'false', 'fn', 'for',
    'if', 'import', 'in', 'nil', 'not', 'or', 'quote', 'raise', 'receive', 'require', 'rescue',
    'true', 'try', 'unless', 'unquote', 'use', 'when', 'with',
  ]),
  zig: new Set([
    'align', 'allowzero', 'and', 'anyframe', 'anytype', 'asm', 'async', 'await', 'break',
    'catch', 'comptime', 'const', 'continue', 'defer', 'else', 'enum', 'errdefer', 'error',
    'export', 'extern', 'false', 'fn', 'for', 'if', 'inline', 'noalias', 'nosuspend', 'null',
    'or', 'orelse', 'packed', 'pub', 'resume', 'return', 'struct', 'suspend', 'switch', 'test',
    'threadlocal', 'true', 'try', 'undefined', 'union', 'unreachable', 'var', 'volatile', 'while',
  ]),
  generic: new Set([
    'if', 'else', 'elif', 'for', 'while', 'do', 'switch', 'case', 'default', 'break', 'continue',
    'return', 'function', 'func', 'fn', 'def', 'class', 'struct', 'enum', 'interface', 'trait',
    'impl', 'type', 'const', 'let', 'var', 'val', 'mut', 'static', 'public', 'private', 'protected',
    'import', 'export', 'from', 'as', 'use', 'package', 'module', 'namespace', 'new', 'delete',
    'try', 'catch', 'finally', 'throw', 'async', 'await', 'yield', 'true', 'false', 'null', 'nil', 'None',
    'and', 'or', 'not', 'in', 'is', 'this', 'self', 'super', 'void',
  ]),
};

const SYNTAX_HASH_COMMENT_LANGS = new Set([
  'python', 'ruby', 'shell', 'yaml', 'toml', 'ini', 'perl', 'r', 'elixir', 'dockerfile', 'makefile', 'hcl', 'graphql',
]);

const SYNTAX_DASH_COMMENT_LANGS = new Set(['sql', 'lua', 'haskell']);

function detectLanguage(filePath) {
  if (!filePath || typeof filePath !== 'string') return 'generic';
  const normalized = filePath.replace(/\\/g, '/').trim();
  if (!normalized || normalized === '/dev/null') return 'generic';
  const base = normalized.slice(normalized.lastIndexOf('/') + 1).toLowerCase();
  if (SYNTAX_FILENAME_MAP[base]) return SYNTAX_FILENAME_MAP[base];
  const dotIdx = base.lastIndexOf('.');
  if (dotIdx > 0 && dotIdx < base.length - 1) {
    const ext = base.slice(dotIdx + 1);
    if (SYNTAX_EXT_MAP[ext]) return SYNTAX_EXT_MAP[ext];
  }
  return 'generic';
}

function extractDiffHeaderPath(line) {
  if (!line || typeof line !== 'string') return null;
  if (line.startsWith('diff --git ')) {
    const m = line.match(/^diff --git (?:a\/|"a\/)(.+?)"? (?:b\/|"b\/)(.+?)"?$/);
    if (m) return m[2];
    const parts = line.split(/\s+/);
    if (parts.length >= 4) {
      const p = parts[3].replace(/^"|"$/g, '');
      return p.startsWith('b/') ? p.slice(2) : p;
    }
  }
  if (line.startsWith('+++ ')) {
    const raw = line.slice(4).trim().replace(/^"|"$/g, '');
    if (raw && raw !== '/dev/null') {
      return raw.startsWith('b/') ? raw.slice(2) : raw;
    }
  }
  if (line.startsWith('--- ')) {
    const raw = line.slice(4).trim().replace(/^"|"$/g, '');
    if (raw && raw !== '/dev/null') {
      return raw.startsWith('a/') ? raw.slice(2) : raw;
    }
  }
  return null;
}

function pushToken(tokens, type, text) {
  /* v8 ignore next */
  if (!text) return;
  if (tokens.length > 0 && tokens[tokens.length - 1].type === type) {
    tokens[tokens.length - 1].text += text;
  } else {
    tokens.push({ type, text });
  }
}

function tokenizeMarkupLine(line) {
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

function tokenizeJsonLine(line) {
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

function tokenizeCssLine(line) {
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

function tokenizeKeyValueLine(line, lang) {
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

function tokenizeMarkdownLine(line) {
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

function tokenizeCodeLine(line, lang = 'generic') {
  if (!line) return [];
  if (lang === 'html' || lang === 'xml') return tokenizeMarkupLine(line);
  if (lang === 'json') return tokenizeJsonLine(line);
  if (lang === 'css') return tokenizeCssLine(line);
  if (lang === 'yaml' || lang === 'toml' || lang === 'ini') return tokenizeKeyValueLine(line, lang);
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

function highlightCodeLine(line, lang = 'generic') {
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

export { detectLanguage, extractDiffHeaderPath, tokenizeCodeLine, highlightCodeLine };
