import { createRoot } from 'react-dom/client';
import { App } from './app/App';
import { I18nProvider } from './app/providers/I18nProvider';
import { DEFAULT_LOCALE, isLocale, translate } from './lib/i18n';
import { setFormatLocale } from './lib/format';
import type { Locale } from './locales/en';
import './styles/index.css';

const STORAGE_KEYS = ['preferred_language', 'language'] as const;

interface BootLocale {
  locale: Locale;
  persist: boolean;
}

function readStoredLocale(): Locale | null {
  try {
    for (const key of STORAGE_KEYS) {
      const stored = window.localStorage.getItem(key);
      if (isLocale(stored)) return stored;
    }
  } catch {
    // localStorage can be unavailable; fall through to the backend language.
  }
  return null;
}

function persistLocale(locale: Locale): void {
  try {
    for (const key of STORAGE_KEYS) window.localStorage.setItem(key, locale);
  } catch {
    // Persisting is best-effort; the in-memory locale still applies.
  }
}

/**
 * Resolves the UI language before the first paint so the shell never flashes
 * English for a Vietnamese user (or the reverse). An explicit local choice
 * wins; otherwise the backend setting is the source of truth, with the
 * browser language and English as fallbacks while the service starts up.
 */
async function resolveBootLocale(): Promise<BootLocale> {
  const stored = readStoredLocale();
  if (stored) return { locale: stored, persist: false };

  try {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 1500);
    try {
      const response = await fetch('/api/settings', {
        cache: 'no-store',
        credentials: 'same-origin',
        signal: controller.signal,
      });
      if (response.ok) {
        const payload = (await response.json()) as {
          settings?: { language?: unknown };
        };
        const language = payload?.settings?.language;
        if (isLocale(language)) return { locale: language, persist: true };
      }
    } finally {
      window.clearTimeout(timer);
    }
  } catch {
    // Offline or warming up: fall back to the browser language.
  }

  const browser = window.navigator.language?.toLowerCase() ?? '';
  return { locale: browser.startsWith('vi') ? 'vi' : DEFAULT_LOCALE, persist: false };
}

const container = document.getElementById('root');
if (!container) {
  const fallbackStored = readStoredLocale() ?? DEFAULT_LOCALE;
  throw new Error(translate(fallbackStored, 'boot.missingRoot'));
}

void resolveBootLocale().then(({ locale, persist }) => {
  if (persist) persistLocale(locale);
  document.documentElement.lang = locale;
  setFormatLocale(locale);
  createRoot(container).render(
    <I18nProvider initialLocale={locale}>
      <App />
    </I18nProvider>,
  );
});
