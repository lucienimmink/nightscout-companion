/**
 * Updating the installed app. The browser installs a new service worker in the background, but
 * keeps using the old one until every window of the app is closed. This activates the new one
 * at once and reloads.
 */
const TIMEOUT_MS = 60_000;

let reloading = false;
function reload(): void {
  if (reloading) return;
  reloading = true;
  location.reload();
}

/** Other open windows restart too: the files of the version they run are gone. */
export function reloadOnNewVersion(): void {
  // Never fires for a first install: that worker does not take over open pages.
  navigator.serviceWorker?.addEventListener('controllerchange', reload);
}

function reached(worker: ServiceWorker, states: ServiceWorkerState[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('update timed out')), TIMEOUT_MS);
    const check = () => {
      if (states.includes(worker.state)) resolve();
      else if (worker.state === 'redundant') reject(new Error('update failed to install'));
      else return;
      clearTimeout(timer);
      worker.removeEventListener('statechange', check);
    };
    worker.addEventListener('statechange', check);
    check();
  });
}

/**
 * Looks for a new version, and restarts the app with it. Resolves to 'current' when there is
 * none, 'restarting' when the page is about to reload. Rejects when the server is unreachable.
 */
export async function updateApp(): Promise<'current' | 'restarting'> {
  const registration = await navigator.serviceWorker?.getRegistration();
  if (!registration) {
    // No service worker (plain http): a reload always gets the server's version.
    reload();
    return 'restarting';
  }
  await registration.update();
  const worker = registration.installing ?? registration.waiting;
  if (!worker) return 'current';
  await reached(worker, ['installed', 'activating', 'activated']);
  worker.postMessage({ type: 'SKIP_WAITING' });
  await reached(worker, ['activated']);
  reload();
  return 'restarting';
}
