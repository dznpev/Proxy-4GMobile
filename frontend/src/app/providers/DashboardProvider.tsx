import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useLocation } from 'react-router-dom';
import { dashboardApi, ApiError } from '../../api/client';
import type {
  ActionResponse,
  AdbDeviceInfo,
  HistoryItem,
  LogItem,
  RotateResponse,
  RotationInfo,
  Settings,
  StatusResponse,
  Tone,
} from '../../api/types';
import { DEFAULT_SETTINGS, MAX_LOGS, POLL_HIDDEN_MS, POLL_VISIBLE_MS } from '../../lib/constants';
import { delay, errorMessage } from '../../lib/errors';
import { formatLatency } from '../../lib/format';
import { useConfirm } from './ConfirmProvider';
import { useI18n } from './I18nProvider';
import { useToast } from './ToastProvider';

type ConnectionState = 'loading' | 'online' | 'offline';

export interface RotationTrace {
  id: string | null;
  lastStep: string | null;
}

export interface StatusSummary {
  tone: Tone;
  label: string;
}

/** Structured service error so the banner can re-translate on language switch. */
export interface ServiceError {
  key?: string;
  status?: number;
  message?: string;
}

export type TokenError = 'loopback' | 'unavailable' | null;

interface DashboardContextValue {
  status: StatusResponse | null;
  connection: ConnectionState;
  statusError: ServiceError | null;
  now: number;
  logs: LogItem[];
  logsLoaded: boolean;
  logsLoading: boolean;
  logsFailed: boolean;
  history: HistoryItem[];
  historyLoaded: boolean;
  historyLoading: boolean;
  historyFailed: boolean;
  reloadLogs: () => Promise<void>;
  reloadHistory: () => Promise<void>;
  settings: Settings | null;
  rotationTrace: RotationTrace;
  refreshing: boolean;
  rotatePending: boolean;
  checking: boolean;
  reconnecting: boolean;
  restarting: boolean;
  togglingCharging: boolean;
  clearingHistory: boolean;
  clearingLogs: boolean;
  resettingUsage: boolean;
  autoPending: boolean;
  devices: AdbDeviceInfo[];
  selectedSerial: string;
  activeSerial: string | null;
  devicesLocked: boolean;
  selectingDevice: boolean;
  token: string | null;
  tokenAvailable: boolean;
  tokenLoading: boolean;
  tokenError: TokenError;
  refreshDevices: () => Promise<void>;
  selectDevice: (serial: string | null) => Promise<void>;
  refreshAll: (options?: { spinner?: boolean }) => Promise<void>;
  startRotation: () => Promise<void>;
  checkConnection: () => Promise<void>;
  reconnectDevice: () => Promise<void>;
  setDeviceCharging: (enabled: boolean) => Promise<void>;
  restartProxy: () => Promise<void>;
  clearHistory: () => Promise<void>;
  clearLogs: () => Promise<void>;
  resetUsage: () => Promise<void>;
  toggleAutoRotate: (next: boolean) => Promise<void>;
  saveSettings: (patch: Partial<Settings>) => Promise<ActionResponse>;
  refreshToken: () => Promise<boolean>;
  regenerateToken: () => Promise<boolean>;
}

const DashboardContext = createContext<DashboardContextValue | null>(null);

export function DashboardProvider({ children }: { children: ReactNode }) {
  const { showToast } = useToast();
  const { confirmAction } = useConfirm();
  const { t } = useI18n();
  const location = useLocation();
  const route = location.pathname.replace(/^\//, '') || 'overview';

  const [status, setStatus] = useState<StatusResponse | null>(null);
  const [connection, setConnection] = useState<ConnectionState>('loading');
  const [statusError, setStatusError] = useState<ServiceError | null>(null);
  const [logs, setLogs] = useState<LogItem[]>([]);
  const [logsLoaded, setLogsLoaded] = useState(false);
  const [logsLoading, setLogsLoading] = useState(false);
  const [logsFailed, setLogsFailed] = useState(false);
  const [history, setHistory] = useState<HistoryItem[]>([]);
  const [historyLoaded, setHistoryLoaded] = useState(false);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyFailed, setHistoryFailed] = useState(false);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [rotationTrace, setRotationTrace] = useState<RotationTrace>({
    id: null,
    lastStep: null,
  });
  const [refreshing, setRefreshing] = useState(false);
  const [rotatePending, setRotatePending] = useState(false);
  const [checking, setChecking] = useState(false);
  const [reconnecting, setReconnecting] = useState(false);
  const [restarting, setRestarting] = useState(false);
  const [togglingCharging, setTogglingCharging] = useState(false);
  const [clearingHistory, setClearingHistory] = useState(false);
  const [clearingLogs, setClearingLogs] = useState(false);
  const [resettingUsage, setResettingUsage] = useState(false);
  const [autoPending, setAutoPending] = useState(false);
  const [devices, setDevices] = useState<AdbDeviceInfo[]>([]);
  const [selectedSerial, setSelectedSerial] = useState('');
  const [activeSerial, setActiveSerial] = useState<string | null>(null);
  const [devicesLocked, setDevicesLocked] = useState(false);
  const [selectingDevice, setSelectingDevice] = useState(false);
  const [token, setToken] = useState<string | null>(null);
  const [tokenAvailable, setTokenAvailable] = useState(false);
  const [tokenLoading, setTokenLoading] = useState(true);
  const [tokenError, setTokenError] = useState<TokenError>(null);

  const clockOffsetRef = useRef(0);
  const statusRef = useRef<StatusResponse | null>(null);
  const settingsRef = useRef<Settings | null>(null);
  const logsRef = useRef<LogItem[]>([]);
  const historyRef = useRef<HistoryItem[]>([]);
  const logLastIdRef = useRef(0);
  const statusPromiseRef = useRef<Promise<boolean> | null>(null);
  const logsPromiseRef = useRef<Promise<boolean> | null>(null);
  const statusErrorRef = useRef<ServiceError | null>(null);
  const routeRef = useRef(route);
  const previousRouteRef = useRef<string | null>(null);
  const statusCountRef = useRef(0);
  const rotationIdRef = useRef<string | null>(null);
  const rotationStatusRef = useRef<string | null>(null);
  const rotationWasRunningRef = useRef(false);
  const rotatePendingRef = useRef(false);
  const autoPendingRef = useRef(false);
  const tokenRef = useRef<string | null>(null);
  const demoToastShownRef = useRef(false);
  const initialisedRef = useRef(false);
  const logsLoadedRef = useRef(false);
  const historyLoadedRef = useRef(false);

  useEffect(() => {
    statusRef.current = status;
  }, [status]);

  useEffect(() => {
    settingsRef.current = settings;
  }, [settings]);

  useEffect(() => {
    logsRef.current = logs;
  }, [logs]);

  useEffect(() => {
    historyRef.current = history;
  }, [history]);

  useEffect(() => {
    routeRef.current = route;
  }, [route]);

  useEffect(() => {
    logsLoadedRef.current = logsLoaded;
  }, [logsLoaded]);

  useEffect(() => {
    historyLoadedRef.current = historyLoaded;
  }, [historyLoaded]);

  const loadLogs = useCallback(
    async ({ reset = false, silent = false }: { reset?: boolean; silent?: boolean } = {}) => {
      if (logsPromiseRef.current) return logsPromiseRef.current;
      const after = reset ? 0 : logLastIdRef.current;
      const initial = !logsLoadedRef.current;
      if (initial) {
        setLogsLoading(true);
        setLogsFailed(false);
      }

      const promise = (async () => {
        try {
          const payload = await dashboardApi.logs(after, MAX_LOGS);
          const items = Array.isArray(payload.items) ? payload.items : [];

          if (reset) {
            const next = items.slice(-MAX_LOGS);
            logsRef.current = next;
            setLogs(next);
            logLastIdRef.current = Number(payload.last_id) || 0;
          } else {
            const known = new Set(logsRef.current.map((item) => item.id));
            const merged = [...logsRef.current];
            items.forEach((item) => {
              if (!known.has(item.id)) merged.push(item);
            });
            merged.sort((a, b) => Number(a.id) - Number(b.id));
            const next = merged.slice(-MAX_LOGS);
            logsRef.current = next;
            setLogs(next);
            logLastIdRef.current = Math.max(
              logLastIdRef.current,
              Number(payload.last_id) || 0,
            );
          }

          logsLoadedRef.current = true;
          setLogsLoaded(true);
          setLogsFailed(false);
          setLogsLoading(false);
          return true;
        } catch (error) {
          // The initial load renders an inline error with Retry; later
          // background refreshes keep stale rows and only toast on failure.
          if (!silent && logsLoadedRef.current) {
            showToast(
              'error',
              t('toasts.logsLoadFailed.title'),
              errorMessage(error, t('errors.generic'), t),
            );
          }
          if (!logsLoadedRef.current) setLogsFailed(true);
          setLogsLoading(false);
          return false;
        } finally {
          logsPromiseRef.current = null;
        }
      })();

      logsPromiseRef.current = promise;
      return promise;
    },
    [showToast, t],
  );

  const loadHistory = useCallback(
    async ({ silent = false }: { silent?: boolean } = {}) => {
      const initial = !historyLoadedRef.current;
      if (initial) {
        setHistoryLoading(true);
        setHistoryFailed(false);
      }
      try {
        const payload = await dashboardApi.history();
        const next = Array.isArray(payload.items) ? payload.items : [];
        historyRef.current = next;
        setHistory(next);
        historyLoadedRef.current = true;
        setHistoryLoaded(true);
        setHistoryFailed(false);
        return true;
      } catch (error) {
        if (!silent && historyLoadedRef.current) {
          showToast(
            'error',
            t('toasts.historyLoadFailed.title'),
            errorMessage(error, t('errors.generic'), t),
          );
        }
        if (!historyLoadedRef.current) setHistoryFailed(true);
        return false;
      } finally {
        if (initial) setHistoryLoading(false);
      }
    },
    [showToast, t],
  );

  const reloadLogs = useCallback(async () => {
    logsLoadedRef.current = false;
    logLastIdRef.current = 0;
    logsRef.current = [];
    setLogs([]);
    setLogsLoaded(false);
    await loadLogs({ reset: true });
  }, [loadLogs]);

  const reloadHistory = useCallback(async () => {
    historyLoadedRef.current = false;
    await loadHistory();
  }, [loadHistory]);

  const loadSettings = useCallback(
    async ({ silent = false }: { silent?: boolean } = {}) => {
      try {
        const payload = await dashboardApi.settings();
        if (payload.settings) {
          settingsRef.current = payload.settings;
          setSettings(payload.settings);
        }
        return true;
      } catch (error) {
        if (!silent) {
          showToast(
            'error',
            t('toasts.settingsLoadFailed.title'),
            errorMessage(error, t('errors.generic'), t),
          );
        }
        return false;
      }
    },
    [showToast, t],
  );

  const loadDevices = useCallback(
    async ({ silent = false }: { silent?: boolean } = {}) => {
      try {
        const payload = await dashboardApi.devices();
        setDevices(Array.isArray(payload.items) ? payload.items : []);
        setSelectedSerial(payload.selected_serial || '');
        setActiveSerial(payload.active_serial ?? null);
        setDevicesLocked(Boolean(payload.locked));
        return true;
      } catch (error) {
        if (!silent) {
          showToast(
            'error',
            t('device.selection.failedToast'),
            errorMessage(error, t('errors.generic'), t),
          );
        }
        return false;
      }
    },
    [showToast, t],
  );

  const watchRotation = useCallback(
    (rotation: RotationInfo) => {
      statusCountRef.current += 1;
      if (!rotation?.id) return;

      const previousId = rotationIdRef.current;
      const previousStatus = rotationStatusRef.current;
      const wasRunning = rotationWasRunningRef.current;

      rotationIdRef.current = rotation.id;
      rotationStatusRef.current = rotation.status;

      if (rotation.running) {
        rotationWasRunningRef.current = true;
        setRotationTrace({ id: rotation.id, lastStep: rotation.step });
        if (rotatePendingRef.current) {
          rotatePendingRef.current = false;
          setRotatePending(false);
        }
        return;
      }

      if (statusCountRef.current <= 1) {
        rotationWasRunningRef.current = false;
        return;
      }

      const finished = rotation.status === 'success' || rotation.status === 'failed';
      const isNewJob = previousId !== rotation.id;
      const changedToFinished = previousStatus !== rotation.status && finished;
      const shouldAnnounce =
        finished && (wasRunning || isNewJob || changedToFinished || rotatePendingRef.current);

      rotationWasRunningRef.current = false;
      if (finished) {
        rotatePendingRef.current = false;
        setRotatePending(false);
      }

      if (!shouldAnnounce) return;

      if (rotation.status === 'success') {
        const changed = rotation.changed;
        showToast(
          'success',
          changed === false
            ? t('toasts.rotationComplete.title')
            : t('toasts.rotationSuccess.title'),
          rotation.message || t('toasts.rotationSuccess.message', { ip: rotation.new_ip || '—' }),
          7000,
        );
      } else {
        showToast(
          'error',
          t('toasts.rotationFailed.title'),
          rotation.message || t('toasts.rotationFailed.message'),
          8000,
        );
      }
      void loadHistory({ silent: true });
    },
    [loadHistory, showToast, t],
  );

  const handleServiceDown = useCallback((error: unknown) => {
    // Keep known client errors as a key so the banner re-translates when the
    // language changes; server-supplied messages are already localized.
    const next: ServiceError =
      error instanceof ApiError && !error.message && error.fallbackKey
        ? { key: error.fallbackKey, status: error.status }
        : { message: errorMessage(error, t('errors.serviceUnreachable'), t) };
    statusErrorRef.current = next;
    setStatusError(next);
    setConnection('offline');
  }, [t]);

  const applyStatus = useCallback(
    (payload: StatusResponse) => {
      statusRef.current = payload;
      setStatus(payload);
      setConnection('online');
      statusErrorRef.current = null;
      setStatusError(null);

      if (Number.isFinite(Number(payload?.server_time))) {
        clockOffsetRef.current = Number(payload.server_time) - Date.now() / 1000;
      }

      if (payload.settings) {
        settingsRef.current = payload.settings;
        setSettings(payload.settings);
      }

      watchRotation(payload.rotation);

      if (payload.app?.demo && !demoToastShownRef.current) {
        demoToastShownRef.current = true;
        showToast(
          'info',
          t('toasts.demoMode.title'),
          t('toasts.demoMode.message'),
          8000,
        );
      }
    },
    [showToast, t, watchRotation],
  );

  const loadStatus = useCallback(async () => {
    if (statusPromiseRef.current) return statusPromiseRef.current;

    const promise = (async () => {
      try {
        const payload = await dashboardApi.status();
        applyStatus(payload);
        return true;
      } catch (error) {
        handleServiceDown(error);
        return false;
      } finally {
        statusPromiseRef.current = null;
      }
    })();

    statusPromiseRef.current = promise;
    return promise;
  }, [applyStatus, handleServiceDown]);

  const refreshToken = useCallback(async (): Promise<boolean> => {
    setTokenLoading(true);
    try {
      const payload = await dashboardApi.token();
      tokenRef.current = payload.token;
      setToken(payload.token);
      setTokenAvailable(true);
      setTokenError(null);
      return true;
    } catch (error) {
      tokenRef.current = null;
      setToken(null);
      setTokenAvailable(false);
      // 403 means this browser is not on the loopback interface; anything
      // else (timeout, offline, 5xx) is transient and worth a Retry.
      const status = error instanceof ApiError ? error.status : 0;
      setTokenError(status === 403 ? 'loopback' : 'unavailable');
      return false;
    } finally {
      setTokenLoading(false);
    }
  }, []);

  const refreshAll = useCallback(
    async ({ spinner = false }: { spinner?: boolean } = {}) => {
      if (spinner) setRefreshing(true);
      try {
        const ok = await loadStatus();
        const tasks: Array<Promise<boolean>> = [loadLogs({ silent: true })];
        if (routeRef.current === 'history') tasks.push(loadHistory({ silent: true }));
        if (routeRef.current === 'settings') tasks.push(loadSettings({ silent: true }));
        if (routeRef.current === 'device') tasks.push(loadDevices({ silent: true }));
        // The boot fetch can fail while the service is still warming up. Retry it
        // on the next refresh so Rotate does not stay disabled until a reload.
        if (!tokenAvailable && !token) tasks.push(refreshToken());
        await Promise.allSettled(tasks);

        if (spinner && !ok) {
          const failure = statusErrorRef.current;
          const detail = failure
            ? failure.message ??
              (failure.key
                ? t(failure.key, { status: failure.status ?? 0 })
                : '')
            : '';
          showToast(
            'error',
            t('toasts.refreshFailed.title'),
            detail || t('toasts.refreshFailed.message'),
          );
        }
      } finally {
        if (spinner) setRefreshing(false);
      }
    },
    [
      loadDevices,
      loadHistory,
      loadLogs,
      loadSettings,
      loadStatus,
      refreshToken,
      showToast,
      t,
      token,
      tokenAvailable,
    ],
  );

  const regenerateToken = useCallback(async (): Promise<boolean> => {
    try {
      await dashboardApi.regenerateToken();
      const ok = await refreshToken();
      if (!ok) {
        showToast(
          'error',
          t('toasts.tokenRegenerateFailed.title'),
          t('errors.tokenUnavailable'),
        );
        return false;
      }
      showToast(
        'success',
        t('toasts.tokenRegenerated.title'),
        t('toasts.tokenRegenerated.message'),
      );
      return true;
    } catch (error) {
      showToast(
        'error',
        t('toasts.tokenRegenerateFailed.title'),
        errorMessage(error, t('errors.generic'), t),
      );
      return false;
    }
  }, [refreshToken, showToast, t]);

  const rotateWithToken = useCallback(async (): Promise<RotateResponse> => {
    let active = tokenRef.current;
    if (!active) {
      active = (await refreshToken()) ? tokenRef.current : null;
    }
    if (!active) {
      throw new ApiError('', 403, 'token_unavailable', 'errors.tokenUnavailable');
    }
    try {
      return await dashboardApi.rotate(active);
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        if ((await refreshToken()) && tokenRef.current) {
          return await dashboardApi.rotate(tokenRef.current);
        }
      }
      throw error;
    }
  }, [refreshToken]);

  const startRotation = useCallback(async () => {
    if (rotatePendingRef.current) return;
    if (!statusRef.current?.device?.connected) {
      showToast(
        'warning',
        t('toasts.noDevice.title'),
        t('toasts.noDevice.message'),
      );
      return;
    }

    rotatePendingRef.current = true;
    setRotatePending(true);
    try {
      const response = await rotateWithToken();
      if (response?.rotation) {
        setStatus((current) =>
          current ? { ...current, rotation: response.rotation } : current,
        );
      }
      showToast(
        'info',
        t('toasts.rotationStarted.title'),
        t('toasts.rotationStarted.message'),
      );
      await loadStatus();
      void loadLogs({ silent: true });
    } catch (error) {
      showToast('error', t('toasts.rotationStartFailed.title'), errorMessage(error, t('errors.generic'), t));
    } finally {
      rotatePendingRef.current = false;
      setRotatePending(false);
    }
  }, [loadLogs, loadStatus, rotateWithToken, showToast, t]);

  const checkConnection = useCallback(async () => {
    setChecking(true);
    try {
      const response = await dashboardApi.check();
      if (response.status) applyStatus(response.status);
      showToast(
        'success',
        t('toasts.connectionChecked.title'),
        t('toasts.connectionChecked.message', {
          ip: response.status?.network?.ip || '—',
          latency: formatLatency(response.status?.network?.latency_ms),
        }),
      );
      void loadLogs({ silent: true });
    } catch (error) {
      showToast(
        'error',
        t('toasts.connectionCheckFailed.title'),
        errorMessage(error, t('errors.generic'), t),
      );
    } finally {
      setChecking(false);
    }
  }, [applyStatus, loadLogs, showToast, t]);

  const reconnectDevice = useCallback(async () => {
    setReconnecting(true);
    try {
      const response = await dashboardApi.reconnect();
      showToast(
        'info',
        t('toasts.reconnecting.title'),
        response.message || t('toasts.reconnecting.message'),
      );
      await delay(900);
      await loadStatus();
      void loadLogs({ silent: true });
    } catch (error) {
      showToast(
        'error',
        t('toasts.reconnectFailed.title'),
        errorMessage(error, t('errors.generic'), t),
      );
    } finally {
      setReconnecting(false);
    }
  }, [loadLogs, loadStatus, showToast, t]);

  const selectDevice = useCallback(
    async (serial: string | null) => {
      setSelectingDevice(true);
      try {
        const response = await dashboardApi.selectDevice(serial);
        setDevices(Array.isArray(response.items) ? response.items : []);
        setSelectedSerial(response.selected_serial || '');
        setActiveSerial(response.active_serial ?? null);
        setDevicesLocked(Boolean(response.locked));
        showToast('success', t('device.selection.savedToast'));
        await loadStatus();
        void loadLogs({ silent: true });
      } catch (error) {
        showToast(
          'error',
          t('device.selection.failedToast'),
          errorMessage(error, t('errors.generic'), t),
        );
      } finally {
        setSelectingDevice(false);
      }
    },
    [loadLogs, loadStatus, showToast, t],
  );

  const refreshDevices = useCallback(async () => {
    await loadDevices();
  }, [loadDevices]);

  const setDeviceCharging = useCallback(
    async (enabled: boolean) => {
      setTogglingCharging(true);
      try {
        await dashboardApi.setDeviceCharging(enabled);
        showToast(
          enabled ? 'success' : 'warning',
          enabled ? t('toasts.chargingEnabled.title') : t('toasts.chargingDisabled.title'),
          enabled
            ? t('toasts.chargingEnabled.message')
            : t('toasts.chargingDisabled.message'),
        );
        await loadStatus();
        void loadLogs({ silent: true });
      } catch (error) {
        showToast(
          'error',
          t('toasts.chargingFailed.title'),
          errorMessage(error, t('errors.generic'), t),
        );
      } finally {
        setTogglingCharging(false);
      }
    },
    [loadLogs, loadStatus, showToast, t],
  );

  const restartProxy = useCallback(async () => {
    const confirmed = await confirmAction({
      title: t('confirm.restartProxyTitle'),
      description: t('confirm.restartProxyDescription'),
      confirmLabel: t('confirm.restartProxyConfirm'),
      tone: 'danger',
    });
    if (!confirmed) return;

    setRestarting(true);
    try {
      const response = await dashboardApi.restartProxy();
      showToast(
        'info',
        t('toasts.restartingDaemon.title'),
        response.message || t('toasts.restartingDaemon.message'),
      );
      await delay(1200);
      await loadStatus();
      void loadLogs({ silent: true });
    } catch (error) {
      showToast(
        'error',
        t('toasts.restartFailed.title'),
        errorMessage(error, t('errors.generic'), t),
      );
    } finally {
      setRestarting(false);
    }
  }, [confirmAction, loadLogs, loadStatus, showToast, t]);

  const clearHistory = useCallback(async () => {
    const count = historyRef.current.length;
    if (!count) return;

    const confirmed = await confirmAction({
      title: t('confirm.clearHistoryTitle'),
      description: t('confirm.clearHistoryDescription', { count }),
      confirmLabel: t('confirm.clearHistoryConfirm'),
      tone: 'danger',
    });
    if (!confirmed) return;

    setClearingHistory(true);
    try {
      await dashboardApi.clearHistory();
      historyRef.current = [];
      setHistory([]);
      historyLoadedRef.current = true;
      setHistoryLoaded(true);
      showToast(
        'success',
        t('toasts.historyCleared.title'),
        t('toasts.historyCleared.message'),
      );
      await loadStatus();
      void loadLogs({ silent: true });
    } catch (error) {
      showToast(
        'error',
        t('toasts.historyClearFailed.title'),
        errorMessage(error, t('errors.generic'), t),
      );
    } finally {
      setClearingHistory(false);
    }
  }, [confirmAction, loadLogs, loadStatus, showToast, t]);

  const clearLogs = useCallback(async () => {
    const confirmed = await confirmAction({
      title: t('confirm.clearLogsTitle'),
      description: t('confirm.clearLogsDescription'),
      confirmLabel: t('confirm.clearLogsConfirm'),
      tone: 'danger',
    });
    if (!confirmed) return;

    setClearingLogs(true);
    try {
      const response = await dashboardApi.clearLogs();
      logsRef.current = [];
      setLogs([]);
      logsLoadedRef.current = false;
      setLogsLoaded(false);
      logLastIdRef.current = Math.max(0, (Number(response.last_id) || 1) - 1);
      await loadLogs({ reset: true });
      showToast(
        'success',
        t('toasts.logsCleared.title'),
        t('toasts.logsCleared.message'),
      );
    } catch (error) {
      showToast(
        'error',
        t('toasts.logsClearFailed.title'),
        errorMessage(error, t('errors.generic'), t),
      );
    } finally {
      setClearingLogs(false);
    }
  }, [confirmAction, loadLogs, showToast, t]);

  const resetUsage = useCallback(async () => {
    const confirmed = await confirmAction({
      title: t('confirm.resetUsageTitle'),
      description: t('confirm.resetUsageDescription'),
      confirmLabel: t('confirm.resetUsageConfirm'),
      tone: 'danger',
    });
    if (!confirmed) return;

    setResettingUsage(true);
    try {
      await dashboardApi.resetUsage();
      await loadStatus();
      showToast(
        'success',
        t('toasts.usageReset.title'),
        t('toasts.usageReset.message'),
      );
      void loadLogs({ silent: true });
    } catch (error) {
      showToast(
        'error',
        t('toasts.usageResetFailed.title'),
        errorMessage(error, t('errors.generic'), t),
      );
    } finally {
      setResettingUsage(false);
    }
  }, [confirmAction, loadLogs, loadStatus, showToast, t]);

  const saveSettings = useCallback(async (patch: Partial<Settings>) => {
    const response = await dashboardApi.saveSettings(patch);
    const next: Settings = response.settings ?? {
      ...(settingsRef.current ?? DEFAULT_SETTINGS),
      ...patch,
    };
    settingsRef.current = next;
    setSettings(next);
    setStatus((current) => {
      if (!current) return current;
      const updated: StatusResponse = {
        ...current,
        settings: next,
        auto_rotate: response.auto_rotate ?? current.auto_rotate,
      };
      statusRef.current = updated;
      return updated;
    });
    return response;
  }, []);

  const toggleAutoRotate = useCallback(
    async (next: boolean) => {
      if (autoPendingRef.current) return;
      autoPendingRef.current = true;
      setAutoPending(true);
      try {
        const response = await saveSettings({ auto_rotate_enabled: next });
        const interval =
          response.settings?.auto_rotate_interval_min ??
          settingsRef.current?.auto_rotate_interval_min ??
          30;
        showToast(
          'success',
          next ? t('toasts.autoEnabled.title') : t('toasts.autoDisabled.title'),
          next
            ? t('toasts.autoEnabled.message', { interval })
            : t('toasts.autoDisabled.message'),
        );
        await loadStatus();
      } catch (error) {
        showToast(
          'error',
          t('toasts.autoFailed.title'),
          errorMessage(error, t('errors.generic'), t),
        );
      } finally {
        autoPendingRef.current = false;
        setAutoPending(false);
      }
    },
    [loadStatus, saveSettings, showToast, t],
  );

  useEffect(() => {
    if (initialisedRef.current) return;
    initialisedRef.current = true;
    void loadStatus();
    void loadLogs({ reset: true });
    void refreshToken();
  }, [loadLogs, loadStatus, refreshToken]);

  useEffect(() => {
    const previous = previousRouteRef.current;
    previousRouteRef.current = route;
    if (previous === route) return;

    if (route === 'history' && !historyLoadedRef.current) void loadHistory();
    if (route === 'logs' && !logsLoadedRef.current) void loadLogs({ reset: true });
    if (route === 'settings') void loadSettings();
    if (route === 'device') void loadDevices();
  }, [loadDevices, loadHistory, loadLogs, loadSettings, route]);

  useEffect(() => {
    let timer: number | null = null;
    let inFlight = false;
    let disposed = false;

    const schedule = (delayMs: number) => {
      if (timer !== null) window.clearTimeout(timer);
      if (disposed) return;
      timer = window.setTimeout(() => {
        void tick();
      }, delayMs);
    };

    const tick = async () => {
      if (timer !== null) {
        window.clearTimeout(timer);
        timer = null;
      }
      if (inFlight) return;
      inFlight = true;
      try {
        await loadStatus();
        await loadLogs({ silent: true });
        if (routeRef.current === 'device') await loadDevices({ silent: true });
        if (routeRef.current === 'history' && historyLoadedRef.current) {
          await loadHistory({ silent: true });
        }
      } finally {
        inFlight = false;
        schedule(document.hidden ? POLL_HIDDEN_MS : POLL_VISIBLE_MS);
      }
    };

    const onVisibilityChange = () => {
      if (document.hidden) schedule(POLL_HIDDEN_MS);
      else void tick();
    };
    const onOnline = () => {
      void tick();
    };

    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('online', onOnline);
    schedule(POLL_VISIBLE_MS);

    return () => {
      disposed = true;
      if (timer !== null) window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('online', onOnline);
    };
  }, [loadDevices, loadHistory, loadLogs, loadStatus]);

  const now = Date.now() / 1000 + clockOffsetRef.current;

  const value = useMemo<DashboardContextValue>(
    () => ({
      status,
      connection,
      statusError,
      now,
      logs,
      logsLoaded,
      logsLoading,
      logsFailed,
      history,
      historyLoaded,
      historyLoading,
      historyFailed,
      reloadLogs,
      reloadHistory,
      settings,
      rotationTrace,
      refreshing,
      rotatePending,
      checking,
      reconnecting,
      restarting,
      togglingCharging,
      clearingHistory,
      clearingLogs,
      resettingUsage,
      autoPending,
      devices,
      selectedSerial,
      activeSerial,
      devicesLocked,
      selectingDevice,
      token,
      tokenAvailable,
      tokenLoading,
      tokenError,
      refreshDevices,
      selectDevice,
      refreshAll,
      startRotation,
      checkConnection,
      reconnectDevice,
      setDeviceCharging,
      restartProxy,
      clearHistory,
      clearLogs,
      resetUsage,
      toggleAutoRotate,
      saveSettings,
      refreshToken,
      regenerateToken,
    }),
    [
      autoPending,
      checking,
      clearHistory,
      clearLogs,
      clearingHistory,
      clearingLogs,
      connection,
      devices,
      devicesLocked,
      selectedSerial,
      activeSerial,
      selectingDevice,
      refreshDevices,
      selectDevice,
      history,
      historyLoaded,
      historyLoading,
      historyFailed,
      logs,
      logsLoaded,
      logsLoading,
      logsFailed,
      reloadHistory,
      reloadLogs,
      now,
      reconnectDevice,
      refreshing,
      resetUsage,
      resettingUsage,
      restartProxy,
      restarting,
      rotatePending,
      rotationTrace,
      saveSettings,
      setDeviceCharging,
      settings,
      startRotation,
      status,
      statusError,
      toggleAutoRotate,
      togglingCharging,
      checkConnection,
      refreshAll,
      refreshToken,
      regenerateToken,
      token,
      tokenAvailable,
      tokenError,
      tokenLoading,
    ],
  );

  return <DashboardContext.Provider value={value}>{children}</DashboardContext.Provider>;
}

export function useDashboard(): DashboardContextValue {
  const value = useContext(DashboardContext);
  if (!value) throw new Error('useDashboard must be used inside DashboardProvider');
  return value;
}
