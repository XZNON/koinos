import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defaultClientConditions, defineConfig } from 'vite';

// Dev: the SPA is on 5173 and `/api` is proxied to web on 3000, so the browser Origin is
// http://localhost:5173 and CSRF passes with KOINOS_PUBLIC_URL set to that (S0 ruling 7).
export default defineConfig({
  plugins: [react(), tailwindcss()],
  // `source` makes @koinos/contracts resolve to src/, so no prior build is needed (02).
  resolve: { conditions: ['source', ...defaultClientConditions] },
  server: {
    port: 5173,
    proxy: { '/api': 'http://localhost:3000' },
  },
  build: { outDir: 'dist/standalone', emptyOutDir: true },
});
