export const SYNTAX_EXT_MAP = {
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

export const SYNTAX_FILENAME_MAP = {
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

export const SYNTAX_LANG_KEYWORDS = {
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

export const SYNTAX_HASH_COMMENT_LANGS = new Set([
  'python', 'ruby', 'shell', 'yaml', 'toml', 'ini', 'perl', 'r', 'elixir', 'dockerfile', 'makefile', 'hcl', 'graphql',
]);

export const SYNTAX_DASH_COMMENT_LANGS = new Set(['sql', 'lua', 'haskell']);

export function detectLanguage(filePath) {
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

export function extractDiffHeaderPath(line) {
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
