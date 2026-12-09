export type Route = 'dashboard' | 'history' | 'settings';

const PATHS: Record<Route, string> = { dashboard: '/', history: '/history', settings: '/settings' };

export function currentRoute(): Route {
  const p = location.pathname.replace(/\/+$/, '') || '/';
  return (Object.entries(PATHS).find(([, path]) => path === p)?.[0] as Route) ?? 'dashboard';
}

export function navigate(route: Route): void {
  if (currentRoute() === route) return;
  history.pushState({}, '', PATHS[route]);
  window.dispatchEvent(new Event('app:navigate'));
}

export function hrefFor(route: Route): string {
  return PATHS[route];
}
