import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useBlocker, useSearchParams } from 'react-router-dom';
import type { RotateMethod, Settings } from '../api/types';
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
import { Input } from '../components/ui/input';
import { Label } from '../components/ui/label';
import { Radio, RadioGroup } from '../components/ui/radio-group';
import { Switch } from '../components/ui/switch';
import { useDashboard } from '../app/providers/DashboardProvider';
import { useI18n } from '../app/providers/I18nProvider';
import { useToast } from '../app/providers/ToastProvider';
import { useConfirm } from '../app/providers/ConfirmProvider';
import { useCopy } from '../app/hooks/useCopy';
import { DEFAULT_SETTINGS, DEFAULT_SETTINGS_OPTIONS } from '../lib/constants';
import { errorMessage } from '../lib/errors';
import { formatClock } from '../lib/format';

const MIN_INTERVAL = DEFAULT_SETTINGS_OPTIONS.min_interval_min;
const MAX_INTERVAL = DEFAULT_SETTINGS_OPTIONS.max_interval_min;

interface SettingsForm {
  auto_rotate_enabled: boolean;
  auto_rotate_interval_min: string;
  rotate_method: RotateMethod;
  daily_data_limit_gb: string;
}

function toForm(settings: Settings): SettingsForm {
  return {
    auto_rotate_enabled: Boolean(settings.auto_rotate_enabled),
    auto_rotate_interval_min: String(settings.auto_rotate_interval_min ?? 30),
    rotate_method: settings.rotate_method || 'airplane',
    daily_data_limit_gb: String(settings.daily_data_limit_gb ?? 4),
  };
}

function isSameForm(left: SettingsForm, right: SettingsForm): boolean {
  return (
    left.auto_rotate_enabled === right.auto_rotate_enabled &&
    left.auto_rotate_interval_min === right.auto_rotate_interval_min &&
    left.rotate_method === right.rotate_method &&
    left.daily_data_limit_gb === right.daily_data_limit_gb
  );
}

/** Shows only the folder name so screenshots never leak the user's home path. */
function shortDataDir(path: string): string {
  if (!path || path === '—') return path;
  const parts = path.split(/[\\/]+/).filter(Boolean);
  if (parts.length <= 1) return path;
  const sep = path.includes('\\') ? '\\' : '/';
  return `…${sep}${parts[parts.length - 1]}`;
}

export function SettingsPage() {
  const { status, settings, now, saveSettings, resettingUsage, resetUsage } = useDashboard();
  const { t } = useI18n();
  const { showToast } = useToast();
  const { confirmAction } = useConfirm();
  const copy = useCopy();
  const [searchParams] = useSearchParams();
  const [form, setForm] = useState<SettingsForm>(() =>
    toForm(settings ?? DEFAULT_SETTINGS),
  );
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const [error, setError] = useState('');
  const [intervalError, setIntervalError] = useState('');
  const [limitError, setLimitError] = useState('');
  const intervalRef = useRef<HTMLInputElement | null>(null);
  const limitRef = useRef<HTMLInputElement | null>(null);

  const app = status?.app;
  const version = app?.version || '2.1.0';
  const dashboardUrl = app?.dashboard_url || window.location.origin;
  const proxyUrl = app?.proxy_url || '—';
  const dataDir = app?.data_dir || '—';

  useEffect(() => {
    if (!settings || dirty) return;
    const next = toForm(settings);
    setForm((current) => (isSameForm(current, next) ? current : next));
  }, [dirty, settings]);

  useEffect(() => {
    if (!dirty) return;
    const handler = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [dirty]);

  // Deep link from the Overview card: /settings?section=schedule focuses the
  // interval field so changing the cadence is one click away.
  useEffect(() => {
    if (searchParams.get('section') !== 'schedule') return;
    const timer = window.setTimeout(() => {
      const input = intervalRef.current;
      if (!input) return;
      input.scrollIntoView({ block: 'center', behavior: 'auto' });
      input.focus({ preventScroll: true });
    }, 0);
    return () => window.clearTimeout(timer);
  }, [searchParams]);

  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) =>
      dirty && currentLocation.pathname !== nextLocation.pathname,
  );
  const discardPromptRef = useRef(false);

  useEffect(() => {
    if (blocker.state !== 'blocked' || discardPromptRef.current) return;
    discardPromptRef.current = true;
    void confirmAction({
      title: t('confirm.discardChangesTitle'),
      description: t('confirm.discardChangesDescription'),
      confirmLabel: t('confirm.discardChangesConfirm'),
      tone: 'danger',
    }).then((leave) => {
      discardPromptRef.current = false;
      if (leave) blocker.proceed();
      else blocker.reset();
    });
  }, [blocker, confirmAction, t]);

  const markDirty = () => {
    if (!dirty) {
      setDirty(true);
      setSavedAt(null);
    }
    setError('');
    setIntervalError('');
    setLimitError('');
  };

  const readForm = (): Settings | null => {
    const raw = form.auto_rotate_interval_min.trim();
    const interval = Number(raw);
    const valid =
      raw !== '' &&
      Number.isInteger(interval) &&
      interval >= MIN_INTERVAL &&
      interval <= MAX_INTERVAL;

    if (!valid) {
      setIntervalError(t('settings.intervalError', { min: MIN_INTERVAL, max: MAX_INTERVAL }));
      intervalRef.current?.focus();
      return null;
    }

    const rawLimit = form.daily_data_limit_gb.trim();
    const limit = Number(rawLimit);
    const limitDecimalsValid = Math.abs(limit * 100 - Math.round(limit * 100)) < 1e-9;
    // 0.001 would round down to 0 (= unlimited) on save, so only exact 0 or
    // values >= 0.01 with at most two decimals are accepted.
    const limitValid =
      rawLimit !== '' &&
      Number.isFinite(limit) &&
      limit >= 0 &&
      limit <= 1000 &&
      (limit === 0 || limit >= 0.01) &&
      limitDecimalsValid;
    if (!limitValid) {
      setLimitError(t('settings.dataLimitError'));
      limitRef.current?.focus();
      return null;
    }

    setIntervalError('');
    setLimitError('');
    return {
      auto_rotate_enabled: form.auto_rotate_enabled,
      auto_rotate_interval_min: interval,
      rotate_method: form.rotate_method,
      daily_data_limit_gb: limit === 0 ? 0 : Math.round(limit * 100) / 100,
    };
  };

  const saveForm = async () => {
    if (saving) return;

    const payload = readForm();
    if (!payload) return;

    setError('');
    setSaving(true);
    try {
      const response = await saveSettings(payload);
      const next = response.settings ?? payload;
      setForm(toForm(next));
      setDirty(false);
      setSavedAt(now);
      showToast('success', t('toasts.settingsSaved.title'), t('toasts.settingsSaved.message'));
    } catch (caught) {
      const message = errorMessage(caught, t('errors.generic'), t);
      setError(message);
      showToast('error', t('toasts.settingsSaveFailed.title'), message);
    } finally {
      setSaving(false);
    }
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void saveForm();
  };

  const handleReset = () => {
    setForm(toForm(DEFAULT_SETTINGS));
    setDirty(true);
    setSavedAt(null);
    setError('');
    setIntervalError('');
    setLimitError('');
    showToast('info', t('toasts.defaultsRestored.title'), t('toasts.defaultsRestored.message'));
    intervalRef.current?.focus();
  };

  const handleValidationBlur = () => {
    if (!dirty) return;
    readForm();
  };

  const badgeEnabled = Boolean(form.auto_rotate_enabled);
  const isDefaultForm = isSameForm(form, toForm(DEFAULT_SETTINGS));

  return (
    <section className="page" data-page="settings" aria-labelledby="page-title">
      <div className="page-lead">
        <p className="page-lead-text">{t('settings.lead')}</p>
      </div>

      <form
        id="settings-form"
        className="mb-4"
        noValidate
        onKeyDown={(event) => {
          if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
            event.preventDefault();
            if (dirty && !saving) void saveForm();
          }
        }}
        onSubmit={handleSubmit}
      >
        <Card render={<article />} aria-labelledby="settings-auto-title">
          <CardHeader>
            <div>
              <p className="eyebrow">{t('settings.autoEyebrow')}</p>
              <CardTitle render={<h2 />} id="settings-auto-title">
                {t('settings.autoTitle')}
              </CardTitle>
            </div>
            <CardAction>
              <Badge
                tone={badgeEnabled ? 'success' : 'neutral'}
                label={badgeEnabled ? t('common.on') : t('common.off')}
              />
            </CardAction>
          </CardHeader>

          <div className="switch-row switch-row-bordered">
            <div>
              <Label
                className="text-base text-foreground"
                id="setting-auto-label"
                htmlFor="setting-auto"
              >
                {t('settings.autoLabel')}
              </Label>
              <p className="meta-text" id="setting-auto-help">
                {t('settings.autoHelp')}
              </p>
            </div>
            <Switch
              id="setting-auto"
              checked={form.auto_rotate_enabled}
              aria-labelledby="setting-auto-label"
              aria-describedby="setting-auto-help"
              onCheckedChange={(checked) => {
                setForm((current) => ({ ...current, auto_rotate_enabled: checked }));
                markDirty();
              }}
            />
          </div>

          <div className="form-grid">
            <div className="field">
              <Label htmlFor="setting-interval">{t('settings.intervalLabel')}</Label>
              <Input
                ref={intervalRef}
                id="setting-interval"
                type="number"
                min={MIN_INTERVAL}
                max={MAX_INTERVAL}
                step={1}
                inputMode="numeric"
                aria-describedby="setting-interval-help setting-interval-error"
                aria-invalid={intervalError ? 'true' : undefined}
                value={form.auto_rotate_interval_min}
                onChange={(event) => {
                  const value = event.currentTarget.value;
                  setForm((current) => ({
                    ...current,
                    auto_rotate_interval_min: value,
                  }));
                  markDirty();
                }}
                onBlur={handleValidationBlur}
              />
              <p className="help-text" id="setting-interval-help">
                {t('settings.intervalHelp', { min: MIN_INTERVAL, max: MAX_INTERVAL })}
              </p>
              <p
                className="field-error"
                id="setting-interval-error"
                role="alert"
                hidden={!intervalError}
              >
                {intervalError}
              </p>
            </div>

            <fieldset className="field field-radio-group">
              <legend id="rotate-method-label">{t('settings.methodLabel')}</legend>
              <RadioGroup
                name="rotate-method"
                value={form.rotate_method}
                aria-labelledby="rotate-method-label"
                onValueChange={(value) => {
                  setForm((current) => ({
                    ...current,
                    rotate_method: value as RotateMethod,
                  }));
                  markDirty();
                }}
              >
                <label className="radio-row">
                  <Radio
                    className="mt-[3px]"
                    value="airplane"
                    aria-labelledby="rotate-method-airplane-label"
                    aria-describedby="rotate-method-airplane-help"
                  />
                  <span>
                    <strong id="rotate-method-airplane-label">
                      {t('settings.methodAirplane')}
                    </strong>
                    <small id="rotate-method-airplane-help">
                      {t('settings.methodAirplaneHelp')}
                    </small>
                  </span>
                </label>
                <label className="radio-row">
                  <Radio
                    className="mt-[3px]"
                    value="data"
                    aria-labelledby="rotate-method-data-label"
                    aria-describedby="rotate-method-data-help"
                  />
                  <span>
                    <strong id="rotate-method-data-label">{t('settings.methodData')}</strong>
                    <small id="rotate-method-data-help">{t('settings.methodDataHelp')}</small>
                  </span>
                </label>
              </RadioGroup>
            </fieldset>

            <div className="field">
              <Label htmlFor="setting-data-limit">{t('settings.dataLimitLabel')}</Label>
              <Input
                ref={limitRef}
                id="setting-data-limit"
                type="number"
                step="0.01"
                min="0"
                max="1000"
                inputMode="decimal"
                value={form.daily_data_limit_gb}
                aria-invalid={limitError ? 'true' : undefined}
                aria-describedby="setting-limit-help setting-limit-error"
                onChange={(event) => {
                  const value = event.target.value;
                  setForm((current) => ({
                    ...current,
                    daily_data_limit_gb: value,
                  }));
                  markDirty();
                }}
                onBlur={handleValidationBlur}
              />
              <p className="help-text" id="setting-limit-help">
                {t('settings.dataLimitHelp')}
              </p>
              {limitError && (
                <p className="error-text" id="setting-limit-error" role="alert">
                  {limitError}
                </p>
              )}
            </div>
          </div>

          <div className="inline-alert inline-alert-danger" role="alert" hidden={!error}>
            <strong>{t('settings.saveErrorTitle')}</strong>
            <p>{error}</p>
          </div>

          <CardFooter className="gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <Button type="submit" loading={saving} disabled={!dirty}>
                {t('settings.save')}
              </Button>
              <Button
                variant="outline"
                type="button"
                disabled={saving || isDefaultForm}
                onClick={handleReset}
              >
                {t('settings.restoreDefaults')}
              </Button>
            </div>
            <span className="meta-text" role="status">
              {dirty
                ? t('settings.unsaved')
                : savedAt !== null
                  ? t('settings.savedAt', { time: formatClock(savedAt) })
                  : ''}
            </span>
          </CardFooter>
        </Card>
      </form>

      <Card render={<article />} aria-labelledby="settings-data-title" className="mb-4">
        <CardHeader>
          <div>
            <p className="eyebrow">{t('settings.dataEyebrow')}</p>
            <CardTitle render={<h2 />} id="settings-data-title">
              {t('settings.dataTitle')}
            </CardTitle>
          </div>
        </CardHeader>
        <div className="px-5 py-2">
          <p className="meta-text mb-4">{t('settings.dataDescription')}</p>
          <div className="flex items-center justify-between border-t border-border pt-4">
            <div>
              <strong className="block text-sm">{t('settings.resetTitle')}</strong>
              <span className="text-[12px] text-(--text-secondary)">
                {t('settings.resetDescription')}
              </span>
            </div>
            <Button
              variant="outline"
              size="sm"
              type="button"
              loading={resettingUsage}
              disabled={resettingUsage}
              onClick={() => void resetUsage()}
            >
              {t('settings.resetToday')}
            </Button>
          </div>
        </div>
      </Card>

      <Card render={<article />} aria-labelledby="about-title">
        <CardHeader>
          <div>
            <p className="eyebrow">{t('settings.aboutEyebrow')}</p>
            <CardTitle render={<h2 />} id="about-title">
              {t('settings.aboutTitle')}
            </CardTitle>
          </div>
          <CardAction>
            <Badge tone="neutral" label="Demo" hidden={!app?.demo} />
          </CardAction>
        </CardHeader>
        <dl className="detail-list detail-list-compact">
          <div>
            <dt>{t('settings.version')}</dt>
            <dd>{version}</dd>
          </div>
          <div>
            <dt>{t('settings.dashboard')}</dt>
            <dd className="mono">{dashboardUrl}</dd>
          </div>
          <div>
            <dt>{t('settings.proxy')}</dt>
            <dd className="mono">{proxyUrl}</dd>
          </div>
          <div>
            <dt>{t('settings.dataDir')}</dt>
            <dd className="flex flex-wrap items-center gap-x-1.5 gap-y-1">
              <span className="mono">{shortDataDir(dataDir)}</span>
              <button
                className="icon-btn"
                type="button"
                aria-label={t('settings.copyPath')}
                title={t('settings.copyPath')}
                disabled={!app?.data_dir}
                onClick={() => void copy(dataDir, t('settings.pathCopied'))}
              >
                <Icon name="copy" />
              </button>
              <details className="w-full">
                <summary className="cursor-pointer text-sm text-(--text-secondary)">
                  {t('settings.showFullPath')}
                </summary>
                <span className="mono block break-all pt-1 text-[12px] leading-relaxed">
                  {dataDir}
                </span>
              </details>
            </dd>
          </div>
        </dl>
        <p className="meta-text">{t('settings.aboutNote')}</p>
      </Card>
    </section>
  );
}
