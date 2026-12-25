// @vitest-environment node
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

it('keeps the Christmas pattern free of pale bands across every repeat', async () => {
  const tile = await loadImage(readFileSync('src/assets/textures/pattern_atlas_christmas.webp'));
  const size = 340; // Match the CSS repeat period.
  const ctx = createCanvas(size, size).getContext('2d');
  ctx.fillStyle = 'white';
  ctx.fillRect(0, 0, size, size);
  ctx.drawImage(tile, 0, 0, size, size);
  const { data } = ctx.getImageData(0, 0, size, size);
  // Count visibly colored pixels, ignoring near-white WebP compression noise.
  const rows = new Uint32Array(size);
  const columns = new Uint32Array(size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 4;
      if (Math.min(data[i], data[i + 1], data[i + 2]) < 225) {
        rows[y]++;
        columns[x]++;
      }
    }
  }

  // The original gutter left four blank CSS pixels. Require at least half
  // the usual coverage in every such strip, including wraparound strips.
  // An offset alone must not hide a seam by moving it inside the tile.
  for (const [axis, counts] of Object.entries({ rows, columns })) {
    const mean = counts.reduce((sum, count) => sum + count, 0) / size;
    const strips = Array.from(counts, (_, i) =>
      (counts[i] + counts[(i + 1) % size] + counts[(i + 2) % size] + counts[(i + 3) % size]) / 4);
    expect.soft(Math.min(...strips) / mean, axis).toBeGreaterThan(0.5);
  }
});
