import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const contracts = (file: string) =>
  fileURLToPath(new URL(`../../packages/contracts/src/${file}`, import.meta.url));

export default defineConfig({
  resolve: {
    alias: [
      // The browser only gets the zod-free entry; DTO types are imported type-only.
      { find: /^@nsc\/contracts\/client$/, replacement: contracts('client.ts') },
    ],
  },
  server: {
    port: 5173,
    proxy: {
      // Same-origin in development too: the browser only ever talks to the BFF.
      '/api': { target: 'http://localhost:8080', changeOrigin: false },
    },
  },
  build: {
    target: 'es2022',
    sourcemap: true,
  },
});
