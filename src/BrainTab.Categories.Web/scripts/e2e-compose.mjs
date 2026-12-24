import { join, resolve } from 'node:path';

const harness = resolve(import.meta.dirname, '../../..');

// Compose resolves build paths relative to the first file, including nginx_config.
export function composeFiles(application = harness) {
  return ['-f', join(application, 'docker', 'compose.yaml'), '-f', join(harness, 'docker', 'compose.e2e.yaml')];
}
