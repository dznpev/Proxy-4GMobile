import { useEffect } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Icon } from '../components/Icon';
import { TokenRow } from '../components/TokenRow';
import { Card, CardHeader, CardTitle } from '../components/ui/card';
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

/** Endpoint catalogue in reading order: session, rotation, device, settings, upkeep. */
const ENDPOINT_GROUPS: EndpointGroup[] = [
  {
    key: 'session',
    labelKey: 'apiDocs.groups.groupSession',
    rows: [
      { method: 'GET', path: '/api/status', descriptionKey: 'apiDocs.epStatus' },
      { method: 'GET', path: '/api/health', descriptionKey: 'apiDocs.epHealth' },
      {
        method: 'GET',
        path: '/api/logs?after=&limit=',
        descriptionKey: 'apiDocs.epLogs',
      },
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

interface ErrorCode {
  code: string;
  descriptionKey: string;
}

/** Every error the rotate contract can return, all pinned by backend tests. */
const ERROR_CODES: ErrorCode[] = [
  { code: '401 token_required', descriptionKey: 'apiDocs.errors.errTokenRequired' },
  { code: '401 invalid_token', descriptionKey: 'apiDocs.errors.errInvalidToken' },
  { code: '403 forbidden', descriptionKey: 'apiDocs.errors.errForbidden' },
  { code: '409 busy', descriptionKey: 'apiDocs.errors.errBusy' },
  { code: '409 not_connected', descriptionKey: 'apiDocs.errors.errNotConnected' },
  { code: '502 upstream_error', descriptionKey: 'apiDocs.errors.errUpstream' },
  { code: '504 rotate_timeout', descriptionKey: 'apiDocs.errors.errTimeout' },
  { code: '405 method_not_allowed', descriptionKey: 'apiDocs.errors.errMethod' },
];

const EXAMPLE_LABELS = [
  'apiDocs.examples.exampleText',
  'apiDocs.examples.exampleHeader',
  'apiDocs.examples.exampleJson',
  'apiDocs.examples.exampleAsync',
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

export function ApiDocsPage() {
  const { status, token, tokenAvailable } = useDashboard();
  const { t } = useI18n();
  const copy = useCopy();
  const [searchParams] = useSearchParams();
  const section = searchParams.get('section');

  useEffect(() => {
    if (!section) return;
    // The Overview card links to ?section=rotate, but the token card owns the
    // `token` id; map the friendly alias so both deep links land correctly.
    const target = section === 'rotate' ? 'token' : section;
    // The route has to paint before the target exists, so defer one frame.
    const frame = window.requestAnimationFrame(() => {
      document.getElementById(target)?.scrollIntoView({ block: 'start' });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [section]);

  const base = (status?.app?.dashboard_url || window.location.origin).replace(/\/$/, '');
  const examples = buildExamples(base);

  return (
    <section className="page" data-page="api-docs" aria-labelledby="api-docs-page-title">
      <div className="page-lead">
        <div>
          <h2 className="page-section-title" id="api-docs-page-title">
            {t('apiDocs.page.title')}
          </h2>
          <p className="page-lead-text">{t('apiDocs.page.lead')}</p>
          <p className="meta-text">{t('apiDocs.page.urlWarning', { origin: base })}</p>
        </div>
      </div>

      <Card
        render={<article />}
        id="token"
        className="mb-4 scroll-mt-[96px]"
        aria-labelledby="api-docs-token-title"
      >
        <CardHeader>
          <div>
            <p className="eyebrow">{t('apiDocs.page.eyebrow')}</p>
            <CardTitle render={<h2 />} id="api-docs-token-title">
              {t('apiDocs.token.title')}
            </CardTitle>
          </div>
        </CardHeader>
        <TokenRow value={token} available={tokenAvailable} showRegenerate />
      </Card>

      <Card
        render={<article />}
        id="endpoints"
        className="mb-4 scroll-mt-[96px]"
        aria-labelledby="api-docs-endpoints-title"
      >
        <CardHeader>
          <div>
            <p className="eyebrow">{t('apiDocs.page.eyebrow')}</p>
            <CardTitle render={<h2 />} id="api-docs-endpoints-title">
              {t('apiDocs.endpoints.title')}
            </CardTitle>
          </div>
        </CardHeader>
        <p className="meta-text mb-3">{t('apiDocs.endpoints.description')}</p>
        <Table className="min-w-[480px] [&_td:nth-child(3)]:whitespace-normal max-[640px]:min-w-0 max-[640px]:[&_th:nth-child(3)]:hidden max-[640px]:[&_td:nth-child(3)]:hidden">
          <TableCaption className="visually-hidden">
            {t('apiDocs.endpoints.title')}
          </TableCaption>
          <TableHeader>
            <TableRow>
              <TableHead scope="col">{t('apiDocs.endpoints.colMethod')}</TableHead>
              <TableHead scope="col">{t('apiDocs.endpoints.colPath')}</TableHead>
              <TableHead scope="col">{t('apiDocs.endpoints.colDescription')}</TableHead>
              <TableHead scope="col">{t('apiDocs.endpoints.colToken')}</TableHead>
            </TableRow>
          </TableHeader>
          {ENDPOINT_GROUPS.map((group) => (
            <TableBody key={group.key} data-group={group.key}>
              <TableRow>
                <TableHead
                  scope="colgroup"
                  colSpan={4}
                  className="pt-4 text-(--text-secondary)"
                >
                  {t(group.labelKey)}
                </TableHead>
              </TableRow>
              {group.rows.map((row) => (
                <TableRow key={`${row.method} ${row.path}`}>
                  <TableCell className="text-xs font-semibold">
                    {row.method}
                  </TableCell>
                  <TableCell>
                    <code className="text-xs">{row.path}</code>
                  </TableCell>
                  <TableCell className="whitespace-normal">
                    {t(row.descriptionKey)}
                  </TableCell>
                  <TableCell
                    className="text-center"
                    aria-label={row.token ? t('apiDocs.endpoints.colToken') : undefined}
                  >
                    {row.token ? '✓' : ''}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          ))}
        </Table>
      </Card>

      <Card
        render={<article />}
        id="errors"
        className="mb-4 scroll-mt-[96px]"
        aria-labelledby="api-docs-errors-title"
      >
        <CardHeader>
          <div>
            <p className="eyebrow">{t('apiDocs.page.eyebrow')}</p>
            <CardTitle render={<h2 />} id="api-docs-errors-title">
              {t('apiDocs.errors.errorsTitle')}
            </CardTitle>
          </div>
        </CardHeader>
        <p className="meta-text">{t('apiDocs.errors.errorsDescription')}</p>
        <dl className="endpoint-list">
          {ERROR_CODES.map((item) => (
            <div key={item.code}>
              <dt>
                <code>{item.code}</code>
              </dt>
              <dd>{t(item.descriptionKey)}</dd>
            </div>
          ))}
        </dl>
      </Card>

      <Card
        render={<article />}
        id="examples"
        className="mb-4 scroll-mt-[96px]"
        aria-labelledby="api-docs-examples-title"
      >
        <CardHeader>
          <div>
            <p className="eyebrow">{t('apiDocs.page.eyebrow')}</p>
            <CardTitle render={<h2 />} id="api-docs-examples-title">
              {t('apiDocs.examples.examplesTitle')}
            </CardTitle>
          </div>
        </CardHeader>
        {examples.map((command, index) => (
          <div key={command} className="mb-3 last:mb-0">
            <p className="meta-text mb-1">{t(EXAMPLE_LABELS[index])}</p>
            <div className="code-block mt-0">
              <code>{command}</code>
              <button
                className="icon-btn"
                type="button"
                aria-label={t('apiDocs.token.copy')}
                title={t('apiDocs.token.copy')}
                onClick={() => void copy(command, t('apiDocs.token.copied'))}
              >
                <Icon name="copy" />
              </button>
            </div>
          </div>
        ))}
        <p className="meta-text mt-3">
          {t('apiDocs.examples.exampleDocs', { path: '/api/token' })}
        </p>
      </Card>

      <Card
        render={<article />}
        id="security"
        className="scroll-mt-[96px]"
        aria-labelledby="api-docs-security-title"
      >
        <CardHeader>
          <div>
            <p className="eyebrow">{t('apiDocs.page.eyebrow')}</p>
            <CardTitle render={<h2 />} id="api-docs-security-title">
              {t('apiDocs.security.securityTitle')}
            </CardTitle>
          </div>
        </CardHeader>
        <ul className="bullet-list mt-0">
          <li>{t('apiDocs.security.securityToken')}</li>
          <li>{t('apiDocs.security.securityLoopback')}</li>
          <li>{t('apiDocs.security.securityLogs')}</li>
        </ul>
      </Card>
    </section>
  );
}
