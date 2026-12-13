import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    host: '127.0.0.1',
    proxy: {
      '/api': {
        target: process.env.BRAINTAB_API_URL || 'http://localhost:5188',
        changeOrigin: true,
        // The local ASP.NET development certificate is self-signed.
        secure: false,
      },
    },
  },
  test: { environment: 'jsdom', clearMocks: true },
});
