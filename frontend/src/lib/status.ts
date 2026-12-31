import type { DeviceInfo, HistoryItem, StatusResponse, Tone } from '../api/types';

export type Translate = (
  keyPath: string,
  params?: Record<string, string | number>,
) => string;

export interface ToneLabel {
  tone: Tone;
  label: string;
  icon: string;
}

export function deviceTone(device: DeviceInfo | null | undefined): Tone {
  if (!device) return 'neutral';
  switch (device.status) {
    case 'ready':
      return 'success';
    case 'preparing':
      return 'info';
    case 'unauthorized':
    case 'adb-missing':
    case 'error':
      return 'danger';
    default:
      return 'warning';
  }
}

export function deviceNavState(device: DeviceInfo | null | undefined): string {
  if (!device) return 'off';
  if (device.status === 'ready') return 'on';
  if (device.status === 'preparing') return 'warn';
  if (['unauthorized', 'adb-missing', 'error'].includes(device.status)) return 'error';
  return 'off';
}

export interface RotateAvailability {
  canRotate: boolean;
  /** Translation key explaining why rotation is unavailable; empty when ready. */
  reasonKey: string;
}

/**
 * Single source of truth for whether "Rotate IP" can start right now. Every
 * surface (topbar, overview card, history empty state) uses this rule so the
 * button never disagrees with itself.
 */
export function rotateAvailability(
  status: StatusResponse | null,
  rotatePending: boolean,
): RotateAvailability {
  const device = status?.device;
  if (status?.rotation?.running || rotatePending) {
    return { canRotate: false, reasonKey: 'status.rotation.disabled.running' };
  }
  if (!device?.connected) {
    return { canRotate: false, reasonKey: 'status.rotation.disabled.noDevice' };
  }
  if (!device?.daemon_running) {
    return { canRotate: false, reasonKey: 'status.rotation.disabled.daemon' };
  }
  return { canRotate: true, reasonKey: '' };
}

export function statusSummary(
  status: StatusResponse | null,
  t: Translate,
): ToneLabel {
  const device = status?.device;
  const proxy = status?.proxy;
  const rotation = status?.rotation;
  if (rotation?.running) {
    const progress = Math.max(0, Math.min(100, Math.round(Number(rotation.progress) || 0)));
    return {
      tone: 'info',
      label: t('status.summary.rotating', { progress }),
      icon: 'refresh',
    };
  }
  if (device?.status === 'ready') {
    if (proxy?.running) {
      return {
        tone: 'success',
        label: status?.app?.demo
          ? t('status.summary.proxyRunningDemo')
          : t('status.summary.proxyRunning'),
        icon: 'check',
      };
    }
    return {
      tone: 'warning',
      label: t('status.summary.daemonStopped'),
      icon: 'alert',
    };
  }
  if (device?.status === 'preparing') {
    return {
      tone: 'info',
      label: t('status.summary.connecting'),
      icon: 'refresh',
    };
  }
  if (device?.status === 'unauthorized') {
    return {
      tone: 'danger',
      label: t('status.summary.unauthorized'),
      icon: 'alert',
    };
  }
  if (device?.status === 'adb-missing') {
    return {
      tone: 'danger',
      label: t('status.summary.adbMissing'),
      icon: 'alert',
    };
  }
  if (device?.status === 'error') {
    return {
      tone: 'danger',
      label: t('status.summary.hardwareAttention'),
      icon: 'alert',
    };
  }
  return {
    tone: 'warning',
    label: t('status.summary.noDevice'),
    icon: 'phone',
  };
}

export function historyStatusBadge(
  status: HistoryItem['status'],
  t: Translate,
): ToneLabel {
  return status === 'success'
    ? { tone: 'success', label: t('common.success'), icon: 'check' }
    : { tone: 'danger', label: t('common.failed'), icon: 'alert' };
}
