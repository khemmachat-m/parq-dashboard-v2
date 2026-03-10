import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { resolve } from 'path';

export default defineConfig({
  // ── GitHub Pages base path ─────────────────────────────────────────────────
  base: '/parq-dashboard-v2/',

  plugins: [react()],

  build: {
    rollupOptions: {
      // Multi-page: Process 1 (upload + report) + Process 2 (interactive dashboard)
      input: {
        main:      resolve(__dirname, 'index.html'),
        dashboard: resolve(__dirname, 'dashboard.html'),
      },
    },
  },
});
