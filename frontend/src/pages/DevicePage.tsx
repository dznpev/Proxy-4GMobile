import { useEffect, useState } from 'react';
import { Icon } from '../components/Icon';
import { Badge } from '../components/ui/Badge';
import { Button } from '../components/ui/button';
import {
  Card,
  CardAction,
  CardFooter,
  CardHeader,
  CardTitle,
} from '../components/ui/card';
import { useDashboard } from '../app/providers/DashboardProvider';
import { useI18n } from '../app/providers/I18nProvider';
import { DEVICE_STATUS_KEYS } from '../lib/constants';
import { formatClock, formatDuration } from '../lib/format';
import { deviceTone } from '../lib/status';
import { cn } from '../lib/utils';

function adbStatusTone(status: string) {
  if (status === 'ready') return 'success' as const;
  if (status === 'preparing') return 'info' as const;
  if (status === 'unauthorized') return 'warning' as const;
  if (status === 'error' || status === 'adb-missing') return 'danger' as const;
  return 'neutral' as const;
}

export function DevicePage() {
  const {
    status,
    now,
    reconnecting,
    restarting,
    togglingCharging,
    reconnectDevice,
    restartProxy,
    setDeviceCharging,
    devices,
    selectedSerial,
    activeSerial,
    devicesLocked,
    selectingDevice,
    selectDevice,
  } = useDashboard();
  const { t } = useI18n();

  const app = status?.app;
  const device = status?.device;
  const proxy = status?.proxy;
  const battery = device?.battery;
  const rotationRunning = Boolean(status?.rotation?.running);

  // Setup and troubleshooting stay open when the device needs attention, and
  // collapse out of the way once it is ready.
  const deviceReady = device?.status === 'ready';
  const [setupOpen, setSetupOpen] = useState(!deviceReady);
  const [troubleshootOpen, setTroubleshootOpen] = useState(!deviceReady);
  useEffect(() => {
    const open = device?.status !== 'ready';
    setSetupOpen(open);
    setTroubleshootOpen(open);
  }, [device?.status]);

  const tone = deviceTone(device);
  const deviceStatusKey =
    DEVICE_STATUS_KEYS[device?.status ?? ''] ?? 'status.device.disconnected';
  const label = t(deviceStatusKey);
  const badgeIcon =
    tone === 'success' ? 'check' : tone === 'info' ? 'refresh' : tone === 'danger' ? 'alert' : 'phone';

  const batteryTone =
    battery?.warning_level === 'danger'
      ? 'danger'
      : battery?.warning_level === 'warning'
        ? 'warning'
        : 'success';

  const batteryStatusLabels: Record<string, string> = {
    charging: t('status.battery.charging'),
    discharging: t('status.battery.discharging'),
    not_charging: t('status.battery.notCharging'),
    full: t('status.battery.full'),
    unknown: t('status.battery.unknown'),
  };

  const batteryPluggedLabels: Record<string, string> = {
    usb: t('status.battery.usb'),
    ac: t('status.battery.ac'),
    wireless: t('status.battery.wireless'),
    none: t('status.battery.none'),
  };

  const batteryHealthLabels: Record<string, string> = {
    good: t('status.battery.good'),
    overheat: t('status.battery.overheat'),
    dead: t('status.battery.dead'),
    over_voltage: t('status.battery.overVoltage'),
    cold: t('status.battery.cold'),
  };

  let adbLabel = t(deviceStatusKey);
  if (device?.status === 'ready') adbLabel = t('device.connectedUsb');
  if (device?.status === 'adb-missing' || app?.adb_available === false) {
    adbLabel = t('device.adbNotFound');
  }

  const hasError = Boolean(device?.error) && device?.status !== 'ready';

  const reconnectDisabled =
    !device?.serial || device?.status === 'preparing' || rotationRunning || reconnecting;
  const reconnectTitle = rotationRunning
    ? t('status.rotation.disabled.running')
    : reconnectDisabled
      ? t('device.reconnectDisabled')
      : '';

  const restartDisabled =
    !device?.connected || device?.status === 'preparing' || rotationRunning || restarting;
  const restartTitle = rotationRunning
    ? t('status.rotation.disabled.running')
    : restartDisabled
      ? t('device.restartDisabled')
      : '';

  return (
    <section className="page" data-page="device" aria-labelledby="page-title">
      <div className="page-lead">
        <p className="page-lead-text">{t('device.lead')}</p>
      </div>

      <Card
        render={<section />}
        className="mb-4 border-(--border-control)"
        aria-labelledby="device-selection-title"
      >
        <CardHeader>
          <div>
            <p className="eyebrow">{t('device.selection.eyebrow')}</p>
            <CardTitle render={<h2 />} id="device-selection-title">
              {t('device.selection.title')}
            </CardTitle>
          </div>
          <CardAction>
            <Badge
              tone={devicesLocked ? 'success' : 'neutral'}
              label={
                devicesLocked
                  ? t('device.selection.locked', { serial: selectedSerial })
                  : t('device.selection.automaticBadge')
              }
            />
          </CardAction>
        </CardHeader>
        <p className="text-[12px] leading-relaxed text-muted-foreground">
          {t('device.selection.description')}
        </p>

        <div
          className="mt-3.5 flex flex-col gap-1"
          role="radiogroup"
          aria-labelledby="device-selection-title"
        >
          {devices.length === 0 ? (
            <p className="rounded-lg bg-(--surface-raised) px-3.5 py-3 text-[12px] text-muted-foreground">
              {t('device.selection.empty')}
            </p>
          ) : (
            devices.map((item) => {
              const isActive = activeSerial === item.serial;
              const selected = selectedSerial === item.serial || isActive;
              const statusKey =
                DEVICE_STATUS_KEYS[item.status] ?? 'status.device.disconnected';
              const disabled = rotationRunning || selectingDevice;
              return (
                <button
                  key={item.serial}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  disabled={disabled}
                  className={cn(
                    'flex w-full flex-wrap items-center gap-3 rounded-[9px] px-3 py-3 text-left outline-none transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--focus-ring) disabled:cursor-not-allowed disabled:opacity-70',
                    selected ? 'bg-(--surface-sunken)' : 'hover:bg-(--surface-raised)',
                  )}
                  onClick={() => {
                    if (!selected && !disabled) void selectDevice(item.serial);
                  }}
                >
                  <span
                    className={cn(
                      'grid size-8 flex-none place-items-center rounded-lg',
                      selected
                        ? 'bg-foreground text-background'
                        : 'bg-muted text-muted-foreground',
                    )}
                    aria-hidden="true"
                  >
                    <Icon name="phone" className="size-4" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-center gap-1.5 font-semibold">
                      <span>{item.model || item.serial}</span>
                      <Badge
                        tone={adbStatusTone(item.status)}
                        label={t(statusKey)}
                      />
                      <Badge
                        tone={item.is_emulator ? 'info' : 'neutral'}
                        label={
                          item.is_emulator
                            ? t('device.selection.kindEmulator')
                            : t('device.selection.kindPhone')
                        }
                      />
                    </span>
                    <span className="mono mt-0.5 block text-[12px] text-muted-foreground">
                      {item.serial}
                    </span>
                  </span>
                  <span
                    className={cn(
                      'pointer-events-none inline-flex h-9 shrink-0 items-center justify-center rounded-lg border px-3 text-sm font-semibold',
                      selected
                        ? 'border-transparent bg-primary text-primary-foreground'
                        : 'border-border bg-card text-foreground',
                    )}
                  >
                    {selected
                      ? t('device.selection.inUse')
                      : t('device.selection.use')}
                  </span>
                </button>
              );
            })
          )}
        </div>

        <CardFooter className="mt-3.5 flex-wrap items-center justify-between gap-3 border-t border-border pt-3">
          <span className="flex max-w-2xl items-start gap-1.5 text-[12px] leading-relaxed text-muted-foreground">
            <Icon name="alert" className="mt-0.5 size-3.5 shrink-0" />
            <span>{t('device.selection.hint')}</span>
          </span>
          <Button
            variant="outline"
            size="sm"
            disabled={rotationRunning || selectingDevice}
            onClick={() => void selectDevice(null)}
          >
            {t('device.selection.automatic')}
          </Button>
        </CardFooter>
      </Card>

      <div className="grid-2">
        <Card render={<article />} aria-labelledby="device-info-title">
          <CardHeader>
            <div>
              <p className="eyebrow">{t('device.hardwareEyebrow')}</p>
              <CardTitle render={<h2 />} id="device-info-title">
                {t('device.infoTitle')}
              </CardTitle>
            </div>
            <CardAction className="flex items-center gap-1.5 flex-wrap">
              {device?.connected && (
                <Badge
                  tone={device.rooted ? 'success' : 'neutral'}
                  label={device.rooted ? t('overview.rooted') : t('overview.notRooted')}
                  icon={device.rooted ? 'check' : undefined}
                />
              )}
              <Badge tone={tone} label={label} icon={badgeIcon} />
            </CardAction>
          </CardHeader>

          <dl className="detail-list">
            <div>
              <dt>{t('device.serial')}</dt>
              <dd className="mono">{device?.serial || '—'}</dd>
            </div>
            <div>
              <dt>{t('device.model')}</dt>
              <dd>{device?.model || '—'}</dd>
            </div>
            <div>
              <dt>{t('device.android')}</dt>
              <dd>{device?.android || '—'}</dd>
            </div>
            <div>
              <dt>{t('device.abi')}</dt>
              <dd>{device?.abi || '—'}</dd>
            </div>
            <div>
              <dt>{t('device.rootAccess')}</dt>
              <dd>
                {device?.connected
                  ? device.rooted
                    ? t('device.rootedLong')
                    : t('device.notRootedLong')
                  : '—'}
              </dd>
            </div>
            <div>
              <dt>{t('device.adbStatus')}</dt>
              <dd>{adbLabel}</dd>
            </div>
            <div>
              <dt>{t('device.daemon')}</dt>
              <dd>{device?.daemon_running ? t('device.running') : t('device.stopped')}</dd>
            </div>
            <div>
              <dt>{t('device.portForward')}</dt>
              <dd>
                {proxy?.forwarded
                  ? t('device.forwardedPort', { port: proxy.port || '—' })
                  : t('device.notForwarded')}
              </dd>
            </div>
            <div>
              <dt>{t('device.connectedSince')}</dt>
              <dd>
                {device?.since
                  ? `${formatDuration(Math.max(0, now - device.since))} · ${t('common.since', {
                      time: formatClock(device.since),
                    })}`
                  : '—'}
              </dd>
            </div>
          </dl>
          <p className="meta-text mt-3">{t('device.glossary')}</p>

          <div className="inline-alert inline-alert-danger" role="alert" hidden={!hasError}>
            <strong>{t('device.attentionTitle')}</strong>
            <p>{device?.error}</p>
          </div>

          <CardFooter>
            <Button
              variant="outline"
              loading={reconnecting}
              disabled={reconnectDisabled}
              title={reconnectTitle}
              onClick={() => void reconnectDevice()}
            >
              {t('actions.reconnect')}
            </Button>
            <Button
              variant="outline"
              loading={restarting}
              disabled={restartDisabled}
              title={restartTitle}
              onClick={() => void restartProxy()}
            >
              {t('actions.restartDaemon')}
            </Button>
          </CardFooter>
        </Card>

        <Card render={<article />} aria-labelledby="battery-info-title">
          <CardHeader>
            <div>
              <p className="eyebrow">{t('device.batteryEyebrow')}</p>
              <CardTitle render={<h2 />} id="battery-info-title">
                {t('device.batteryTitle')}
              </CardTitle>
            </div>
            <CardAction>
              <Badge
                tone={battery ? batteryTone : 'neutral'}
                icon={
                  battery?.warning_level === 'danger'
                    ? 'flame'
                    : battery?.warning_level === 'warning'
                      ? 'alert'
                      : 'battery'
                }
              >
                {battery?.temperature != null ? (
                  <span className="flex items-center gap-1.5">
                    <span className="font-semibold font-numeric">{battery.temperature}°C</span>
                    <span className="opacity-40 font-normal">|</span>
                    <span>
                      {battery.warning_level === 'danger'
                        ? t('status.battery.overheating')
                        : battery.warning_level === 'warning'
                          ? t('status.battery.warm')
                          : t('status.battery.safe')}
                    </span>
                  </span>
                ) : (
                  <span>{t('status.battery.temperatureUnknown')}</span>
                )}
              </Badge>
            </CardAction>
          </CardHeader>

          <dl className="detail-list">
            <div>
              <dt>{t('device.batteryLevel')}</dt>
              <dd className="font-semibold font-numeric">
                {battery?.level != null ? `${battery.level}%` : '—'}
              </dd>
            </div>
            <div>
              <dt>{t('device.batteryTemperature')}</dt>
              <dd className="font-semibold font-numeric">
                {battery?.temperature != null ? `${battery.temperature}°C` : '—'}
              </dd>
            </div>
            <div>
              <dt>{t('device.chargeStatus')}</dt>
              <dd>
                {battery?.charging_disabled
                  ? t('status.battery.paused')
                  : battery?.status
                    ? batteryStatusLabels[battery.status] || battery.status
                    : '—'}
              </dd>
            </div>
            <div>
              <dt>{t('device.powerSource')}</dt>
              <dd>{battery?.plugged ? batteryPluggedLabels[battery.plugged] || battery.plugged : '—'}</dd>
            </div>
            <div>
              <dt>{t('device.batteryHealth')}</dt>
              <dd>{battery?.health ? batteryHealthLabels[battery.health] || battery.health : '—'}</dd>
            </div>
            <div>
              <dt>{t('device.voltage')}</dt>
              <dd className="font-numeric">
                {battery?.voltage_mv ? `${(battery.voltage_mv / 1000).toFixed(2)} V` : '—'}
              </dd>
            </div>
            <div>
              <dt>{t('device.cutoffMechanism')}</dt>
              <dd>
                {device?.rooted ? t('device.hardwareCutoff') : t('device.softwareCutoff')}
              </dd>
            </div>
            <div>
              <dt>{t('device.thermalProtection')}</dt>
              <dd>
                {battery?.warning_level === 'danger'
                  ? t('status.battery.protectionActive')
                  : t('status.battery.protectionAuto')}
              </dd>
            </div>
          </dl>

          {battery?.warning_level === 'danger' && (
            <div className="inline-alert inline-alert-danger" role="alert">
              <strong>{t('device.overheatTitle')}</strong>
              <p>
                {t('device.overheatBody')}
                {battery.charging_disabled
                  ? t('device.overheatDisabled')
                  : t('device.overheatAction')}
              </p>
            </div>
          )}

          {battery?.warning_level === 'warning' && (
            <div className="inline-alert" role="alert">
              <strong>{t('device.warmTitle')}</strong>
              <p>{t('device.warmBody')}</p>
            </div>
          )}

          <CardFooter>
            <Button
              variant="outline"
              loading={togglingCharging}
              disabled={!device?.connected || togglingCharging}
              onClick={() => void setDeviceCharging(Boolean(battery?.charging_disabled))}
            >
              {battery?.charging_disabled
                ? t('device.resumeCharging')
                : t('device.pauseCharging')}
            </Button>
          </CardFooter>
        </Card>

        <Card render={<article />} aria-labelledby="setup-title">
          <CardHeader>
            <div>
              <p className="eyebrow">{t('device.setupEyebrow')}</p>
              <CardTitle render={<h2 />} id="setup-title">
                {t('device.setupTitle')}
              </CardTitle>
            </div>
            <CardAction>
              <Button
                variant="outline"
                size="sm"
                type="button"
                aria-controls="setup-body"
                aria-expanded={setupOpen}
                aria-label={`${setupOpen ? t('device.hideSection') : t('device.showSection')} · ${t('device.setupTitle')}`}
                onClick={() => setSetupOpen((open) => !open)}
              >
                {setupOpen ? t('device.hideSection') : t('device.showSection')}
              </Button>
            </CardAction>
          </CardHeader>

          <div hidden={!setupOpen} id="setup-body">
          <ol className="checklist">
            <li>
              <span className="check-index" aria-hidden="true">
                1
              </span>
              <div>
                <strong>{t('device.setupStep1Title')}</strong>
                <p>{t('device.setupStep1Body')}</p>
              </div>
            </li>
            <li>
              <span className="check-index" aria-hidden="true">
                2
              </span>
              <div>
                <strong>{t('device.setupStep2Title')}</strong>
                <p>{t('device.setupStep2Body')}</p>
              </div>
            </li>
            <li>
              <span className="check-index" aria-hidden="true">
                3
              </span>
              <div>
                <strong>{t('device.setupStep3Title')}</strong>
                <p>{t('device.setupStep3Body')}</p>
              </div>
            </li>
            <li>
              <span className="check-index" aria-hidden="true">
                4
              </span>
              <div>
                <strong>{t('device.setupStep4Title')}</strong>
                <p>{t('device.setupStep4Body')}</p>
              </div>
            </li>
          </ol>

          <div className="callout">
            <Icon name="alert" />
            <p>{t('device.callout')}</p>
          </div>
          </div>
        </Card>

        <Card render={<article />} aria-labelledby="troubleshoot-title">
          <CardHeader>
            <div>
              <p className="eyebrow">{t('device.troubleshootEyebrow')}</p>
              <CardTitle render={<h2 />} id="troubleshoot-title">
                {t('device.troubleshootTitle')}
              </CardTitle>
            </div>
            <CardAction>
              <Button
                variant="outline"
                size="sm"
                type="button"
                aria-controls="troubleshoot-body"
                aria-expanded={troubleshootOpen}
                aria-label={`${troubleshootOpen ? t('device.hideSection') : t('device.showSection')} · ${t('device.troubleshootTitle')}`}
                onClick={() => setTroubleshootOpen((open) => !open)}
              >
                {troubleshootOpen ? t('device.hideSection') : t('device.showSection')}
              </Button>
            </CardAction>
          </CardHeader>
          <div
            className="grid grid-cols-1 gap-6 text-grid min-[801px]:max-[1120px]:grid-cols-3"
            hidden={!troubleshootOpen}
            id="troubleshoot-body"
          >
            <div>
              <h3>{t('device.noDeviceTitle')}</h3>
              <p>{t('device.noDeviceBody')}</p>
            </div>
            <div>
              <h3>{t('device.daemonTitle')}</h3>
              <p>{t('device.daemonBody')}</p>
            </div>
            <div>
              <h3>{t('device.internetTitle')}</h3>
              <p>{t('device.internetBody')}</p>
            </div>
          </div>
        </Card>
      </div>
    </section>
  );
}
