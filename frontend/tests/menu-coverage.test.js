import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

describe('menu coverage', () => {
  it('every custom menu id has a handler', () => {
    const root = path.resolve(__dirname, '..', '..');
    const menuDir = path.join(root, 'src-tauri/src/menu');
    const rust = fs.readdirSync(menuDir)
      .filter((name) => name.endsWith('.rs'))
      .map((name) => fs.readFileSync(path.join(menuDir, name), 'utf8'))
      .join('\n');
    const jsDir = path.join(root, 'frontend/js/menu-actions');
    const js = [
      fs.readFileSync(path.join(root, 'frontend/js/menu-actions.js'), 'utf8'),
      ...fs.readdirSync(jsDir)
        .filter((name) => name.endsWith('.js'))
        .map((name) => fs.readFileSync(path.join(jsDir, name), 'utf8')),
    ].join('\n');
    const ids = [...rust.matchAll(/with_id\(\s*"([a-z-]+)"/g)].map((m) => m[1]);
    expect(ids.length).toBeGreaterThan(30);
    const missing = ids.filter((id) => !js.includes(`case '${id}'`));
    expect(missing).toEqual([]);
  });
});
