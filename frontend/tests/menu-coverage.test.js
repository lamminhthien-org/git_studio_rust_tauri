import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

describe('menu coverage', () => {
  it('every custom menu id has a handler', () => {
    const root = path.resolve(__dirname, '..', '..');
    const rust = fs.readFileSync(path.join(root, 'src-tauri/src/menu.rs'), 'utf8');
    const js = fs.readFileSync(path.join(root, 'frontend/js/menu-actions.js'), 'utf8');
    const ids = [...rust.matchAll(/with_id\(\s*"([a-z-]+)"/g)].map((m) => m[1]);
    expect(ids.length).toBeGreaterThan(30);
    const missing = ids.filter((id) => !js.includes(`case '${id}'`));
    expect(missing).toEqual([]);
  });
});
