import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// In development the API runs on :3000; the console origin (http://localhost:5173) must be
// configured as SBG_PUBLIC_URL so OIDC redirects and the CSRF Origin check line up.
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    strictPort: true,
    proxy: { '/api': { target: 'http://localhost:3000', changeOrigin: false } },
  },
  // Same CSP as infra/Caddyfile, so `vite preview` shows CSP violations before deployment.
  preview: {
    port: 4173,
    strictPort: true,
    headers: {
      'Content-Security-Policy': "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'; form-action 'self'",
    },
  },
  build: {
    outDir: 'dist',
    sourcemap: false,
    // No inline scripts/styles: the production CSP is default-src 'self'.
    assetsInlineLimit: 0,
    modulePreload: { polyfill: false },
  },
});
