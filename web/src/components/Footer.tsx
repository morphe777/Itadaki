import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useLocation } from '@tanstack/react-router';
import { Check, X } from 'lucide-react';
import { Fragment, type ReactNode, useEffect, useRef, useState } from 'react';
import { Tip } from '@/components/ui/tooltip';
import { type Lang, useLang, useT } from '@/i18n';
import { api, type Meta } from '@/lib/api';
import { releases } from '@/lib/changelog';
import changelog from '../../../CHANGELOG.md?raw';
import { Dialog } from './ui/dialog';

const FIVE_MINUTES = 5 * 60 * 1000;
const HISTORY = 'https://github.com/morphe777/Itadaki/blob/main/CHANGELOG.md';
const FOOT = 'flex flex-wrap items-center justify-center gap-y-1 px-4 py-6 text-xs text-muted print:hidden';
const alert = 'inline-flex items-center gap-1 font-medium text-danger hover:underline';

/** Day and time in Paris (dev skill: days and hours shown in Europe/Paris). */
const when = (iso: string, lang: Lang) =>
  new Intl.DateTimeFormat(lang, {
    timeZone: 'Europe/Paris',
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(iso));

/** R-FOOT-01: the AI is ready or not, then the last engine run. Anything wrong links to the page that explains it. */
function stateParts(state: Meta['state'], lang: Lang, t: ReturnType<typeof useT>): [string, ReactNode][] {
  if (!state) return [];
  const parts: [string, ReactNode][] = [];
  if (!state.ai_ready)
    parts.push([
      'ai',
      <Link key="ai" to="/administration" hash="ai" className={alert}>
        {t('footer.aiMissing')}
      </Link>,
    ]);
  const run = state.last_run;
  if (run?.status === 'running') parts.push(['run', <span key="run">{t('footer.running')}</span>]);
  else if (run?.status === 'failed')
    parts.push([
      'run',
      <Link key="run" to="/" search={{ start: run.week_start ?? undefined }} className={alert}>
        {t('footer.lastRun', { when: when(run.at, lang) })}
        <X className="size-3.5 stroke-3" aria-hidden="true" />
        {t('footer.failed')}
      </Link>,
    ]);
  else if (run)
    parts.push([
      'run',
      <span key="run" className="inline-flex items-center gap-1">
        {t('footer.lastRun', { when: when(run.at, lang) })}
        {run.status === 'done' ? (
          <Check className="size-3.5 stroke-3 text-success" role="img" aria-label={t('footer.ok')} />
        ) : (
          t('footer.cancelled')
        )}
      </span>,
    ]);
  // R-PUSH-01: the morning rating reminder, the app's scheduled task.
  const reminder = state.reminder;
  if (reminder?.error)
    parts.push([
      'reminder',
      <Link key="reminder" to="/administration" hash="notifications" className={alert}>
        {t('footer.reminderFailed')}
      </Link>,
    ]);
  else if (reminder?.hour)
    parts.push(['reminder', <span key="reminder">{t('footer.reminder', { hour: reminder.hour })}</span>]);
  if (state.discovery?.error)
    parts.push([
      'discovery',
      <Link key="discovery" to="/recettes" search={{ tab: 'discoveries' }} className={alert}>
        {t('footer.discoveryFailed')}
      </Link>,
    ]);
  if (state.review?.error)
    parts.push([
      'review',
      <Link key="review" to="/produits" search={{ tab: 'review' }} className={alert}>
        {t('footer.reviewFailed')}
      </Link>,
    ]);
  return parts;
}

/** The latest versions of the CHANGELOG shipped in the build, then the full history. */
function WhatsNew({ open, onClose }: { open: boolean; onClose: () => void }) {
  const t = useT();
  return (
    <Dialog open={open} onClose={onClose} title={t('footer.whatsNew')}>
      <div className="divide-y divide-border text-sm">
        {releases(changelog).map((r) => (
          <section key={r.version} className="py-4 first:pt-0">
            <h3 className="text-base font-semibold">
              {r.version}
              {r.date && <span className="ml-2 text-sm font-normal text-muted">{r.date}</span>}
            </h3>
            <ul className="mt-1 flex flex-col gap-1">
              {r.lines.map((line) =>
                line.startsWith('### ') ? (
                  <li key={line} className="mt-2 list-none font-semibold">
                    {line.slice(4)}
                  </li>
                ) : (
                  <li key={line} className="ml-5 list-disc leading-5">
                    {line.replace(/^\s*-\s*/, '')}
                  </li>
                ),
              )}
            </ul>
          </section>
        ))}
      </div>
      <a
        className="mt-2 inline-block text-sm text-primary underline"
        href={HISTORY}
        target="_blank"
        rel="noopener noreferrer"
      >
        {t('footer.fullHistory')}
      </a>
    </Dialog>
  );
}

/** R-FOOT-01: the version of the server, asked again every 5 min, on return to the tab and on each page change; and
 * whether the page on the screen is of another one. */
export function useVersion() {
  const qc = useQueryClient();
  const { pathname } = useLocation();
  const meta = useQuery({
    queryKey: ['meta'],
    queryFn: () => api.get<Meta>('/meta'),
    refetchInterval: FIVE_MINUTES,
    refetchOnWindowFocus: 'always',
  });
  useEffect(() => {
    void pathname;
    qc.invalidateQueries({ queryKey: ['meta'] });
  }, [pathname, qc]);
  const loaded = useRef<string | null>(null);
  const m = meta.data;
  const id = m?.version ? `${m.version} ${m.commit}` : null;
  if (id && loaded.current === null) loaded.current = id;
  const outdated = id !== null && (id !== loaded.current || m?.version !== __APP_VERSION__);
  return { m, outdated };
}

export function ReloadButton() {
  const t = useT();
  return (
    <button
      type="button"
      onClick={() => window.location.reload()}
      className="ml-3 cursor-pointer rounded-full border border-primary bg-primary/10 px-2.5 py-0.5 font-semibold text-primary pointer-coarse:min-h-[44px] pointer-coarse:px-4"
    >
      {t('footer.reload')}
    </button>
  );
}

/** Footer of the web admins (dev skill), like Kura and Classy: « Itadaki <version> · <commit> », then the app's own
 * state; a new server version offers a reload. */
export function Footer({ onDisplay }: { onDisplay: () => void }) {
  const t = useT();
  const lang = useLang();
  const [open, setOpen] = useState(false);
  const { m, outdated } = useVersion();

  if (!m?.version) return <BareFooter />;
  const parts: [string, ReactNode][] = [
    [
      'app',
      <span key="app">
        Itadaki{' '}
        <Tip title={t('footer.whatsNew')} label={t('tip.whatsNew')}>
          <button
            type="button"
            onClick={() => setOpen(true)}
            className="cursor-pointer underline decoration-dotted underline-offset-3 hover:text-primary"
          >
            {m.version}
          </button>
        </Tip>
        <span className="whitespace-pre text-border-strong">{' · '}</span>
        <span className="font-mono">{m.commit}</span>
      </span>,
    ],
    ...stateParts(m.state, lang, t),
  ];
  return (
    <footer className={FOOT} data-testid="footer">
      {parts.map(([key, node], i) => (
        <Fragment key={key}>
          {i > 0 && <span className="whitespace-pre text-border-strong">{'  ·  '}</span>}
          {node}
        </Fragment>
      ))}
      {/* The menu bar has no room for it on a phone or a tablet. */}
      <Link to="/analyse" className="ml-3 font-medium text-primary hover:underline lg:hidden">
        {t('nav.analysis')}
      </Link>
      <button
        type="button"
        className="ml-3 cursor-pointer font-medium text-primary hover:underline lg:hidden"
        onClick={onDisplay}
      >
        {t('display.title')}
      </button>
      {outdated && <ReloadButton />}
      <WhatsNew open={open} onClose={() => setOpen(false)} />
    </footer>
  );
}

/** Before login: the app name alone, no version, commit or state (dev skill). */
export function BareFooter() {
  return <footer className={FOOT}>Itadaki</footer>;
}
