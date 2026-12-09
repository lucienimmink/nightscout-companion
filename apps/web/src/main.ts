import './styles/tokens.css';
import './state/preferences.ts';
import './app/app-shell.ts';

// The service worker only caches the app shell (never /api/). Development uses Vite's server.
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => undefined);
  });
}
