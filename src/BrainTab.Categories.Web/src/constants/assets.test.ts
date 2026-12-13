// @vitest-environment node
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { AVATAR_OPTIONS, BRAND_LOGO_URL } from './assets';

it('ships a local PNG for the brand and each selectable avatar', () => {
  const avatars = AVATAR_OPTIONS.map(option => option.url);
  expect(new Set(avatars).size).toBe(5);
  const files = [BRAND_LOGO_URL.slice(1), ...avatars.map(url => join('public', url))];
  for (const file of files) {
    const image = readFileSync(file);
    expect(image.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
  }
});
