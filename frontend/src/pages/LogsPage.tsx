import { useEffect, useMemo, useRef, useState } from 'react';
import { Icon } from '../components/Icon';
import { LogList } from '../components/data/LogList';
import { Button } from '../components/ui/button';
import { Card } from '../components/ui/card';
import { Checkbox } from '../components/ui/checkbox';
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from '../components/ui/empty';
import { Input } from '../components/ui/input';
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from '../components/ui/select';
import { Spinner } from '../components/ui/spinner';
import { useDashboard } from '../app/providers/DashboardProvider';
import { useI18n } from '../app/providers/I18nProvider';
import { isEditableTarget } from '../app/hooks/useGlobalShortcuts';

const LEVELS = [
  { value: 'all', labelKey: 'logs.all' },
  { value: 'info', labelKey: 'logs.info' },
  { value: 'success', labelKey: 'logs.success' },
  { value: 'warning', labelKey: 'logs.warning' },
  { value: 'error', labelKey: 'logs.error' },
  { value: 'debug', labelKey: 'logs.debug' },
];

/** Distance from the bottom (px) that still counts as "following". */
const FOLLOW_THRESHOLD = 24;

export function LogsPage() {
  const {
    logs,
    logsLoaded,
    logsLoading,
    logsFailed,
    reloadLogs,
    clearingLogs,
    clearLogs,
  } = useDashboard();
  const { t } = useI18n();
  const [level, setLevel] = useState('all');
  const [query, setQuery] = useState('');
  const [follow, setFollow] = useState(true);
  const consoleRef = useRef<HTMLDivElement | null>(null);
  const searchRef = useRef<HTMLInputElement | null>(null);

  const items = useMemo(() => {
    const normalized = query.trim().toLowerCase();
    return logs.filter((item) => {
      if (level !== 'all' && item.level !== level) return false;
      if (!normalized) return true;
      return `${item.message || ''} ${item.source || ''}`.toLowerCase().includes(normalized);
    });
  }, [level, logs, query]);

  const filtersActive = level !== 'all' || query.trim() !== '';
  const total = logs.length;
  const empty = logsLoaded && items.length === 0;
  const showLoading = logsLoading && !logsLoaded;
  const showError = logsFailed && !logsLoaded;

  // Only auto-scroll while the reader is following; scrolling up pauses it.
  useEffect(() => {
    if (!follow) return;
    const element = consoleRef.current;
    if (element) element.scrollTop = element.scrollHeight;
  }, [follow, items]);

  // `/` jumps to the log search field.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) return;
      if (event.key !== '/' || event.ctrlKey || event.metaKey || event.altKey) return;
      if (isEditableTarget(event.target)) return;
      const input = searchRef.current;
      if (!input) return;
      event.preventDefault();
      input.focus();
      input.select();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);

  const jumpToLatest = () => {
    setFollow(true);
    const element = consoleRef.current;
    if (element) element.scrollTop = element.scrollHeight;
  };

  return (
    <section className="page" data-page="logs" aria-labelledby="page-title">
      <div className="page-lead">
        <p className="page-lead-text">{t('logs.lead')}</p>
      </div>

      <div className="toolbar toolbar-wrap">
        <div className="flex items-center gap-1.5 max-[640px]:w-full max-[640px]:flex-col max-[640px]:items-start">
          <span
            id="log-level-label"
            className="whitespace-nowrap text-sm font-medium text-(--text-secondary)"
          >
            {t('logs.level')}
          </span>
          <Select
            items={LEVELS.map((item) => ({
              value: item.value,
              label: t(item.labelKey),
            }))}
            value={level}
            onValueChange={(value) => {
              if (value !== null) setLevel(value);
            }}
          >
            <SelectTrigger
              id="log-level"
              aria-labelledby="log-level-label"
              className="w-auto min-w-[150px] max-[640px]:w-full"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectPopup>
              {LEVELS.map((item) => (
                <SelectItem key={item.value} value={item.value}>
                  {t(item.labelKey)}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
        </div>
        <label
          className="flex items-center gap-1.5 max-[640px]:w-full max-[640px]:flex-col max-[640px]:items-start"
          htmlFor="log-search"
        >
          <span className="whitespace-nowrap text-sm font-medium text-(--text-secondary)">
            {t('logs.search')}
          </span>
          <Input
            ref={searchRef}
            id="log-search"
            type="search"
            placeholder={t('logs.searchPlaceholder')}
            autoComplete="off"
            className="w-auto min-w-[220px] max-[640px]:w-full"
            value={query}
            onChange={(event) => setQuery(event.currentTarget.value)}
          />
        </label>
        <label
          className="flex min-h-9 cursor-pointer items-center gap-1.5 whitespace-nowrap text-sm text-(--text-secondary) pointer-coarse:min-h-11"
          htmlFor="log-follow"
        >
          <Checkbox
            id="log-follow"
            checked={follow}
            aria-labelledby="log-follow-label"
            onCheckedChange={(checked) => setFollow(checked)}
          />
          <span id="log-follow-label">{t('logs.follow')}</span>
        </label>
        <div className="toolbar-end">
          <span className="meta-text">
            {items.length === total
              ? t('logs.count', { count: total })
              : t('logs.countFiltered', { shown: items.length, total })}
          </span>
          <Button
            variant="destructive-outline"
            loading={clearingLogs}
            onClick={() => void clearLogs()}
          >
            {clearingLogs ? null : <Icon name="trash" />}
            <span>{t('logs.clear')}</span>
          </Button>
        </div>
      </div>

      <Card render={<article />} flush aria-labelledby="log-console-title">
        <h2 className="visually-hidden" id="log-console-title">
          {t('logs.tableTitle')}
        </h2>
        {showError ? (
          <Empty>
            <EmptyMedia variant="icon">
              <Icon name="alert" />
            </EmptyMedia>
            <EmptyHeader>
              <EmptyTitle>{t('logs.loadFailedTitle')}</EmptyTitle>
              <EmptyDescription>{t('logs.loadFailedBody')}</EmptyDescription>
            </EmptyHeader>
            <Button className="mt-1" variant="outline" onClick={() => void reloadLogs()}>
              <Icon name="refresh" />
              {t('actions.retry')}
            </Button>
          </Empty>
        ) : showLoading ? (
          <div
            className="flex items-center justify-center gap-2 px-4 py-12 text-sm text-muted-foreground"
            role="status"
          >
            <Spinner className="size-4" />
            <span>{t('logs.loading')}</span>
          </div>
        ) : (
          <>
            <div
              className="log-console"
              ref={consoleRef}
              tabIndex={0}
              aria-label={t('logs.ariaLabel')}
              onScroll={(event) => {
                const element = event.currentTarget;
                const atBottom =
                  element.scrollHeight - element.scrollTop - element.clientHeight <=
                  FOLLOW_THRESHOLD;
                if (atBottom && !follow) setFollow(true);
                else if (!atBottom && follow) setFollow(false);
              }}
            >
              {items.length > 0 ? (
                <LogList items={items} ariaLabel={t('logs.ariaLabel')} />
              ) : null}
              {empty ? (
                <Empty className="gap-2 px-5 py-12 text-(--text-inverse)">
                  <EmptyMedia
                    className="mb-1 bg-white/8 text-(--text-inverse)"
                    variant="icon"
                  >
                    <Icon name="terminal" />
                  </EmptyMedia>
                  <EmptyHeader>
                    <EmptyTitle className="text-(--text-inverse)">
                      {filtersActive ? t('logs.emptyFilteredTitle') : t('logs.emptyTitle')}
                    </EmptyTitle>
                    <EmptyDescription className="text-(--log-time)">
                      {filtersActive
                        ? t('logs.emptyFilteredDescription')
                        : t('logs.emptyDescription')}
                    </EmptyDescription>
                  </EmptyHeader>
                </Empty>
              ) : null}
            </div>
            {!follow && items.length > 0 ? (
              <Button
                className="absolute right-4 bottom-4 shadow-[var(--shadow-overlay)]"
                id="log-jump-latest"
                size="sm"
                type="button"
                onClick={jumpToLatest}
              >
                <Icon name="arrow-right" className="rotate-90" />
                <span>{t('actions.jumpToLatest')}</span>
              </Button>
            ) : null}
          </>
        )}
      </Card>
    </section>
  );
}
