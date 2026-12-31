import { useEffect, useMemo, useState } from 'react';
import type { HistoryItem } from '../api/types';
import { Icon } from '../components/Icon';
import { HistoryMobileList, HistoryRows } from '../components/data/HistoryRows';
import { useDashboard } from '../app/providers/DashboardProvider';
import { useI18n } from '../app/providers/I18nProvider';
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from '../components/ui/empty';
import {
  SegmentedControl,
  SegmentedControlItem,
} from '../components/ui/segmented-control';
import {
  Table,
  TableBody,
  TableCaption,
  TableHead,
  TableHeader,
  TableRow,
} from '../components/ui/table';
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from '../components/ui/select';
import { Button } from '../components/ui/button';
import { Card, CardFooter } from '../components/ui/card';
import { Input } from '../components/ui/input';
import { Spinner } from '../components/ui/spinner';
import { TRIGGER_LABEL_KEYS } from '../lib/constants';
import { rotateAvailability } from '../lib/status';

type HistoryFilter = 'all' | 'success' | 'failed';

const FILTERS: Array<{ value: HistoryFilter; labelKey: string }> = [
  { value: 'all', labelKey: 'history.filterAll' },
  { value: 'success', labelKey: 'history.filterSuccess' },
  { value: 'failed', labelKey: 'history.filterFailed' },
];

const PAGE_SIZES = [10, 25, 50, 100] as const;

const PAGE_SIZE_ITEMS = PAGE_SIZES.map((size) => ({
  value: String(size),
  label: String(size),
}));

const TRIGGER_VALUES = ['manual', 'auto', 'api', 'legacy', 'other'] as const;

function csvCell(value: unknown): string {
  const text = value == null ? '' : String(value);
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** Downloads the filtered rows as CSV or JSON without touching the backend. */
function downloadHistory(rows: HistoryItem[], format: 'csv' | 'json'): void {
  const stamp = new Date().toISOString().slice(0, 10);
  let content: string;
  let mime: string;
  if (format === 'json') {
    content = JSON.stringify(rows, null, 2);
    mime = 'application/json';
  } else {
    const header = [
      'timestamp',
      'time',
      'trigger',
      'old_ip',
      'new_ip',
      'isp',
      'duration_sec',
      'status',
    ];
    const lines = rows.map((item) =>
      [
        item.ts,
        item.ts ? new Date(item.ts * 1000).toISOString() : '',
        item.trigger,
        item.old_ip,
        item.new_ip,
        item.isp,
        item.duration_sec,
        item.status,
      ]
        .map(csvCell)
        .join(','),
    );
    content = [header.join(','), ...lines].join('\r\n');
    mime = 'text/csv';
  }
  const blob = new Blob([content], { type: `${mime};charset=utf-8` });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `rotation-history-${stamp}.${format}`;
  document.body.append(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

export function HistoryPage() {
  const {
    status,
    history,
    historyLoaded,
    historyLoading,
    historyFailed,
    reloadHistory,
    clearingHistory,
    clearHistory,
    startRotation,
    rotatePending,
  } = useDashboard();
  const { t } = useI18n();
  const [filter, setFilter] = useState<HistoryFilter>('all');
  const [trigger, setTrigger] = useState('all');
  const [query, setQuery] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState('10');

  const triggerItems = useMemo(
    () => [
      { value: 'all', label: t('history.triggerAll') },
      ...TRIGGER_VALUES.map((value) => ({
        value,
        label: t(TRIGGER_LABEL_KEYS[value] ?? 'status.triggers.other'),
      })),
    ],
    [t],
  );

  const rows = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const fromTs = dateFrom ? new Date(`${dateFrom}T00:00:00`).getTime() / 1000 : null;
    const toTs = dateTo ? new Date(`${dateTo}T23:59:59.999`).getTime() / 1000 : null;
    return history.filter((item) => {
      if (filter !== 'all' && item.status !== filter) return false;
      if (trigger !== 'all' && (item.trigger ?? 'other') !== trigger) return false;
      if (
        needle &&
        ![item.old_ip, item.new_ip, item.isp].some((value) =>
          (value || '').toLowerCase().includes(needle),
        )
      ) {
        return false;
      }
      if (fromTs !== null && Number(item.ts) < fromTs) return false;
      if (toTs !== null && Number(item.ts) > toTs) return false;
      return true;
    });
  }, [dateFrom, dateTo, filter, history, query, trigger]);

  const historicalCount = history.length;
  const pageSizeValue = Number(pageSize);
  const totalPages = Math.max(1, Math.ceil(rows.length / pageSizeValue));
  const currentPage = Math.min(page, totalPages);
  const pageStart = (currentPage - 1) * pageSizeValue;
  const pageRows = rows.slice(pageStart, pageStart + pageSizeValue);
  const rangeStart = rows.length === 0 ? 0 : pageStart + 1;
  const rangeEnd = Math.min(pageStart + pageSizeValue, rows.length);

  useEffect(() => {
    if (page > totalPages) setPage(totalPages);
  }, [page, totalPages]);

  useEffect(() => {
    setPage(1);
  }, [filter, trigger, query, dateFrom, dateTo, pageSize]);

  const hasFilters =
    filter !== 'all' || trigger !== 'all' || query.trim() !== '' || dateFrom !== '' || dateTo !== '';

  const noHistory = historyLoaded && historicalCount === 0;
  const noMatches = historyLoaded && historicalCount > 0 && rows.length === 0;
  const showLoading = historyLoading && !historyLoaded;
  const showError = historyFailed && !historyLoaded;

  const availability = rotateAvailability(status, rotatePending);
  const rotateTitle = availability.reasonKey ? t(availability.reasonKey) : '';

  const clearFilters = () => {
    setFilter('all');
    setTrigger('all');
    setQuery('');
    setDateFrom('');
    setDateTo('');
  };

  return (
    <section className="page" data-page="history" aria-labelledby="page-title">
      <div className="page-lead">
        <p className="page-lead-text">{t('history.lead')}</p>
      </div>

      <div className="toolbar">
        <SegmentedControl
          aria-label={t('history.filterLabel')}
          className="max-sm:w-full"
          role="group"
        >
          {FILTERS.map((item) => (
            <SegmentedControlItem
              key={item.value}
              aria-pressed={filter === item.value ? 'true' : 'false'}
              className="max-sm:flex-1"
              data-checked={filter === item.value ? '' : undefined}
              onClick={() => setFilter(item.value)}
            >
              {t(item.labelKey)}
            </SegmentedControlItem>
          ))}
        </SegmentedControl>
        <div className="toolbar-end">
          <span className="meta-text">
            {hasFilters
              ? t('history.countFiltered', { shown: rows.length, total: historicalCount })
              : t('history.count', { count: historicalCount })}
          </span>
          <Button
            variant="destructive-outline"
            disabled={historicalCount === 0 || clearingHistory}
            loading={clearingHistory}
            onClick={() => void clearHistory()}
          >
            {clearingHistory ? null : <Icon name="trash" />}
            <span>{t('history.clear')}</span>
          </Button>
        </div>
      </div>

      <div className="toolbar toolbar-wrap max-[640px]:items-stretch" id="history-filters">
        <label className="flex min-w-0 flex-1 items-center gap-1.5 max-[640px]:w-full" htmlFor="history-search">
          <span className="visually-hidden">{t('history.searchLabel')}</span>
          <Input
            id="history-search"
            type="search"
            autoComplete="off"
            placeholder={t('history.searchPlaceholder')}
            value={query}
            onChange={(event) => setQuery(event.currentTarget.value)}
          />
        </label>
        <Select
          items={triggerItems}
          value={trigger}
          onValueChange={(value) => {
            if (value !== null) setTrigger(value);
          }}
        >
          <SelectTrigger
            id="history-trigger-filter"
            aria-label={t('history.triggerFilter')}
            className="w-auto min-w-[140px] max-[640px]:w-full"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectPopup>
            {triggerItems.map((item) => (
              <SelectItem key={item.value} value={item.value}>
                {item.label}
              </SelectItem>
            ))}
          </SelectPopup>
        </Select>
        <div className="flex items-center gap-1.5 max-[640px]:w-full">
          <Input
            id="history-date-from"
            type="date"
            aria-label={t('history.fromDate')}
            title={t('history.fromDate')}
            value={dateFrom}
            onChange={(event) => setDateFrom(event.currentTarget.value)}
          />
          <span aria-hidden="true" className="text-muted-foreground">
            –
          </span>
          <Input
            id="history-date-to"
            type="date"
            aria-label={t('history.toDate')}
            title={t('history.toDate')}
            value={dateTo}
            onChange={(event) => setDateTo(event.currentTarget.value)}
          />
        </div>
        <div className="toolbar-end max-[640px]:ml-0 max-[640px]:justify-start">
          {hasFilters ? (
            <Button variant="ghost" size="sm" type="button" onClick={clearFilters}>
              {t('actions.clearFilters')}
            </Button>
          ) : null}
          <Button
            variant="outline"
            size="sm"
            type="button"
            disabled={rows.length === 0}
            onClick={() => downloadHistory(rows, 'csv')}
          >
            {t('actions.exportCsv')}
          </Button>
          <Button
            variant="outline"
            size="sm"
            type="button"
            disabled={rows.length === 0}
            onClick={() => downloadHistory(rows, 'json')}
          >
            {t('actions.exportJson')}
          </Button>
        </div>
      </div>

      <Card render={<article />} aria-labelledby="history-table-title">
        <h2 className="visually-hidden" id="history-table-title">
          {t('history.tableTitle')}
        </h2>
        {showError ? (
          <Empty>
            <EmptyMedia variant="icon">
              <Icon name="alert" />
            </EmptyMedia>
            <EmptyHeader>
              <EmptyTitle>{t('history.loadFailedTitle')}</EmptyTitle>
              <EmptyDescription>{t('history.loadFailedBody')}</EmptyDescription>
            </EmptyHeader>
            <Button className="mt-1" variant="outline" onClick={() => void reloadHistory()}>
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
            <span>{t('history.loading')}</span>
          </div>
        ) : noHistory || noMatches ? (
          <Empty>
            <EmptyMedia variant="icon">
              <Icon name="history" />
            </EmptyMedia>
            <EmptyHeader>
              <EmptyTitle>
                {noMatches ? t('history.emptyFilteredTitle') : t('history.emptyTitle')}
              </EmptyTitle>
              <EmptyDescription>
                {noMatches
                  ? t('history.emptyFilteredDescription')
                  : t('history.emptyDescription')}
              </EmptyDescription>
            </EmptyHeader>
            {noHistory ? (
              <Button
                className="mt-1"
                disabled={!availability.canRotate}
                title={rotateTitle}
                onClick={() => void startRotation()}
              >
                {t('history.rotateNow')}
              </Button>
            ) : (
              <Button className="mt-1" variant="outline" onClick={clearFilters}>
                {t('actions.clearFilters')}
              </Button>
            )}
          </Empty>
        ) : (
          <>
            <div className="max-[640px]:hidden">
              <Table className="min-w-[780px]">
                <TableCaption className="visually-hidden">
                  {t('history.tableCaption')}
                </TableCaption>
                <TableHeader>
                  <TableRow>
                    <TableHead scope="col">{t('history.colTime')}</TableHead>
                    <TableHead scope="col">{t('history.colTrigger')}</TableHead>
                    <TableHead scope="col">{t('history.colOldIp')}</TableHead>
                    <TableHead scope="col">{t('history.colNewIp')}</TableHead>
                    <TableHead scope="col">{t('history.colIsp')}</TableHead>
                    <TableHead scope="col">{t('history.colDuration')}</TableHead>
                    <TableHead scope="col">{t('history.colStatus')}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  <HistoryRows items={pageRows} />
                </TableBody>
              </Table>
            </div>
            <div className="min-[641px]:hidden">
              <HistoryMobileList items={pageRows} />
            </div>

            {rows.length > 0 ? (
              <CardFooter
                className="max-[640px]:flex-col max-[640px]:items-start"
                render={<nav aria-label={t('history.paginationLabel')} />}
              >
                <div className="flex flex-wrap items-center gap-3">
                  <span
                    className="text-sm text-muted-foreground"
                    aria-live="polite"
                  >
                    {t('history.range', {
                      start: rangeStart,
                      end: rangeEnd,
                      total: rows.length,
                    })}
                  </span>
                  <div className="flex items-center gap-1.5">
                    <span
                      className="whitespace-nowrap text-sm text-muted-foreground"
                      id="history-page-size-label"
                    >
                      {t('history.pageSize')}
                    </span>
                    <Select
                      items={PAGE_SIZE_ITEMS}
                      value={pageSize}
                      onValueChange={(value) => {
                        if (value !== null) setPageSize(value);
                      }}
                    >
                      <SelectTrigger
                        id="history-page-size"
                        aria-labelledby="history-page-size-label"
                        className="h-[30px] w-auto min-w-[74px]"
                      >
                        <SelectValue />
                      </SelectTrigger>
                      <SelectPopup>
                        {PAGE_SIZES.map((size) => (
                          <SelectItem key={size} value={String(size)}>
                            {size}
                          </SelectItem>
                        ))}
                      </SelectPopup>
                    </Select>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <span className="text-sm text-muted-foreground">
                    {t('history.pageOf', { page: currentPage, total: totalPages })}
                  </span>
                  <Button
                    variant="outline"
                    size="icon-sm"
                    aria-label={t('history.previousPage')}
                    disabled={currentPage === 1}
                    onClick={() => setPage(Math.max(1, currentPage - 1))}
                    className="pointer-coarse:min-h-11 pointer-coarse:min-w-11"
                  >
                    <Icon name="chevron-left" />
                  </Button>
                  <Button
                    variant="outline"
                    size="icon-sm"
                    aria-label={t('history.nextPage')}
                    disabled={currentPage === totalPages}
                    onClick={() => setPage(Math.min(totalPages, currentPage + 1))}
                    className="pointer-coarse:min-h-11 pointer-coarse:min-w-11"
                  >
                    <Icon name="chevron-right" />
                  </Button>
                </div>
              </CardFooter>
            ) : null}
          </>
        )}
      </Card>
    </section>
  );
}
