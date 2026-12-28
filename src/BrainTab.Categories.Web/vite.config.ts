import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { identityMarker, resolveBuildIdentity } from './build-identity.mjs';
import { configDefaults, defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

const apiTarget = process.env.BRAINTAB_API_URL || 'http://localhost:5188';
const webPackage = JSON.parse(readFileSync(resolve(process.cwd(), 'package.json'), 'utf8'));
const manifestPath = resolve(process.cwd(), '../../release-manifest.json');
const releaseManifest = existsSync(manifestPath)
  ? JSON.parse(readFileSync(manifestPath, 'utf8'))
  : { release: process.env.VITE_RELEASE_VERSION || webPackage.version };
const buildInfo = resolveBuildIdentity({ manifest: releaseManifest, frontendVersion: webPackage.version });

export default defineConfig({
  plugins: [{
    name: 'build-info',
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'build-info.json', source: JSON.stringify(buildInfo) });
    },
  }, react(), tailwindcss()],
  define: {
    'import.meta.env.VITE_APP_VERSION': JSON.stringify(buildInfo.frontendVersion),
    'import.meta.env.VITE_RELEASE_VERSION': JSON.stringify(buildInfo.releaseVersion),
    'import.meta.env.VITE_BUILD_REVISION': JSON.stringify(buildInfo.revision),
    'import.meta.env.VITE_BUILD_IDENTITY': JSON.stringify(identityMarker(buildInfo)),
  },
  server: {
    host: '127.0.0.1',
    proxy: {
      '/hubs/game': { target: apiTarget, changeOrigin: true, secure: false, ws: true },
      '/api': {
        target: apiTarget,
        changeOrigin: true,
        // The local ASP.NET development certificate is self-signed.
        secure: false,
      },
    },
  },
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    clearMocks: true,
    exclude: [...configDefaults.exclude, 'e2e/**'],
    coverage: {
      provider: 'v8',
      include: ['src/**/*.{ts,tsx}'],
      exclude: ['**/*.test.{ts,tsx}', '**/*.d.ts'],
      reporter: ['text-summary', 'html', 'json-summary', 'lcovonly'],
    },
  },
});
