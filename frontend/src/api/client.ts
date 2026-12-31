import type {
  ActionResponse,
  CheckResponse,
  DevicesResponse,
  HistoryResponse,
  LogsResponse,
  RotateResponse,
  SelectDeviceResponse,
  Settings,
  SettingsResponse,
  StatusResponse,
  TokenInfo,
} from './types';

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  /** Translation key used when the client generated the message itself. */
  readonly fallbackKey?: string;

  constructor(message: string, status = 0, code = 'network_error', fallbackKey?: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.fallbackKey = fallbackKey;
  }
}

interface RequestOptions {
  method?: 'GET' | 'POST' | 'PATCH';
  body?: unknown;
  timeout?: number;
  headers?: Record<string, string>;
}

async function api<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const { method = 'GET', body, timeout = 12_000, headers } = options;
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeout);
  const mergedHeaders = {
    ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
    ...headers,
  };

  try {
    const response = await fetch(path, {
      method,
      cache: 'no-store',
      credentials: 'same-origin',
      headers: Object.keys(mergedHeaders).length ? mergedHeaders : undefined,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: controller.signal,
    });

    const raw = await response.text();
    let payload: unknown = null;
    if (raw) {
      try {
        payload = JSON.parse(raw);
      } catch {
        payload = null;
      }
    }

    if (!response.ok) {
      const errorPayload = payload as { error?: { message?: string; code?: string } } | null;
      const message = errorPayload?.error?.message ?? '';
      throw new ApiError(
        message,
        response.status,
        errorPayload?.error?.code ?? 'http_error',
        'errors.requestFailed',
      );
    }
    if (payload === null) {
      throw new ApiError('', response.status, 'invalid_json', 'errors.invalidJson');
    }
    return payload as T;
  } catch (error) {
    if (error instanceof ApiError) throw error;
    if (error instanceof DOMException && error.name === 'AbortError') {
      throw new ApiError('', 0, 'timeout', 'errors.timeout');
    }
    throw new ApiError('', 0, 'network_error', 'errors.network');
  } finally {
    window.clearTimeout(timer);
  }
}

export const dashboardApi = {
  status: () => api<StatusResponse>('/api/status'),
  logs: (after = 0, limit = 500) =>
    api<LogsResponse>(`/api/logs?after=${encodeURIComponent(after)}&limit=${limit}`),
  history: () => api<HistoryResponse>('/api/history'),
  settings: () => api<SettingsResponse>('/api/settings'),
  token: () => api<TokenInfo>('/api/token', { timeout: 8_000 }),
  regenerateToken: () =>
    api<{ ok: true; token: string }>('/api/token/regenerate', {
      method: 'POST',
      body: {},
      timeout: 10_000,
    }),
  rotate: (token: string) =>
    api<RotateResponse>(`/api/rotate?wait=0&token=${encodeURIComponent(token)}`, {
      timeout: 15_000,
    }),
  check: () =>
    api<CheckResponse>('/api/check', { method: 'POST', body: {}, timeout: 25_000 }),
  saveSettings: (patch: Partial<Settings>) =>
    api<ActionResponse>('/api/settings', { method: 'PATCH', body: patch, timeout: 15_000 }),
  clearHistory: () => api<ActionResponse>('/api/history/clear', { method: 'POST', body: {} }),
  clearLogs: () => api<ActionResponse>('/api/logs/clear', { method: 'POST', body: {} }),
  resetUsage: () => api<ActionResponse>('/api/usage/reset', { method: 'POST', body: {} }),
  reconnect: () => api<ActionResponse>('/api/device/reconnect', { method: 'POST', body: {} }),
  devices: () => api<DevicesResponse>('/api/devices', { timeout: 8_000 }),
  selectDevice: (serial: string | null) =>
    api<SelectDeviceResponse>('/api/device/select', {
      method: 'POST',
      body: { serial },
      timeout: 15_000,
    }),
  setDeviceCharging: (enabled: boolean) =>
    api<{ ok: true; battery?: import('./types').BatteryInfo }>('/api/device/battery/charge', {
      method: 'POST',
      body: { enabled },
      timeout: 10_000,
    }),
  restartProxy: () => api<ActionResponse>('/api/proxy/restart', { method: 'POST', body: {} }),
};
