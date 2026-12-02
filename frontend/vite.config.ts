import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Dev server only. In Docker, nginx.conf does the same routing.
// /hls/* -> hls-server, /api/* -> core-backend, with the prefix stripped.
const HLS_SERVER_URL = process.env.HLS_SERVER_URL ?? 'http://localhost:8082';
const CORE_BACKEND_URL = process.env.CORE_BACKEND_URL ?? 'http://localhost:8080';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      '/hls': { target: HLS_SERVER_URL, changeOrigin: true, rewrite: (p) => p.replace(/^\/hls/, '') },
      '/api': { target: CORE_BACKEND_URL, changeOrigin: true, rewrite: (p) => p.replace(/^\/api/, '') },
    },
  },
});
