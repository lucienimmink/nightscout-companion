import {
  CSRF_HEADER,
  type Connection,
  type ConnectionListResponse,
  type ConnectionTestResult,
  type CreateConnectionRequest,
  type CreateDeviceTokenResponse,
  type DeviceTokenListResponse,
  type DashboardResponse,
  type ErrorResponse,
  type HistoryResponse,
  type SeriesResponse,
  type StorageStatsResponse,
  type Passkey,
  type PasskeyListResponse,
  type PreferencesDto,
  type PreferencesResponse,
  type SessionResponse,
  type TestDraftRequest,
  type UpdateConnectionRequest,
  type CreateUserRequest,
  type UpdateUserRequest,
  type User,
  type UserListResponse,
} from '@nsc/contracts/client';
import { errorMessage } from '../i18n/index.ts';

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details: unknown;

  constructor(status: number, body: Partial<ErrorResponse>) {
    const code = body.code ?? 'http_error';
    // Known codes in the user's language; otherwise the server's own (English) message.
    super(errorMessage(code, body.message ?? `Request failed (HTTP ${status})`, status));
    this.status = status;
    this.code = code;
    this.details = body.details;
  }

  /** Field-level validation messages keyed by field path. */
  get fieldErrors(): Record<string, string> {
    const out: Record<string, string> = {};
    if (Array.isArray(this.details)) {
      for (const d of this.details as { path?: string; message?: string }[]) {
        if (d.path && d.message) out[d.path] = d.message;
      }
    }
    return out;
  }
}

let csrfToken: string | null = null;
let onUnauthorized: (() => void) | null = null;

export function setCsrfToken(token: string | null): void {
  csrfToken = token;
}
export function setUnauthorizedHandler(fn: () => void): void {
  onUnauthorized = fn;
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const headers: Record<string, string> = { accept: 'application/json' };
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (method !== 'GET' && csrfToken) headers[CSRF_HEADER] = csrfToken;
  let res: Response;
  try {
    res = await fetch(`/api/v1${path}`, {
      method,
      headers,
      credentials: 'same-origin',
      cache: 'no-store',
      body: body === undefined ? null : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, {
      code: 'network_error',
      message: 'Cannot reach the server. Check your network connection.',
    });
  }
  if (res.status === 204) return undefined as T;
  const data = (await res.json().catch(() => ({}))) as unknown;
  if (!res.ok) {
    if (res.status === 401 && !path.startsWith('/session')) onUnauthorized?.();
    throw new ApiError(res.status, data as Partial<ErrorResponse>);
  }
  return data as T;
}

export const api = {
  session: () => request<SessionResponse>('GET', '/session'),
  setup: (body: { setupToken: string; username: string; password: string }) =>
    request<SessionResponse>('POST', '/session/setup', body),
  login: (body: { username: string; password: string }) =>
    request<SessionResponse>('POST', '/session/login', body),
  logout: () => request<void>('POST', '/session/logout'),
  changePassword: (body: { currentPassword: string; newPassword: string }) =>
    request<void>('POST', '/session/password', body),

  passkeyLoginOptions: () => request<unknown>('POST', '/session/passkey/options'),
  passkeyLogin: (response: unknown) =>
    request<SessionResponse>('POST', '/session/passkey', { response }),
  passkeys: () => request<PasskeyListResponse>('GET', '/passkeys'),
  passkeyOptions: () => request<unknown>('POST', '/passkeys/options'),
  addPasskey: (name: string, response: unknown) =>
    request<Passkey>('POST', '/passkeys', { name, response }),
  deletePasskey: (id: string) => request<void>('DELETE', `/passkeys/${encodeURIComponent(id)}`),

  connections: () => request<ConnectionListResponse>('GET', '/connections'),
  createConnection: (body: CreateConnectionRequest) =>
    request<Connection>('POST', '/connections', body),
  updateConnection: (id: string, body: UpdateConnectionRequest) =>
    request<Connection>('PATCH', `/connections/${encodeURIComponent(id)}`, body),
  deleteConnection: (id: string) =>
    request<void>('DELETE', `/connections/${encodeURIComponent(id)}`),
  activateConnection: (id: string) =>
    request<Connection>('POST', `/connections/${encodeURIComponent(id)}/activate`),
  testConnection: (id: string) =>
    request<ConnectionTestResult>('POST', `/connections/${encodeURIComponent(id)}/test`),
  testDraft: (body: TestDraftRequest) =>
    request<ConnectionTestResult>('POST', '/connections/test', body),

  users: () => request<UserListResponse>('GET', '/users'),
  createUser: (body: CreateUserRequest) => request<User>('POST', '/users', body),
  updateUser: (id: string, body: UpdateUserRequest) =>
    request<User>('PATCH', `/users/${encodeURIComponent(id)}`, body),
  deleteUser: (id: string) => request<void>('DELETE', `/users/${encodeURIComponent(id)}`),

  preferences: () => request<PreferencesResponse>('GET', '/preferences'),
  savePreferences: (body: PreferencesDto) =>
    request<PreferencesResponse>('PUT', '/preferences', body),

  deviceTokens: () => request<DeviceTokenListResponse>('GET', '/device-tokens'),
  createDeviceToken: (name: string) =>
    request<CreateDeviceTokenResponse>('POST', '/device-tokens', { name }),
  deleteDeviceToken: (id: string) =>
    request<void>('DELETE', `/device-tokens/${encodeURIComponent(id)}`),

  dashboard: () => request<DashboardResponse>('GET', '/dashboard'),
  history: (from: Date, to: Date) =>
    request<HistoryResponse>(
      'GET',
      `/glucose/history?from=${encodeURIComponent(from.toISOString())}&to=${encodeURIComponent(to.toISOString())}`,
    ),
  series: (from: Date, to: Date) =>
    request<SeriesResponse>(
      'GET',
      `/glucose/series?from=${encodeURIComponent(from.toISOString())}&to=${encodeURIComponent(to.toISOString())}`,
    ),
  storage: () => request<StorageStatsResponse>('GET', '/storage'),
};
