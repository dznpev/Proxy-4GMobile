import { useState } from 'react';
import { useCopy } from '../app/hooks/useCopy';
import { useConfirm } from '../app/providers/ConfirmProvider';
import { useDashboard, type TokenError } from '../app/providers/DashboardProvider';
import { useI18n } from '../app/providers/I18nProvider';
import { formatClock } from '../lib/format';
import { Icon } from './Icon';
import { Button } from './ui/button';

interface TokenRowProps {
  value: string | null;
  available: boolean;
  loading?: boolean;
  error?: TokenError;
  onRetry?: () => Promise<boolean> | void;
  showRegenerate?: boolean;
}

const MASK = '•'.repeat(12);

/**
 * Read-only rotate token with reveal, copy, and optional regenerate.
 *
 * Copy always writes the real token, even while the value is masked, so the
 * mask protects against shoulder surfing rather than against the user. The
 * copy toast never repeats the secret.
 */
export function TokenRow({
  value,
  available,
  loading = false,
  error = null,
  onRetry,
  showRegenerate = false,
}: TokenRowProps) {
  const { t } = useI18n();
  const copy = useCopy();
  const { confirmAction } = useConfirm();
  const { regenerateToken } = useDashboard();
  const [revealed, setRevealed] = useState(false);
  const [regenerating, setRegenerating] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [savedAt, setSavedAt] = useState<number | null>(null);

  if (!available) {
    if (loading) {
      return <p className="meta-text">{t('apiDocs.token.loading')}</p>;
    }
    if (error === 'loopback') {
      return (
        <div className="flex flex-col gap-1">
          <p className="meta-text">{t('apiDocs.token.unavailable')}</p>
          <p className="meta-text">{t('apiDocs.token.loopbackOnly')}</p>
        </div>
      );
    }
    return (
      <div className="flex flex-col items-start gap-1.5">
        <p className="meta-text">{t('apiDocs.token.unavailable')}</p>
        <p className="meta-text">{t('apiDocs.token.unavailableHint')}</p>
        {onRetry ? (
          <Button
            size="sm"
            type="button"
            variant="outline"
            loading={retrying}
            onClick={() => {
              setRetrying(true);
              Promise.resolve(onRetry()).finally(() => setRetrying(false));
            }}
          >
            {retrying ? null : <Icon name="refresh" />}
            <span>{t('actions.retry')}</span>
          </Button>
        ) : null}
      </div>
    );
  }

  const handleRegenerate = async () => {
    const confirmed = await confirmAction({
      title: t('apiDocs.token.regenerateConfirmTitle'),
      description: t('apiDocs.token.regenerateConfirmBody'),
    });
    if (!confirmed) return;

    setRegenerating(true);
    try {
      const ok = await regenerateToken();
      if (ok) {
        setRevealed(false);
        setSavedAt(Date.now() / 1000);
      }
    } finally {
      setRegenerating(false);
    }
  };

  return (
    <div className="flex flex-col gap-2">
      <div className="endpoint-row">
        <div className="endpoint-copy">
          <code>{value ? (revealed ? value : MASK) : '—'}</code>
        </div>
        <button
          className="icon-btn"
          type="button"
          aria-label={revealed ? t('apiDocs.token.hide') : t('apiDocs.token.show')}
          aria-pressed={revealed}
          title={revealed ? t('apiDocs.token.hide') : t('apiDocs.token.show')}
          disabled={!value}
          onClick={() => setRevealed((current) => !current)}
        >
          <Icon name={revealed ? 'eye-off' : 'eye'} />
        </button>
        <button
          className="icon-btn"
          type="button"
          aria-label={t('apiDocs.token.copy')}
          title={t('apiDocs.token.copy')}
          disabled={!value}
          onClick={() => {
            if (value) {
              void copy(value, t('apiDocs.token.copied'), { sensitive: true });
            }
          }}
        >
          <Icon name="copy" />
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <p className="meta-text flex-1">{t('apiDocs.token.description')}</p>
        {showRegenerate ? (
          <Button
            variant="outline"
            size="sm"
            loading={regenerating}
            disabled={regenerating}
            onClick={() => void handleRegenerate()}
          >
            {t('apiDocs.token.regenerate')}
          </Button>
        ) : null}
      </div>

      {savedAt !== null ? (
        <p className="meta-text" role="status">
          {t('apiDocs.token.savedAt', { time: formatClock(savedAt) })}
        </p>
      ) : null}
    </div>
  );
}
