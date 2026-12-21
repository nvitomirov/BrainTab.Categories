// @vitest-environment node
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { expect, it } from 'vitest';
import { AVATAR_OPTIONS, BRAND_LOGO_URL } from './assets';

it('ships a local PNG for the brand and each selectable avatar', () => {
  const avatars = AVATAR_OPTIONS.map(option => option.url);
  expect(avatars).toEqual(['fox', 'frog', 'koala', 'panda', 'bear'].map(id => '/assets/' + id + '.png'));
  expect(new Set(avatars).size).toBe(5);
  const files = [BRAND_LOGO_URL.slice(1), ...avatars.map(url => join('public', url))];
  for (const file of files) {
    const image = readFileSync(file);
    expect(image.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
  }
});

it('loads styles and fonts without external requests', () => {
  const html = readFileSync('index.html', 'utf8');
  expect(html).not.toMatch(/<link\b[^>]*href=["'](?:https?:)?\/\//i);
  const css = readFileSync('src/index.css', 'utf8');
  expect(css).toContain('@import "./fonts.css"');
});

it('tiles a local atlas pattern on the shared page frame', () => {
  const html = readFileSync('index.html', 'utf8');
  expect(html).toMatch(/<body\b[^>]*class="[^"]*\batlas-frame\b/);
  const css = readFileSync('src/index.css', 'utf8');
  const frame = css.match(/\.atlas-frame\s*\{([^}]*)\}/)?.[1];
  expect(frame).toContain('background-size: 340px auto');
  expect(frame).toContain('background-repeat: repeat;');
  expect(frame).toContain('background-image: var(--atlas-pattern)');
  const pattern = frame?.match(/--atlas-pattern:\s*url\(['"]?([^'")]+)/)?.[1];
  expect(pattern).toMatch(/^\.\/assets\/textures\/pattern_atlas_(christmas|classic)\.webp$/);
});

it.each(['christmas', 'classic'])('includes the %s atlas pattern as a local WebP', variant => {
  const image = readFileSync('src/assets/textures/pattern_atlas_' + variant + '.webp');
  expect(image.toString('ascii', 0, 4)).toBe('RIFF');
  expect(image.toString('ascii', 8, 12)).toBe('WEBP');
});

it('ships local WOFF2 files for Latin text, extended Latin and Material Symbols', () => {
  const path = 'src/fonts.css';
  const css = readFileSync(path, 'utf8');
  const faces = css.match(/@font-face\s*\{[^}]+\}/g) ?? [];
  for (const family of ['Commissioner', 'Crimson Pro', 'Spline Sans Mono', 'Material Symbols Outlined']) {
    const variants = faces.filter(face => face.includes(family));
    expect(variants.length, family).toBeGreaterThan(0);
    if (family !== 'Material Symbols Outlined') {
      expect(variants.join('')).toContain('U+0000-00FF');
      expect(variants.join('')).toContain('U+0100-');
    }
    for (const face of variants) {
      const file = face.match(/url\(['"]?([^'")]+)/)?.[1];
      expect(file).toMatch(/^\.\/assets\/fonts\/.+\.woff2$/);
      const bytes = readFileSync(join(dirname(path), file!));
      expect(bytes.toString('ascii', 0, 4)).toBe('wOF2');
      expect(bytes.readUInt32BE(8)).toBe(bytes.length);
    }
  }
});
