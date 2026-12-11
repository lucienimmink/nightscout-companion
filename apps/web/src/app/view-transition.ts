/**
 * Runs a DOM update inside a View Transition when the browser supports it and the user has not
 * asked for reduced motion; otherwise just runs the update. `direction` is exposed to CSS as
 * `html[data-nav-direction]` while the transition runs (styles in styles/view-transitions.css):
 * forward/back/none for page changes, `period` for a new period on the dashboard or the history
 * page, where the cards morph and the charts cross-fade on their own instead of the page moving.
 */
export function withViewTransition(
  update: () => Promise<unknown> | void,
  direction: 'forward' | 'back' | 'none' | 'period' = 'none',
): void {
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (reduced || typeof document.startViewTransition !== 'function') {
    void update();
    return;
  }
  const root = document.documentElement;
  root.dataset.navDirection = direction;
  const transition = document.startViewTransition(async () => {
    await update();
  });
  latest = transition;
  void transition.finished.finally(() => {
    // A new transition skips (and so finishes) the one before it: only the latest may clear the
    // direction, or a page change still finishing would take a period change's names away.
    if (latest === transition) {
      delete root.dataset.navDirection;
      latest = null;
    }
  });
}

let latest: ViewTransition | null = null;
