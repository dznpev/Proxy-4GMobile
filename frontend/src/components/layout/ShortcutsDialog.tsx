import { useEffect, useRef, type ReactNode } from 'react';
import { useI18n } from '../../app/providers/I18nProvider';
import { Icon } from '../Icon';
import { Button } from '../ui/button';

interface ShortcutsDialogProps {
  open: boolean;
  onClose: () => void;
}

function Kbd({ children }: { children: ReactNode }) {
  return (
    <kbd className="inline-flex min-w-6 items-center justify-center rounded-[5px] border border-border bg-(--surface-raised) px-1.5 py-0.5 font-mono text-xs font-semibold text-foreground shadow-[var(--shadow-1)]">
      {children}
    </kbd>
  );
}

function ShortcutRow({
  keys,
  label,
}: {
  keys: ReactNode;
  label: string;
}) {
  return (
    <li className="flex items-center justify-between gap-4 py-1.5">
      <span className="text-sm text-(--text-secondary)">{label}</span>
      <span className="flex shrink-0 items-center gap-1">{keys}</span>
    </li>
  );
}

/**
 * Keyboard shortcut reference (`?`). Focus moves to Close on open, Escape or
 * the backdrop closes it, and focus returns to the opener afterwards.
 */
export function ShortcutsDialog({ open, onClose }: ShortcutsDialogProps) {
  const { t } = useI18n();
  const closeRef = useRef<HTMLButtonElement | null>(null);
  const openerRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!open) return;
    openerRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const timer = window.setTimeout(() => closeRef.current?.focus(), 0);
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' || (event.key === '?' && !event.repeat)) {
        event.preventDefault();
        onClose();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('keydown', onKeyDown);
      const opener = openerRef.current;
      if (opener?.isConnected) opener.focus();
    };
  }, [onClose, open]);

  if (!open) return null;

  const navItems: Array<{ key: string; label: string }> = [
    { key: 'g o', label: t('shortcuts.goOverview') },
    { key: 'g d', label: t('shortcuts.goDevice') },
    { key: 'g h', label: t('shortcuts.goHistory') },
    { key: 'g l', label: t('shortcuts.goLogs') },
    { key: 'g a', label: t('shortcuts.goApi') },
    { key: 'g s', label: t('shortcuts.goSettings') },
  ];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        aria-describedby="shortcuts-desc"
        aria-labelledby="shortcuts-title"
        aria-modal="true"
        className="w-full max-w-md rounded-[var(--app-radius-xl)] border border-border bg-card p-5 text-card-foreground shadow-[var(--shadow-overlay)]"
        role="dialog"
      >
        <div className="mb-3 flex items-start justify-between gap-3">
          <div>
            <h2 className="text-2xl font-semibold tracking-[-0.012em]" id="shortcuts-title">
              {t('shortcuts.title')}
            </h2>
            <p className="mt-1 text-sm text-muted-foreground" id="shortcuts-desc">
              {t('shortcuts.description')}
            </p>
          </div>
          <Button
            ref={closeRef}
            aria-label={t('shortcuts.close')}
            size="icon-sm"
            type="button"
            variant="ghost"
            onClick={onClose}
          >
            <Icon name="close" />
          </Button>
        </div>

        <h3 className="mb-1 text-xs font-semibold uppercase tracking-[0.06em] text-muted-foreground">
          {t('shortcuts.navigation')}
        </h3>
        <p className="mb-2 text-sm text-muted-foreground">{t('shortcuts.sequenceHint')}</p>
        <ul className="mb-4 border-y border-border py-1">
          {navItems.map((item) => (
            <ShortcutRow
              key={item.key}
              keys={item.key.split(' ').map((part, index) => (
                <span className="flex items-center gap-1" key={part}>
                  {index > 0 ? <span className="text-xs text-muted-foreground">+</span> : null}
                  <Kbd>{part}</Kbd>
                </span>
              ))}
              label={item.label}
            />
          ))}
        </ul>

        <h3 className="mb-1 text-xs font-semibold uppercase tracking-[0.06em] text-muted-foreground">
          {t('shortcuts.actions')}
        </h3>
        <ul className="border-t border-border pt-1">
          <ShortcutRow
            keys={
              <>
                <Kbd>Alt</Kbd>
                <span className="text-xs text-muted-foreground">+</span>
                <Kbd>R</Kbd>
              </>
            }
            label={t('shortcuts.rotate')}
          />
          <ShortcutRow
            keys={<Kbd>/</Kbd>}
            label={t('shortcuts.focusSearch')}
          />
          <ShortcutRow
            keys={
              <>
                <Kbd>Ctrl</Kbd>
                <span className="text-xs text-muted-foreground">/</span>
                <Kbd>⌘</Kbd>
                <span className="text-xs text-muted-foreground">+</span>
                <Kbd>Enter</Kbd>
              </>
            }
            label={t('shortcuts.saveSettings')}
          />
          <ShortcutRow keys={<Kbd>?</Kbd>} label={t('shortcuts.title')} />
        </ul>
      </div>
    </div>
  );
}
