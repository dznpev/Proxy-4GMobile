import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import type { Tone } from '../api/types';
import { Icon } from '../components/Icon';
import { TokenRow } from '../components/TokenRow';
import { ApiDocsToc } from '../components/api-docs/ApiDocsToc';
import { MethodBadge } from '../components/api-docs/MethodBadge';
import { Badge } from '../components/ui/Badge';
import { Card, CardHeader, CardTitle } from '../components/ui/card';
import {
  SegmentedControl,
  SegmentedControlItem,
} from '../components/ui/segmented-control';
import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '../components/ui/table';
import { useCopy } from '../app/hooks/useCopy';
import { useDashboard } from '../app/providers/DashboardProvider';
import { useI18n } from '../app/providers/I18nProvider';

interface EndpointRow {
  method: string;
  path: string;
  descriptionKey: string;
  token?: boolean;
}

interface EndpointGroup {
  key: string;
  labelKey: string;
  rows: EndpointRow[];
}

/** Cells in one endpoint row: method, path, description, token. */
const COLUMN_COUNT = 4;

/** Endpoint catalogue in reading order: session, rotation, device, settings, upkeep. */
const ENDPOINT_GROUPS: EndpointGroup[] = [
  {
    key: 'session',
    labelKey: 'apiDocs.groups.groupSession',
    rows: [
      { method: 'GET', path: '/api/status', descriptionKey: 'apiDocs.epStatus' },
      { method: 'GET', path: '/api/health', descriptionKey: 'apiDocs.epHealth' },
      { method: 'GET', path: '/api/logs', descriptionKey: 'apiDocs.epLogs' },
      { method: 'POST', path: '/api/check', descriptionKey: 'apiDocs.epCheck' },
    ],
  },
  {
    key: 'rotation',
    labelKey: 'apiDocs.groups.groupRotation',
    rows: [
      {
        method: 'GET',
        path: '/api/rotate',
        descriptionKey: 'apiDocs.epRotate',
        token: true,
      },
      { method: 'GET', path: '/api/history', descriptionKey: 'apiDocs.epHistory' },
    ],
  },
  {
    key: 'device',
    labelKey: 'apiDocs.groups.groupDevice',
    rows: [
      {
        method: 'POST',
        path: '/api/device/reconnect',
        descriptionKey: 'apiDocs.epReconnect',
      },
      {
        method: 'POST',
        path: '/api/device/battery/charge',
        descriptionKey: 'apiDocs.epBattery',
      },
    ],
  },
  {
    key: 'settings',
    labelKey: 'apiDocs.groups.groupSettings',
    rows: [
      {
        method: 'GET',
        path: '/api/settings',
        descriptionKey: 'apiDocs.epSettingsGet',
      },
      {
        method: 'PATCH',
        path: '/api/settings',
        descriptionKey: 'apiDocs.epSettingsPatch',
      },
    ],
  },
  {
    key: 'maintenance',
    labelKey: 'apiDocs.groups.groupMaintenance',
    rows: [
      {
        method: 'POST',
        path: '/api/usage/reset',
        descriptionKey: 'apiDocs.epUsageReset',
      },
      {
        method: 'POST',
        path: '/api/history/clear',
        descriptionKey: 'apiDocs.epHistoryClear',
      },
      {
        method: 'POST',
        path: '/api/logs/clear',
        descriptionKey: 'apiDocs.epLogsClear',
      },
      {
        method: 'POST',
        path: '/api/proxy/restart',
        descriptionKey: 'apiDocs.epProxyRestart',
      },
    ],
  },
];

/** Page sections in reading order, shared by the TOC and scroll tracking. */
const SECTIONS = [
  { id: 'token', titleKey: 'apiDocs.token.title' },
  { id: 'endpoints', titleKey: 'apiDocs.endpoints.title' },
  { id: 'errors', titleKey: 'apiDocs.errors.errorsTitle' },
  { id: 'examples', titleKey: 'apiDocs.examples.examplesTitle' },
  { id: 'security', titleKey: 'apiDocs.security.securityTitle' },
] as const;

type SectionId = (typeof SECTIONS)[number]['id'];

const SECTION_IDS = new Set<string>(SECTIONS.map((section) => section.id));

function resolveSectionId(value: string | null): SectionId | null {
  const id = value === 'rotate' ? 'token' : value;
  return id && SECTION_IDS.has(id) ? (id as SectionId) : null;
}

interface ErrorCode {
  status: string;
  code: string;
  descriptionKey: string;
  tone: Tone;
}

/** API error codes, all pinned by backend tests; 403/405 belong to the token routes. */
const ERROR_CODES: ErrorCode[] = [
  { status: '401', code: 'token_required', descriptionKey: 'apiDocs.errors.errTokenRequired', tone: 'danger' },
  { status: '401', code: 'invalid_token', descriptionKey: 'apiDocs.errors.errInvalidToken', tone: 'danger' },
  { status: '403', code: 'forbidden', descriptionKey: 'apiDocs.errors.errForbidden', tone: 'danger' },
  { status: '409', code: 'busy', descriptionKey: 'apiDocs.errors.errBusy', tone: 'warning' },
  { status: '409', code: 'not_connected', descriptionKey: 'apiDocs.errors.errNotConnected', tone: 'warning' },
  { status: '502', code: 'upstream_error', descriptionKey: 'apiDocs.errors.errUpstream', tone: 'danger' },
  { status: '504', code: 'rotate_timeout', descriptionKey: 'apiDocs.errors.errTimeout', tone: 'danger' },
  { status: '405', code: 'method_not_allowed', descriptionKey: 'apiDocs.errors.errMethod', tone: 'warning' },
];

const EXAMPLE_LABELS = [
  'apiDocs.examples.exampleText',
  'apiDocs.examples.exampleHeader',
  'apiDocs.examples.exampleJson',
  'apiDocs.examples.exampleAsync',
];

/** Representative response bodies matching the backend payloads. */
const EXAMPLE_RESPONSES = [
  '203.0.113.42',
  '203.0.113.42',
  '{"ok": true, "ip": "203.0.113.42", "changed": true, "rotation": {"status": "success", "step": "done", "progress": 100, "new_ip": "203.0.113.42"}}',
  '202 Accepted\n{"ok": true, "rotation": {"status": "running", "step": "preparing", "progress": 8, "running": true}}',
];

/** Builds the four copyable curl commands against the real dashboard origin. */
function buildExamples(base: string): string[] {
  const token = '<YOUR_TOKEN>';
  return [
    `curl "${base}/api/rotate?token=${token}"`,
    `curl -H "Authorization: Bearer ${token}" "${base}/api/rotate"`,
    `curl "${base}/api/rotate?token=${token}&format=json"`,
    `curl "${base}/api/rotate?token=${token}&wait=0"`,
  ];
}

interface DocsCardProps {
  /** Card id, also the deep-link target; the title id is derived from it. */
  id: string;
  /** Locale key for the card title. */
  titleKey: string;
  children: ReactNode;
}

/**
 * One docs card: heading and body. The heading id is derived from the card id
 * so callers cannot point `aria-labelledby` at the wrong element.
 */
function DocsCard({ id, titleKey, children }: DocsCardProps) {
  const { t } = useI18n();
  const titleId = `api-docs-${id}-title`;
  return (
    <Card
      render={<article />}
      id={id}
      className="mb-4 scroll-mt-[96px] last:mb-0"
      aria-labelledby={titleId}
    >
      <CardHeader>
        <div>
          <CardTitle render={<h2 />} id={titleId}>
            {t(titleKey)}
          </CardTitle>
        </div>
      </CardHeader>
      {children}
    </Card>
  );
}

export function ApiDocsPage() {
  const { status, token, tokenAvailable, tokenLoading, tokenError, refreshToken } =
    useDashboard();
  const { t } = useI18n();
  const copy = useCopy();
  const [searchParams, setSearchParams] = useSearchParams();
  const section = searchParams.get('section');
  const requested = resolveSectionId(section);
  const [activeId, setActiveId] = useState<SectionId>(requested ?? 'token');
  const [exampleIndex, setExampleIndex] = useState(0);
  const skipEffectScroll = useRef(false);
  // Section picked from the TOC or a deep link. It wins over the scroll spy
  // until the reader scrolls themselves, so clicking a section near the page
  // end (where the bottom fallback would otherwise select Security) keeps the
  // clicked item highlighted and in sync with ?section=.
  const pinnedSection = useRef<SectionId | null>(requested ?? null);
  /** Viewport top the pinned section should rest at, and layout height it was measured at. */
  const pinnedTop = useRef<number | null>(null);
  const pinnedHeight = useRef<number | null>(null);

  const pinSection = (id: SectionId) => {
    pinnedSection.current = id;
    pinnedTop.current = null;
    const element = document.getElementById(id);
    const height = document.documentElement.scrollHeight;
    pinnedHeight.current = height;
    if (!element) return;
    const margin = Number.parseFloat(getComputedStyle(element).scrollMarginTop) || 0;
    const absTop = element.getBoundingClientRect().top + window.scrollY;
    const max = Math.max(0, height - window.innerHeight);
    const targetY = Math.min(max, Math.max(0, absTop - margin));
    pinnedTop.current = absTop - targetY;
  };

  const scrollToSection = (id: string, smooth = true) => {
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    document.getElementById(id)?.scrollIntoView({
      block: 'start',
      behavior: smooth && !reduce ? 'smooth' : 'auto',
    });
  };

  const handleSelect = (id: string) => {
    const target = id as SectionId;
    pinSection(target);
    setActiveId(target);
    scrollToSection(id);
    if (requested !== id) {
      skipEffectScroll.current = true;
      setSearchParams({ section: id }, { replace: true });
    }
  };

  useEffect(() => {
    if (!section) {
      pinnedSection.current = null;
      pinnedTop.current = null;
      pinnedHeight.current = null;
      return;
    }
    // The Overview card links to ?section=rotate, but the token card owns the
    // `token` id; resolveSectionId maps the friendly alias.
    const target = resolveSectionId(section);
    if (!target) return;
    pinSection(target);
    setActiveId(target);
    if (skipEffectScroll.current) {
      skipEffectScroll.current = false;
      return;
    }
    // The route has to paint before the target exists, so defer one frame.
    const frame = window.requestAnimationFrame(() => {
      scrollToSection(target, false);
    });
    return () => window.cancelAnimationFrame(frame);
  }, [section]);

  useEffect(() => {
    let frame: number | null = null;
    let settleTimer: number | null = null;
    const updateActive = () => {
      frame = null;
      if (pinnedSection.current) return;
      const doc = document.documentElement;
      if (
        doc.scrollHeight > window.innerHeight + 8 &&
        window.innerHeight + window.scrollY >= doc.scrollHeight - 2
      ) {
        setActiveId(SECTIONS[SECTIONS.length - 1].id);
        return;
      }
      let next: SectionId = SECTIONS[0].id;
      for (const item of SECTIONS) {
        const element = document.getElementById(item.id);
        if (!element) continue;
        if (element.getBoundingClientRect().top <= 120) next = item.id;
      }
      setActiveId(next);
    };
    /**
     * User scrolls that do not fire wheel/key events (scrollbar drag, Tab focus
     * scrolling, find-in-page) still move the page away from the pinned target.
     * Once scrolling settles, drop the pin if the target no longer rests where
     * the scroll left it. Layout growth (webfonts, async content) shifts the
     * page too, so refresh the resting top instead of treating that as a scroll.
     */
    const settlePin = () => {
      settleTimer = null;
      const id = pinnedSection.current;
      if (!id) return;
      const element = document.getElementById(id);
      if (!element) return;
      const height = document.documentElement.scrollHeight;
      const top = element.getBoundingClientRect().top;
      if (pinnedHeight.current !== height) {
        pinnedHeight.current = height;
        pinnedTop.current = top;
        return;
      }
      if (pinnedTop.current !== null && Math.abs(top - pinnedTop.current) > 2) {
        pinnedSection.current = null;
        pinnedTop.current = null;
        pinnedHeight.current = null;
        updateActive();
      }
    };
    const schedule = () => {
      if (frame === null) frame = window.requestAnimationFrame(updateActive);
      if (pinnedSection.current) {
        if (settleTimer !== null) window.clearTimeout(settleTimer);
        settleTimer = window.setTimeout(settlePin, 160);
      }
    };
    const releasePin = () => {
      pinnedSection.current = null;
      pinnedTop.current = null;
      pinnedHeight.current = null;
    };
    const releasePinOnScrollKey = (event: KeyboardEvent) => {
      if (['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End'].includes(event.key)) {
        releasePin();
        return;
      }
      // Space activates a focused control instead of scrolling the page there.
      if (event.key !== ' ' || event.defaultPrevented) return;
      const target = event.target;
      if (
        target instanceof Element &&
        target.closest(
          'button, a[href], input, select, textarea, summary, [contenteditable="true"], [role="button"], [role="link"], [role="menuitem"], [role="option"], [role="tab"], [role="checkbox"], [role="switch"], [role="radio"]',
        )
      ) {
        return;
      }
      releasePin();
    };
    // Keep the resting baseline current when async content/webfonts resize the
    // page while pinned and no scroll is in flight.
    const layoutObserver =
      typeof ResizeObserver === 'undefined'
        ? null
        : new ResizeObserver(() => {
            if (!pinnedSection.current || settleTimer !== null) return;
            const height = document.documentElement.scrollHeight;
            if (pinnedHeight.current === height) return;
            const element = document.getElementById(pinnedSection.current);
            if (!element) return;
            pinnedHeight.current = height;
            pinnedTop.current = element.getBoundingClientRect().top;
          });
    layoutObserver?.observe(document.documentElement);
    updateActive();
    window.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', schedule);
    window.addEventListener('wheel', releasePin, { passive: true });
    window.addEventListener('touchmove', releasePin, { passive: true });
    window.addEventListener('keydown', releasePinOnScrollKey);
    return () => {
      layoutObserver?.disconnect();
      window.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', schedule);
      window.removeEventListener('wheel', releasePin);
      window.removeEventListener('touchmove', releasePin);
      window.removeEventListener('keydown', releasePinOnScrollKey);
      if (frame !== null) window.cancelAnimationFrame(frame);
      if (settleTimer !== null) window.clearTimeout(settleTimer);
    };
  }, []);

  const base = (status?.app?.dashboard_url || window.location.origin).replace(/\/$/, '');
  const examples = buildExamples(base).map((command, index) => ({
    command,
    labelKey: EXAMPLE_LABELS[index],
    response: EXAMPLE_RESPONSES[index],
  }));
  const selectedExample = examples[exampleIndex] ?? examples[0];
  const tocSections = SECTIONS.map((item) => ({
    id: item.id,
    label: t(item.titleKey),
  }));

  return (
    <section className="page" data-page="api-docs" aria-labelledby="page-title">
      <div className="page-lead">
        <div>
          <p className="page-lead-text">{t('apiDocs.page.lead')}</p>
          <p className="meta-text mt-1">{t('apiDocs.page.urlWarning', { origin: base })}</p>
        </div>
      </div>

      <div className="min-[1025px]:grid min-[1025px]:grid-cols-[200px_minmax(0,1fr)] min-[1025px]:items-start min-[1025px]:gap-8">
        <ApiDocsToc
          label={t('apiDocs.page.tocLabel')}
          sections={tocSections}
          activeId={activeId}
          onSelect={handleSelect}
        />
        <div className="min-w-0">
          <DocsCard id="token" titleKey="apiDocs.token.title">
            <TokenRow
              value={token}
              available={tokenAvailable}
              loading={tokenLoading}
              error={tokenError}
              onRetry={() => refreshToken()}
              showRegenerate
            />
          </DocsCard>

          <DocsCard id="endpoints" titleKey="apiDocs.endpoints.title">
            <p className="meta-text mb-3">{t('apiDocs.endpoints.description')}</p>
            <Table className="[&_td:nth-child(3)]:whitespace-normal max-[640px]:[&_th:nth-child(3)]:hidden max-[640px]:[&_td:nth-child(3)]:hidden max-[640px]:[&_td:nth-child(2)]:whitespace-normal max-[640px]:[&_td:nth-child(2)]:break-all max-[640px]:[&_td:nth-child(2)]:font-mono">
              <TableCaption className="visually-hidden">
                {t('apiDocs.endpoints.title')}
              </TableCaption>
              <TableHeader>
                <TableRow>
                  <TableHead scope="col">{t('apiDocs.endpoints.colMethod')}</TableHead>
                  <TableHead scope="col">{t('apiDocs.endpoints.colPath')}</TableHead>
                  <TableHead scope="col">{t('apiDocs.endpoints.colDescription')}</TableHead>
                  <TableHead className="max-[640px]:w-6 max-[640px]:px-1" scope="col">
                    <span className="max-[640px]:sr-only">
                      {t('apiDocs.endpoints.colToken')}
                    </span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              {ENDPOINT_GROUPS.map((group) => (
                <TableBody key={group.key} data-group={group.key}>
                  <TableRow>
                    {/* Row-level header: `scope="row"` labels this row only, so the
                        span is layout, not a column claim. The description column
                        hides below 640px and the browser clamps the span. */}
                    <TableHead
                      scope="row"
                      colSpan={COLUMN_COUNT}
                      className="pt-4 text-(--text-secondary)"
                    >
                      {t(group.labelKey)}
                    </TableHead>
                  </TableRow>
                  {group.rows.map((row) => (
                    <TableRow key={`${row.method} ${row.path}`}>
                      <TableCell>
                        <MethodBadge method={row.method} />
                      </TableCell>
                      <TableCell>
                        <code className="text-xs">{row.path}</code>
                      </TableCell>
                      <TableCell className="whitespace-normal">
                        {t(row.descriptionKey)}
                      </TableCell>
                      <TableCell className="text-center max-[640px]:px-1">
                        {row.token ? (
                          <Badge tone="neutral" size="sm" icon="check">
                            <span className="visually-hidden">
                              {t('apiDocs.endpoints.colToken')}
                            </span>
                          </Badge>
                        ) : null}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              ))}
            </Table>
          </DocsCard>

          <DocsCard id="errors" titleKey="apiDocs.errors.errorsTitle">
            <p className="meta-text">{t('apiDocs.errors.errorsDescription')}</p>
            <Table className="[&_td:nth-child(2)]:whitespace-normal">
              <TableCaption className="visually-hidden">
                {t('apiDocs.errors.errorsTitle')}
              </TableCaption>
              <TableHeader>
                <TableRow>
                  <TableHead scope="col">{t('apiDocs.errors.colCode')}</TableHead>
                  <TableHead scope="col">{t('apiDocs.errors.colMeaning')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {ERROR_CODES.map((item) => (
                  <TableRow key={`${item.status} ${item.code}`}>
                    <TableCell>
                      <Badge tone={item.tone} size="sm" className="font-mono">
                        {item.status}
                      </Badge>
                      <code className="ml-2 text-xs">{item.code}</code>
                    </TableCell>
                    <TableCell>{t(item.descriptionKey)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </DocsCard>

          <DocsCard id="examples" titleKey="apiDocs.examples.examplesTitle">
            <SegmentedControl
              role="group"
              aria-label={t('apiDocs.examples.tabsLabel')}
              className="max-w-full flex-wrap justify-start gap-1 border-transparent bg-transparent p-0 max-[640px]:w-full"
            >
              {examples.map((example, index) => {
                const active = index === exampleIndex;
                return (
                  <SegmentedControlItem
                    key={example.command}
                    data-checked={active ? '' : undefined}
                    aria-pressed={active ? 'true' : 'false'}
                    className="max-[640px]:h-auto max-[640px]:min-h-10 max-[640px]:grow max-[640px]:basis-[calc(50%-4px)] max-[640px]:whitespace-normal max-[640px]:py-1 max-[640px]:leading-snug"
                    onClick={() => setExampleIndex(index)}
                  >
                    {t(example.labelKey)}
                  </SegmentedControlItem>
                );
              })}
            </SegmentedControl>
            <div className="mt-4">
              <p className="meta-text mb-1">{t(selectedExample.labelKey)}</p>
              <div className="code-block mt-0">
                <code>{selectedExample.command}</code>
                <button
                  className="icon-btn"
                  type="button"
                  aria-label={t('apiDocs.examples.copyCommand')}
                  title={t('apiDocs.examples.copyCommand')}
                  onClick={() =>
                    void copy(selectedExample.command, t('apiDocs.examples.copiedCommand'))
                  }
                >
                  <Icon name="copy" />
                </button>
              </div>
              <p className="meta-text mt-4 mb-1">
                {t('apiDocs.examples.responseLabel')}
              </p>
              <div className="code-block mt-0">
                <code className="whitespace-pre-wrap">{selectedExample.response}</code>
              </div>
            </div>
            <p className="meta-text mt-3">
              {t('apiDocs.examples.exampleDocs', { path: '/api/token' })}
            </p>
          </DocsCard>

          <DocsCard id="security" titleKey="apiDocs.security.securityTitle">
            <ul className="bullet-list mt-0">
              <li>{t('apiDocs.security.securityToken')}</li>
              <li>{t('apiDocs.security.securityLoopback')}</li>
              <li>{t('apiDocs.security.securityLogs')}</li>
            </ul>
          </DocsCard>
        </div>
      </div>
    </section>
  );
}
