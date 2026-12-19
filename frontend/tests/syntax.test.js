import { describe, it, expect } from 'vitest';
import {
  detectLanguage,
  extractDiffHeaderPath,
  tokenizeCodeLine,
  highlightCodeLine,
} from '../js/syntax.js';

describe('detectLanguage', () => {
  it('returns generic for empty, non-string, whitespace, or /dev/null', () => {
    expect(detectLanguage()).toBe('generic');
    expect(detectLanguage(null)).toBe('generic');
    expect(detectLanguage('')).toBe('generic');
    expect(detectLanguage(123)).toBe('generic');
    expect(detectLanguage('   ')).toBe('generic');
    expect(detectLanguage('/dev/null')).toBe('generic');
  });

  it('detects languages from special filenames', () => {
    expect(detectLanguage('Dockerfile')).toBe('dockerfile');
    expect(detectLanguage('path/to/Makefile')).toBe('makefile');
    expect(detectLanguage('.bashrc')).toBe('shell');
    expect(detectLanguage('.env')).toBe('ini');
    expect(detectLanguage('Gemfile')).toBe('ruby');
  });

  it('detects languages from extensions including Windows paths', () => {
    expect(detectLanguage('src/main.rs')).toBe('rust');
    expect(detectLanguage('src\\app\\index.js')).toBe('javascript');
    expect(detectLanguage('app/page.tsx')).toBe('typescript');
    expect(detectLanguage('scripts/deploy.py')).toBe('python');
    expect(detectLanguage('styles/main.css')).toBe('css');
    expect(detectLanguage('data/config.json')).toBe('json');
    expect(detectLanguage('config.yml')).toBe('yaml');
    expect(detectLanguage('Cargo.toml')).toBe('toml');
    expect(detectLanguage('README.md')).toBe('markdown');
    expect(detectLanguage('index.html')).toBe('html');
    expect(detectLanguage('icon.svg')).toBe('xml');
  });

  it('returns generic for unknown extensions, hidden files without ext, or trailing dot', () => {
    expect(detectLanguage('unknown.xyz')).toBe('generic');
    expect(detectLanguage('noext')).toBe('generic');
    expect(detectLanguage('.hidden')).toBe('generic');
    expect(detectLanguage('trailing.')).toBe('generic');
  });
});

describe('extractDiffHeaderPath', () => {
  it('returns null for empty, non-string, or unrecognized lines', () => {
    expect(extractDiffHeaderPath()).toBeNull();
    expect(extractDiffHeaderPath(null)).toBeNull();
    expect(extractDiffHeaderPath(42)).toBeNull();
    expect(extractDiffHeaderPath('@@ -1,2 +1,2 @@')).toBeNull();
  });

  it('extracts path from diff --git lines', () => {
    expect(extractDiffHeaderPath('diff --git a/src/lib.rs b/src/lib.rs')).toBe('src/lib.rs');
    expect(extractDiffHeaderPath('diff --git "a/my file.js" "b/my file.js"')).toBe('my file.js');
    // Fallback when regex does not match
    expect(extractDiffHeaderPath('diff --git x/foo b/bar.js')).toBe('bar.js');
    expect(extractDiffHeaderPath('diff --git x/foo y/bar.js')).toBe('y/bar.js');
    expect(extractDiffHeaderPath('diff --git x/foo "b/bar.js"')).toBe('bar.js');
    // Too few parts
    expect(extractDiffHeaderPath('diff --git onlyone')).toBeNull();
  });

  it('extracts path from +++ and --- lines', () => {
    expect(extractDiffHeaderPath('+++ b/frontend/styles.css')).toBe('frontend/styles.css');
    expect(extractDiffHeaderPath('+++ frontend/styles.css')).toBe('frontend/styles.css');
    expect(extractDiffHeaderPath('+++ /dev/null')).toBeNull();
    expect(extractDiffHeaderPath('+++   ')).toBeNull();

    expect(extractDiffHeaderPath('--- a/old/file.py')).toBe('old/file.py');
    expect(extractDiffHeaderPath('--- old/file.py')).toBe('old/file.py');
    expect(extractDiffHeaderPath('--- /dev/null')).toBeNull();
    expect(extractDiffHeaderPath('---   ')).toBeNull();
  });
});

describe('tokenizeCodeLine', () => {
  it('returns empty array for empty line', () => {
    expect(tokenizeCodeLine('')).toEqual([]);
    expect(tokenizeCodeLine(null)).toEqual([]);
  });

  it('tokenizes HTML/XML markup lines', () => {
    const tokens = tokenizeCodeLine('<!-- comment --> <div class="a\\"b" id=\'x\' data-v=1><br />text < y</div>', 'html');
    expect(tokens.some((t) => t.type === 'comment' && t.text === '<!-- comment -->')).toBe(true);
    expect(tokens.some((t) => t.type === 'tag' && t.text === 'div')).toBe(true);
    expect(tokens.some((t) => t.type === 'attr' && t.text === 'class')).toBe(true);
    expect(tokens.some((t) => t.type === 'string' && t.text === '"a\\"b"')).toBe(true);
    expect(tokens.some((t) => t.type === 'string' && t.text === "'x'")).toBe(true);
    expect(tokens.some((t) => t.type === 'punctuation' && t.text === '/>')).toBe(true);
    expect(tokens.some((t) => t.type === 'plain' && t.text.includes('text < y'))).toBe(true);

    // Unclosed comment and unclosed string in tag
    const unclosed = tokenizeCodeLine('<!-- unclosed', 'xml');
    expect(unclosed).toEqual([{ type: 'comment', text: '<!-- unclosed' }]);

    const unclosedAttr = tokenizeCodeLine('<span title="unclosed', 'html');
    expect(unclosedAttr.some((t) => t.type === 'string' && t.text === '"unclosed')).toBe(true);
  });

  it('tokenizes JSON lines', () => {
    const tokens = tokenizeCodeLine('  "key" : "v\\"al", "n": -3.14e+2, "b": true, "f": false, "z": null // cmt', 'json');
    expect(tokens.some((t) => t.type === 'property' && t.text === '"key"')).toBe(true);
    expect(tokens.some((t) => t.type === 'string' && t.text === '"v\\"al"')).toBe(true);
    expect(tokens.some((t) => t.type === 'number' && t.text === '-3.14e+2')).toBe(true);
    expect(tokens.some((t) => t.type === 'keyword' && t.text === 'true')).toBe(true);
    expect(tokens.some((t) => t.type === 'keyword' && t.text === 'false')).toBe(true);
    expect(tokens.some((t) => t.type === 'keyword' && t.text === 'null')).toBe(true);
    expect(tokens.some((t) => t.type === 'comment' && t.text === '// cmt')).toBe(true);

    // Unclosed string, punctuation, number after identifier, number at index 0
    const extra = tokenizeCodeLine('123 [a1] "unclosed', 'json');
    expect(extra[0]).toEqual({ type: 'number', text: '123' });
    expect(extra.some((t) => t.type === 'punctuation' && t.text === '[')).toBe(true);
    expect(extra.some((t) => t.type === 'string' && t.text === '"unclosed')).toBe(true);
  });

  it('tokenizes CSS lines', () => {
    const tokens = tokenizeCodeLine(
      '@media /* c */ color: #ff00aa; --gap: 12px; background: url("a\\"b"); content: \'x\'; // end',
      'css',
    );
    expect(tokens.some((t) => t.type === 'keyword' && t.text === '@media')).toBe(true);
    expect(tokens.some((t) => t.type === 'comment' && t.text === '/* c */')).toBe(true);
    expect(tokens.some((t) => t.type === 'property' && t.text === 'color')).toBe(true);
    expect(tokens.some((t) => t.type === 'number' && t.text === '#ff00aa')).toBe(true);
    expect(tokens.some((t) => t.type === 'variable' && t.text === '--gap')).toBe(true);
    expect(tokens.some((t) => t.type === 'number' && t.text === '12px')).toBe(true);
    expect(tokens.some((t) => t.type === 'function' && t.text === 'url')).toBe(true);
    expect(tokens.some((t) => t.type === 'string' && t.text === '"a\\"b"')).toBe(true);
    expect(tokens.some((t) => t.type === 'string' && t.text === "'x'")).toBe(true);
    expect(tokens.some((t) => t.type === 'comment' && t.text === '// end')).toBe(true);

    // Edge cases: unclosed block comment, unclosed string, lone @, #, --, property at index 0, num at index 0, num after ident
    expect(tokenizeCodeLine('/* unclosed', 'css')).toEqual([{ type: 'comment', text: '/* unclosed' }]);
    expect(tokenizeCodeLine('"unclosed', 'css')).toEqual([{ type: 'string', text: '"unclosed' }]);
    const edge = tokenizeCodeLine('10px @ #zz -- h1 { margin: 0 }', 'css');
    expect(edge[0]).toEqual({ type: 'number', text: '10px' });
    expect(edge.some((t) => t.type === 'property' && t.text === 'margin')).toBe(true);
    const propAtZero = tokenizeCodeLine('display: block;', 'css');
    expect(propAtZero[0]).toEqual({ type: 'property', text: 'display' });
  });

  it('tokenizes YAML, TOML, and INI key-value lines', () => {
    expect(tokenizeCodeLine('  # yaml comment', 'yaml')).toEqual([{ type: 'comment', text: '  # yaml comment' }]);
    expect(tokenizeCodeLine('; ini comment', 'ini')).toEqual([{ type: 'comment', text: '; ini comment' }]);
    expect(tokenizeCodeLine('[section]', 'toml')).toEqual([{ type: 'type', text: '[section]' }]);
    expect(tokenizeCodeLine('[section]', 'ini')).toEqual([{ type: 'type', text: '[section]' }]);

    const yamlKv = tokenizeCodeLine('  name: "app"', 'yaml');
    expect(yamlKv[0]).toEqual({ type: 'property', text: '  name' });
    expect(yamlKv[1]).toEqual({ type: 'punctuation', text: ':' });

    const tomlKv = tokenizeCodeLine('version=1', 'toml');
    expect(tomlKv[0]).toEqual({ type: 'property', text: 'version' });

    // Non-matching keyPart and no separator fall back to generic
    const fallback1 = tokenizeCodeLine('a b c = 1', 'ini');
    expect(fallback1.some((t) => t.type === 'number' && t.text === '1')).toBe(true);
    const fallback2 = tokenizeCodeLine('just plain text', 'yaml');
    expect(fallback2.some((t) => t.type === 'plain')).toBe(true);
  });

  it('tokenizes Markdown lines', () => {
    expect(tokenizeCodeLine('## Heading', 'markdown')).toEqual([{ type: 'keyword', text: '## Heading' }]);
    expect(tokenizeCodeLine('```js', 'markdown')).toEqual([{ type: 'comment', text: '```js' }]);
    expect(tokenizeCodeLine('> quote', 'markdown')).toEqual([{ type: 'comment', text: '> quote' }]);
    const inline = tokenizeCodeLine('use `code` and lone `', 'markdown');
    expect(inline).toEqual([
      { type: 'plain', text: 'use ' },
      { type: 'string', text: '`code`' },
      { type: 'plain', text: ' and lone `' },
    ]);
  });

  it('tokenizes general code lines across languages', () => {
    // Rust: lifetimes, char literal, macro, keywords, types, functions, numbers, comments
    const rs = tokenizeCodeLine(
      "pub fn foo<'a>(x: MyType, c: 'a') { println!(\"hi\\n\"); let n = 0xff + 1; /* blk */ // end",
      'rust',
    );
    expect(rs.some((t) => t.type === 'keyword' && t.text === 'pub')).toBe(true);
    expect(rs.some((t) => t.type === 'type' && t.text === "'a")).toBe(true);
    expect(rs.some((t) => t.type === 'type' && t.text === 'MyType')).toBe(true);
    expect(rs.some((t) => t.type === 'string' && t.text === "'a'")).toBe(true);
    expect(rs.some((t) => t.type === 'macro' && t.text === 'println!')).toBe(true);
    expect(rs.some((t) => t.type === 'number' && t.text === '0xff')).toBe(true);
    expect(rs.some((t) => t.type === 'comment' && t.text === '/* blk */')).toBe(true);
    expect(rs.some((t) => t.type === 'comment' && t.text === '// end')).toBe(true);

    // Unclosed block comment & unclosed string
    expect(tokenizeCodeLine('/* unclosed', 'javascript')).toEqual([{ type: 'comment', text: '/* unclosed' }]);
    expect(tokenizeCodeLine('"unclosed', 'javascript')).toEqual([{ type: 'string', text: '"unclosed' }]);

    // C/C++/ObjC/C# preprocessor & lone #
    expect(tokenizeCodeLine('#include <stdio.h> # 123', 'c')[0]).toEqual({ type: 'macro', text: '#include' });
    expect(tokenizeCodeLine('#define X 1', 'cpp')[0]).toEqual({ type: 'macro', text: '#define' });
    expect(tokenizeCodeLine('#import <Foundation/Foundation.h>', 'objc')[0]).toEqual({ type: 'macro', text: '#import' });
    expect(tokenizeCodeLine('#region test', 'csharp')[0]).toEqual({ type: 'macro', text: '#region' });

    // Python/Java/TS/Kotlin/Swift/Dart decorator, lone @, hash comment
    const pyTokens = tokenizeCodeLine('@dec @ # cmt', 'python');
    expect(pyTokens[0]).toEqual({ type: 'macro', text: '@dec' });
    expect(pyTokens[pyTokens.length - 1]).toEqual({ type: 'comment', text: '# cmt' });
    expect(tokenizeCodeLine('@Override', 'java')[0]).toEqual({ type: 'macro', text: '@Override' });
    expect(tokenizeCodeLine('@Component', 'typescript')[0]).toEqual({ type: 'macro', text: '@Component' });
    expect(tokenizeCodeLine('@JvmStatic', 'kotlin')[0]).toEqual({ type: 'macro', text: '@JvmStatic' });
    expect(tokenizeCodeLine('@MainActor', 'swift')[0]).toEqual({ type: 'macro', text: '@MainActor' });
    expect(tokenizeCodeLine('@override', 'dart')[0]).toEqual({ type: 'macro', text: '@override' });

    // SQL case-insensitive keywords and -- comment
    const sqlTokens = tokenizeCodeLine('select * from users -- all', 'sql');
    expect(sqlTokens[0]).toEqual({ type: 'keyword', text: 'select' });
    expect(sqlTokens[sqlTokens.length - 1]).toEqual({ type: 'comment', text: '-- all' });

    // Shell/PHP/Perl variables and lone $
    const shTokens = tokenizeCodeLine('echo $HOME ${USER} $1 $ ', 'shell');
    expect(shTokens.some((t) => t.type === 'variable' && t.text === '$HOME')).toBe(true);
    expect(shTokens.some((t) => t.type === 'variable' && t.text === '${USER}')).toBe(true);
    expect(shTokens.some((t) => t.type === 'variable' && t.text === '$1')).toBe(true);
    expect(tokenizeCodeLine('$foo = 1;', 'php')[0]).toEqual({ type: 'variable', text: '$foo' });
    expect(tokenizeCodeLine('$bar = 2;', 'perl')[0]).toEqual({ type: 'variable', text: '$bar' });

    // Function call token
    expect(tokenizeCodeLine('greet(1)', 'javascript')[0]).toEqual({ type: 'function', text: 'greet' });

    // Unknown language falls back to generic, default lang param, ALL_CAPS plain, operators, punctuation, unknown char
    const unknown = tokenizeCodeLine('42 ALL_CAPS + ; \\', 'nonexistent');
    expect(unknown[0]).toEqual({ type: 'number', text: '42' });
    expect(unknown.some((t) => t.type === 'plain' && t.text.includes('ALL_CAPS'))).toBe(true);
    expect(unknown.some((t) => t.type === 'operator' && t.text === '+')).toBe(true);
    expect(unknown.some((t) => t.type === 'punctuation' && t.text === ';')).toBe(true);
    expect(unknown.some((t) => t.type === 'plain' && t.text.includes('\\'))).toBe(true);

    // Default lang parameter
    expect(tokenizeCodeLine('if (x)')[0]).toEqual({ type: 'keyword', text: 'if' });
  });
});

describe('highlightCodeLine', () => {
  it('returns space for empty line', () => {
    expect(highlightCodeLine('')).toBe(' ');
    expect(highlightCodeLine(null)).toBe(' ');
  });

  it('escapes HTML directly for very long lines (> 2000 chars)', () => {
    const longLine = '<'.repeat(2001);
    expect(highlightCodeLine(longLine)).toBe('&lt;'.repeat(2001));
  });

  it('wraps non-plain tokens in spans and escapes HTML safely', () => {
    const html = highlightCodeLine('if (x < 10) return "ok";');
    expect(html).toContain('<span class="syn-keyword">if</span>');
    expect(html).toContain('<span class="syn-operator">&lt;</span>');
    expect(html).toContain('<span class="syn-number">10</span>');
    expect(html).toContain('<span class="syn-string">&quot;ok&quot;</span>');
  });
});
