export type Route = 'dashboard' | 'history' | 'settings';
/** What the shell shows: one of the routes, or "not found" for any other path. */
export type Page = Route | 'not-found';

const PATHS: Record<Route, string> = { dashboard: '/', history: '/history', settings: '/settings' };

export function currentRoute(): Page {
  const p = location.pathname.replace(/\/+$/, '') || '/';
  return (Object.entries(PATHS).find(([, path]) => path === p)?.[0] as Route) ?? 'not-found';
}

export function navigate(route: Route): void {
  if (currentRoute() === route) return;
  history.pushState({}, '', PATHS[route]);
  window.dispatchEvent(new Event('app:navigate'));
}

export function hrefFor(route: Route): string {
  return PATHS[route];
}
