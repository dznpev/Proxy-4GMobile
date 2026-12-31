import type { HistoryItem } from '../../api/types';
import { TRIGGER_LABEL_KEYS } from '../../lib/constants';
import { formatDateTime, formatDuration } from '../../lib/format';
import { historyStatusBadge } from '../../lib/status';
import { useCopy } from '../../app/hooks/useCopy';
import { useI18n } from '../../app/providers/I18nProvider';
import { Icon } from '../Icon';
import { Badge } from '../ui/Badge';

interface HistoryRowsProps {
  items: HistoryItem[];
  compact?: boolean;
}

function CopyIpButton({ value }: { value: string | null }) {
  const { t } = useI18n();
  const copy = useCopy();
  if (!value) return null;
  return (
    <button
      className="icon-btn icon-btn-sm"
      type="button"
      aria-label={`${t('actions.copyIp')} ${value}`}
      title={t('actions.copyIp')}
      onClick={(event) => {
        event.preventDefault();
        void copy(value);
      }}
    >
      <Icon name="copy" />
    </button>
  );
}

export function HistoryRows({ items, compact = false }: HistoryRowsProps) {
  const { t } = useI18n();

  return (
    <>
      {items.map((item, index) => {
        const badge = historyStatusBadge(item.status, t);
        const time = formatDateTime(item.ts);
        const triggerKey = TRIGGER_LABEL_KEYS[item.trigger] ?? 'status.triggers.other';
        return (
          <tr key={item.id ?? `${item.ts}-${index}`}>
            <td className="mono text-sm text-foreground" title={time}>
              {time}
            </td>
            {compact ? null : <td>{t(triggerKey)}</td>}
            {compact ? null : (
              <td className="mono text-sm text-foreground">
                <span className="inline-flex items-center gap-1">
                  {item.old_ip || '—'}
                  <CopyIpButton value={item.old_ip} />
                </span>
              </td>
            )}
            <td className="mono text-sm text-foreground">
              <span className="inline-flex items-center gap-1">
                {item.new_ip || '—'}
                {compact ? null : <CopyIpButton value={item.new_ip} />}
              </span>
            </td>
            <td>{item.isp || '—'}</td>
            {compact ? null : <td>{formatDuration(item.duration_sec)}</td>}
            <td>
              <Badge
                tone={badge.tone}
                label={badge.label}
                icon={badge.icon}
                size="sm"
              />
            </td>
          </tr>
        );
      })}
    </>
  );
}

/**
 * Phone layout for history rows: each rotation shows its time, new IP, and
 * status up front, with the remaining columns behind a Details disclosure so
 * nothing hides in a horizontal scroll.
 */
export function HistoryMobileList({ items }: { items: HistoryItem[] }) {
  const { t } = useI18n();

  return (
    <ul className="divide-y divide-border">
      {items.map((item, index) => {
        const badge = historyStatusBadge(item.status, t);
        const triggerKey = TRIGGER_LABEL_KEYS[item.trigger] ?? 'status.triggers.other';
        return (
          <li className="py-3 first:pt-1 last:pb-1" key={item.id ?? `${item.ts}-${index}`}>
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="flex flex-wrap items-center gap-1 font-mono text-sm font-medium text-foreground">
                  <span className="break-all">{item.new_ip || '—'}</span>
                  <CopyIpButton value={item.new_ip} />
                </p>
                <p className="meta-text mt-0.5">{formatDateTime(item.ts)}</p>
              </div>
              <Badge
                tone={badge.tone}
                label={badge.label}
                icon={badge.icon}
                size="sm"
                className="mt-0.5"
              />
            </div>
            <details className="mt-1">
              <summary className="cursor-pointer text-sm font-medium text-(--text-secondary)">
                {t('history.details')}
              </summary>
              <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-2">
                <div>
                  <dt className="text-xs font-semibold uppercase tracking-[0.045em] text-muted-foreground">
                    {t('history.colOldIp')}
                  </dt>
                  <dd className="flex flex-wrap items-center gap-1 font-mono text-sm text-foreground">
                    <span className="break-all">{item.old_ip || '—'}</span>
                    <CopyIpButton value={item.old_ip} />
                  </dd>
                </div>
                <div>
                  <dt className="text-xs font-semibold uppercase tracking-[0.045em] text-muted-foreground">
                    {t('history.colTrigger')}
                  </dt>
                  <dd className="text-sm text-foreground">{t(triggerKey)}</dd>
                </div>
                <div>
                  <dt className="text-xs font-semibold uppercase tracking-[0.045em] text-muted-foreground">
                    {t('history.colIsp')}
                  </dt>
                  <dd className="text-sm text-foreground">{item.isp || '—'}</dd>
                </div>
                <div>
                  <dt className="text-xs font-semibold uppercase tracking-[0.045em] text-muted-foreground">
                    {t('history.colDuration')}
                  </dt>
                  <dd className="text-sm text-foreground">
                    {formatDuration(item.duration_sec)}
                  </dd>
                </div>
              </dl>
            </details>
          </li>
        );
      })}
    </ul>
  );
}
