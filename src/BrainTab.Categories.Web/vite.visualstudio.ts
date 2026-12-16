import { mergeConfig } from 'vite';
import base from './vite.config.ts';

const target = process.env.BRAINTAB_API_URL || 'http://localhost:6302';

export default mergeConfig(base, {
  server: {
    strictPort: true,
    proxy: {
      '/api': { target },
      '/hubs/game': { target, changeOrigin: true, secure: false, ws: true },
    },
  },
});
