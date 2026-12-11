import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// The dashboard is built to dist/web and served by Fastify.
// In dev, Vite serves it on :5173 and proxies API calls to the server on :3000.
const api = 'http://localhost:3000';

export default defineConfig({
  root: 'src/web',
  plugins: [react()],
  build: { outDir: '../../dist/web', emptyOutDir: true },
  server: { proxy: { '/api': api, '/webhooks': api, '/health': api } },
});
