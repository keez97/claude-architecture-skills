import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

// In development each /api prefix is proxied to the service that owns it.
// In production the load balancer does the same routing.
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      '/api/catalog': 'http://localhost:4001',
      '/api/orders': 'http://localhost:4002',
      '/api/inventory': 'http://localhost:4003',
    },
  },
  build: {
    outDir: 'dist',
    sourcemap: true,
  },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
});
