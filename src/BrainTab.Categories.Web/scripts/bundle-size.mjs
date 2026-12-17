import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';

export function bundleReport(root) {
  const files = readdirSync(root, { recursive: true, withFileTypes: true });
  const rows = ['## Production bundle', '', '| Type | Files | Bytes | Gzip bytes |', '|---|---:|---:|---:|'];
  for (const [type, extension] of [['JavaScript', '.js'], ['CSS', '.css']]) {
    const assets = files.filter(file => file.isFile() && file.name.endsWith(extension));
    if (!assets.length && type === 'JavaScript') throw new Error('No production JavaScript found');
    let raw = 0;
    let compressed = 0;
    for (const file of assets) {
      const bytes = readFileSync(join(file.parentPath, file.name));
      raw += bytes.length;
      compressed += gzipSync(bytes).length;
    }
    rows.push(`| ${type} | ${assets.length} | ${raw} | ${compressed} |`);
  }
  return rows.join('\n');
}

if (import.meta.main) console.log(bundleReport('dist'));
