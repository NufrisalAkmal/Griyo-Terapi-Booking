import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  envDir: '../',   // load semua VITE_* dari wa-cs-platform/.env

  // ── DEV ONLY ─────────────────────────────────────────────────────────────────
  // `server` block is ignored on `vite build`. Only active when running `vite`
  // (local dev). Do NOT run `vite` in production — build and serve via nginx.
  server: {
    port: 5173,

    // SECURITY: `host: true` binds to 0.0.0.0 (all interfaces).
    // Safe for local dev inside a trusted network; never expose port 5173 to internet.
    host: true,

    // SECURITY: `allowedHosts: 'all'` skips host-header validation → DNS rebinding risk.
    // Acceptable for dev only. For staging/CI, set to specific hostname instead.
    allowedHosts: [],

    // Dev proxy: mirrors nginx.conf rules so dev and prod behave identically.
    // In production, nginx handles these routes — this block has no effect after build.
    proxy: {
      '/api': { target: 'http://localhost:8000', rewrite: (p) => p.replace(/^\/api/, '') },
      '/ws':  { target: 'ws://localhost:8000',  ws: true },
    },
  },

  // ── PRODUCTION BUILD ─────────────────────────────────────────────────────────
  // Run: npm run build  →  outputs to dist/
  // Then: copy dist/ to /var/www/smta/dashboard/dist and reload nginx.
  build: {
    outDir: 'dist',
    sourcemap: false,   // set true only for staging; leaks source in prod
    chunkSizeWarningLimit: 600,
  },
})
