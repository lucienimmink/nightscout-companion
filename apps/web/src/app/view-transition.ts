/**
 * Runs a DOM update inside a View Transition when the browser supports it and the user has not
 * asked for reduced motion; otherwise just runs the update. `direction` is exposed to CSS as
 * `html[data-nav-direction]` while the transition runs (styles in styles/view-transitions.css).
 */
export function withViewTransition(
  update: () => Promise<unknown> | void,
  direction: 'forward' | 'back' | 'none' = 'none',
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
  void transition.finished.finally(() => {
    delete root.dataset.navDirection;
  });
}
