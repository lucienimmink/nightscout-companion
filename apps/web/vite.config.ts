import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

const contracts = (file: string) =>
  fileURLToPath(new URL(`../../packages/contracts/src/${file}`, import.meta.url));

export default defineConfig({
  plugins: [
    VitePWA({
      // Updates install silently and take over once every window of the app is closed, or at
      // once from Settings → About (lib/app-update.ts).
      registerType: 'autoUpdate',
      // External registerSW.js instead of an inline script: the CSP forbids inline scripts.
      injectRegister: 'script-defer',
      includeAssets: ['favicon.svg', 'icons/apple-touch-icon.png'],
      manifest: {
        // Short on purpose: an installed app's window and taskbar title is "<name> - <value>",
        // and a long name pushes the glucose value out of the taskbar button.
        name: 'Companion',
        short_name: 'Companion',
        description: 'Read-only view on Nightscout glucose data.',
        id: '/',
        start_url: '/',
        scope: '/',
        display: 'standalone',
        background_color: '#fafafb',
        theme_color: '#ffffff',
        icons: [
          {
            src: '/icons/icon-192.png',
            sizes: '192x192',
            type: 'image/png',
            purpose: 'any',
          },
          {
            src: '/icons/icon-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'any',
          },
          {
            src: '/icons/maskable-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
          {
            src: '/icons/icon.svg',
            sizes: 'any',
            type: 'image/svg+xml',
            purpose: 'any',
          },
        ],
      },
      workbox: {
        // Only the app shell is precached. API responses (glucose data, sessions, the event
        // stream) are never cached by the service worker; the app keeps its own, clearly
        // labelled offline copy of the last dashboard instead.
        globPatterns: ['**/*.{js,css,html,svg,png,webmanifest}'],
        navigateFallback: '/index.html',
        navigateFallbackDenylist: [/^\/api\//],
        runtimeCaching: [],
        cleanupOutdatedCaches: true,
      },
    }),
  ],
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
