// @vitest-environment node
import { expect, it } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { gzipSync } from 'node:zlib';
import { bundleReport } from './bundle-size.mjs';

it('reports raw and compressed production JS and CSS, ignoring maps and fonts', () => {
  const root = mkdtempSync(join(tmpdir(), 'categories-bundle-'));
  try {
    expect(() => bundleReport(root)).toThrow(/JavaScript/);
    mkdirSync(join(root, 'assets'));
    writeFileSync(join(root, 'assets/main.js'), 'hello');
    writeFileSync(join(root, 'assets/chunk.js'), 'js');
    writeFileSync(join(root, 'assets/main.css'), 'css');
    writeFileSync(join(root, 'assets/main.js.map'), 'ignored');
    writeFileSync(join(root, 'font.woff2'), 'ignored');
    const report = bundleReport(root);
    expect(report).toContain('| JavaScript | 2 | 7 | ' + (gzipSync('hello').length + gzipSync('js').length) + ' |');
    expect(report).toContain('| CSS | 1 | 3 | ' + gzipSync('css').length + ' |');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
