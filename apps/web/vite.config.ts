import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const API = 'http://127.0.0.1:8080';
const apiPaths = [
  '/auth', '/users', '/roles', '/audit', '/modules', '/health', '/storage',
  '/wiki', '/tasks', '/chat', '/products', '/customers', '/stock', '/sales',
];

export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      ...Object.fromEntries(apiPaths.map((p) => [p, { target: API, changeOrigin: true }])),
      '/ws': { target: API, ws: true },
    },
  },
});
