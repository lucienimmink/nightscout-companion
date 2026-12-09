/* Nightscout Companion service worker: caches the app shell only.
 *
 * - Never handles /api/: glucose data, sessions and the event stream always go to the server.
 *   The last dashboard for offline viewing is kept by the app itself, labelled with its age.
 * - Navigations: network first; the cached shell is the fallback when offline.
 * - /assets/ (content-hashed, immutable): cache first.
 * - Other static files (icons, manifest): stale-while-revalidate.
 */
const CACHE = 'nsc-shell-v1';
const SHELL = '/';

function assetUrls(html) {
  const urls = new Set();
  for (const m of html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)) urls.add(m[1]);
  return [...urls];
}

/** Store a fresh index.html and its assets; drop assets the new index no longer references. */
async function refreshShell(cache, response) {
  const html = await response.clone().text();
  const wanted = assetUrls(html);
  await cache.put(SHELL, response);
  await Promise.all(
    wanted.map(async (url) => {
      if (!(await cache.match(url))) {
        const res = await fetch(url);
        if (res.ok) await cache.put(url, res);
      }
    }),
  );
  const keep = new Set(wanted.map((u) => new URL(u, self.location.origin).href));
  for (const req of await cache.keys()) {
    if (new URL(req.url).pathname.startsWith('/assets/') && !keep.has(req.url)) {
      await cache.delete(req);
    }
  }
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE);
      const res = await fetch(SHELL, { cache: 'no-cache' });
      if (res.ok) await refreshShell(cache, res);
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      for (const key of await caches.keys()) if (key !== CACHE) await caches.delete(key);
      await self.clients.claim();
    })(),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/')) return;

  if (req.mode === 'navigate') {
    event.respondWith(
      (async () => {
        const cache = await caches.open(CACHE);
        try {
          const res = await fetch(req);
          const type = res.headers.get('content-type') ?? '';
          if (res.ok && type.includes('text/html')) {
            event.waitUntil(refreshShell(cache, res.clone()).catch(() => undefined));
          }
          return res;
        } catch (err) {
          const cached = await cache.match(SHELL);
          if (cached) return cached;
          throw err;
        }
      })(),
    );
    return;
  }

  if (url.pathname.startsWith('/assets/')) {
    event.respondWith(
      (async () => {
        const cache = await caches.open(CACHE);
        const cached = await cache.match(req);
        if (cached) return cached;
        const res = await fetch(req);
        if (res.ok) await cache.put(req, res.clone());
        return res;
      })(),
    );
    return;
  }

  event.respondWith(
    (async () => {
      const cache = await caches.open(CACHE);
      const cached = await cache.match(req);
      const network = fetch(req)
        .then(async (res) => {
          if (res.ok) await cache.put(req, res.clone());
          return res;
        })
        .catch(() => undefined);
      if (cached) {
        event.waitUntil(network);
        return cached;
      }
      return (await network) ?? Response.error();
    })(),
  );
});
