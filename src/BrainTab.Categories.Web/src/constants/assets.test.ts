// @vitest-environment node
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { AVATAR_OPTIONS, BRAND_LOGO_URL } from './assets';

it('ships a local PNG for the brand and each selectable avatar', () => {
  const urls = [BRAND_LOGO_URL, ...AVATAR_OPTIONS.map(option => option.url)];
  expect(new Set(urls).size).toBe(6);
  for (const url of urls) {
    expect(url).toMatch(/^\/assets\/[a-z-]+\.png$/);
    const image = readFileSync(join('public', url));
    expect(image.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
  }
});
