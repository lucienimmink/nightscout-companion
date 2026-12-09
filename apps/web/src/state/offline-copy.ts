import type { DashboardResponse } from '@nsc/contracts/client';

/**
 * The last received dashboard, kept on this device so the app can show it while offline,
 * always labelled with its age. Removed on logout, when the session is gone, or when the
 * user turns the preference off. Never contains credentials.
 */
const KEY = 'nsc.offline-copy.v1';

export interface OfflineCopy {
  savedAt: string;
  dashboard: DashboardResponse;
}

export function saveOfflineCopy(dashboard: DashboardResponse): void {
  try {
    localStorage.setItem(KEY, JSON.stringify({ savedAt: new Date().toISOString(), dashboard }));
  } catch {
    /* storage full or unavailable: offline view simply is not available */
  }
}

export function loadOfflineCopy(): OfflineCopy | null {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<OfflineCopy> | null;
    if (
      raw &&
      typeof raw.savedAt === 'string' &&
      Number.isFinite(Date.parse(raw.savedAt)) &&
      raw.dashboard &&
      typeof raw.dashboard === 'object' &&
      raw.dashboard.snapshot &&
      Array.isArray(raw.dashboard.snapshot.history)
    ) {
      return raw as OfflineCopy;
    }
  } catch {
    /* corrupt copy: ignore */
  }
  return null;
}

export function clearOfflineCopy(): void {
  try {
    localStorage.removeItem(KEY);
  } catch {
    /* ignore */
  }
}
