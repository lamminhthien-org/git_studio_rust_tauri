import { describe, it, expect } from 'vitest';
import { isSafeHttpUrl } from '../js/markdown.js';

describe('isSafeHttpUrl', () => {
  it('accepts http/https URLs and rejects malformed or non-http URLs', () => {
    expect(isSafeHttpUrl('https://example.com')).toBe(true);
    expect(isSafeHttpUrl('http://example.com')).toBe(true);
    expect(isSafeHttpUrl('javascript:alert(1)')).toBe(false);
    expect(isSafeHttpUrl('http://[invalid')).toBe(false);
  });
});
