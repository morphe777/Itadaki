import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, Loader2, RotateCcw, ShoppingBasket, X } from 'lucide-react';
import { Fragment, useState } from 'react';
import { countryName, Flag } from '@/components/Flag';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { SectionTitle } from '@/components/ui/heading';
import { useLang, useT } from '@/i18n';
import { api, type EngineTrace, type Week } from '@/lib/api';
import { cn } from '@/lib/utils';
import { duration, useElapsed } from './shared';
import { countries, discoveries, readiness, tone } from './stats';

// On the brown card, the three colors are lightened so they keep AA contrast.
const ON_BROWN = { danger: '#ff8a80', primary: '#ffb37a', success: '#9fd4ae' } as const;
const BROWN = 'bg-[#3b2a1a] text-[#fdf6e2] dark:bg-[#4a3826]';

export function ReadyCard({
  week,
  pending,
  busy,
  onGo,
}: {
  week: Week;
  pending: number;
  busy: boolean;
  onGo: () => void;
}) {
  const t = useT();
  const r = readiness(week.slots);
  const color = ON_BROWN[tone(r.percent)];
  return (
    <section className={cn('flex flex-col gap-3 rounded-[20px] p-5', BROWN)} data-testid="ready-card">
      <div className="flex items-baseline justify-between gap-2">
        <h2 className="text-sm font-medium opacity-90">{t('wk.ready')}</h2>
        <span
          className="font-display text-[34px] leading-none font-bold tabular"
          style={{ color }}
          data-testid="ready-percent"
        >
          {r.percent} %
        </span>
      </div>
      <div
        className="h-2 overflow-hidden rounded-full bg-white/15"
        role="progressbar"
        aria-valuenow={r.percent}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label={t('wk.ready')}
      >
        <div
          className="h-full rounded-full transition-[width]"
          style={{ width: `${r.percent}%`, background: color }}
        />
      </div>
      <p className="text-[13px] opacity-90" data-testid="counter">
        {t('wk.readyLine', { done: r.done, total: r.total })} ·{' '}
        {pending === 0
          ? t('wk.nothingPending')
          : pending === 1
            ? t('wk.pendingOne')
            : t('wk.pending', { n: pending })}
      </p>
      <Button
        variant="primary"
        className="w-full whitespace-normal"
        disabled={busy}
        onClick={onGo}
        data-testid="select-all"
      >
        {busy ? <Loader2 className="motion-safe:animate-spin" /> : <ShoppingBasket />}
        {pending === 0
          ? t('wk.shopping')
          : pending === 1
            ? t('wk.selectOne')
            : t('wk.selectAll', { n: pending })}
      </Button>
    </section>
  );
}

const STEPS = ['prepare', 'compose', 'check', 'critique', 'save'] as const;

/** R-ENG-02: the engine follow-up, in place of the ready card while it runs. */
export function EngineCard({
  run,
  cancelling,
  onCancel,
}: {
  run: NonNullable<Week['last_run']>;
  cancelling: boolean;
  onCancel: () => void;
}) {
  const t = useT();
  const total = useElapsed(run.started_at);
  const inStep = useElapsed(run.step_started_at ?? run.started_at);
  const index = Math.max(0, STEPS.indexOf(run.step || 'prepare'));
  return (
    <section
      role="status"
      aria-live="polite"
      className={cn('flex flex-col gap-3 rounded-[20px] p-5', BROWN)}
      data-testid="engine-card"
    >
      <div className="flex items-center gap-2 text-sm font-medium">
        <Loader2 className="size-4 text-[#ffb37a] motion-safe:animate-spin" aria-hidden="true" />
        {t('wk.engine')}
        {run.max_turns > 0 && (
          <span className="ml-auto text-xs opacity-80 tabular">
            {t('wk.turn', { turn: Math.max(run.turn, 1), max: run.max_turns })}
          </span>
        )}
      </div>
      <ol className="flex gap-1" aria-hidden="true">
        {STEPS.map((s, i) => (
          <li
            key={s}
            className={cn(
              'h-1.5 flex-1 rounded-full',
              i < index ? 'bg-[#e9772e]' : i === index ? 'bg-[#ffb37a]' : 'bg-white/15',
            )}
          />
        ))}
      </ol>
      <div className="flex flex-col gap-0.5">
        <span className="text-sm font-semibold">{t(`engine.step.${run.step || 'prepare'}`)}</span>
        <span className="text-xs opacity-80 tabular">
          {t('wk.elapsed', { step: duration(inStep), total: duration(total) })}
        </span>
      </div>
      <Button
        size="sm"
        className="self-start border-white/25 bg-transparent text-inherit hover:bg-white/10"
        disabled={cancelling}
        onClick={onCancel}
        data-testid="engine-cancel"
      >
        <X />
        {cancelling ? t('wk.cancelling') : t('wk.cancel')}
      </Button>
    </section>
  );
}

export function FailedCard({
  error,
  onRetry,
  onClose,
}: {
  error: string;
  onRetry: () => void;
  onClose: () => void;
}) {
  const t = useT();
  return (
    <section
      role="alert"
      className={cn('flex flex-col gap-2 rounded-[20px] p-5', BROWN)}
      data-testid="engine-failed"
    >
      <div className="flex items-center gap-2 text-sm font-semibold text-[#ff8a80]">
        <AlertTriangle className="size-4" aria-hidden="true" />
        {t('wk.failed')}
        <button
          type="button"
          aria-label={t('common.close')}
          onClick={onClose}
          className="ml-auto rounded-md p-1 text-[#fdf6e2] opacity-70 hover:opacity-100"
        >
          <X className="size-4" />
        </button>
      </div>
      {error && <p className="line-clamp-3 text-xs opacity-80">{error}</p>}
      <Button size="sm" variant="primary" className="self-start" onClick={onRetry}>
        <RotateCcw />
        {t('wk.retry')}
      </Button>
    </section>
  );
}

// Segment colors of the world tour: warm, told apart by their order; « Autre » in grey.
const WORLD = ['#b4460f', '#e9772e', '#3f6b4e', '#c99a2e', '#8a4f2a', '#6f8f5a', '#d9a07a', '#5a4632'];

export function WorldTour({ week }: { week: Week }) {
  const t = useT();
  const lang = useLang();
  const list = countries(week.slots);
  const sum = list.reduce((a, c) => a + c.count, 0);
  const color = (code: string, i: number) => (code ? WORLD[i % WORLD.length] : '#c9b9a0');
  return (
    <section
      className="flex flex-col gap-3 rounded-[20px] border border-border bg-surface p-5"
      data-testid="world"
    >
      <SectionTitle small>{t('wk.world')}</SectionTitle>
      {sum === 0 ? (
        <p className="text-[13px] text-muted">{t('wk.worldEmpty')}</p>
      ) : (
        <>
          <div className="flex h-3.5 gap-0.5 overflow-hidden rounded-full" aria-hidden="true">
            {list.map((c, i) => (
              <div key={c.code || 'other'} style={{ flex: c.count, background: color(c.code, i) }} />
            ))}
          </div>
          <ul className="grid grid-cols-2 gap-x-3 gap-y-1 text-[13px]">
            {list.map((c) => (
              <li
                key={c.code || 'other'}
                className={cn('flex items-center gap-1.5', !c.code && 'text-subtle')}
              >
                {c.code ? <Flag code={c.code} /> : <span className="inline-block w-[1.33em]" />}
                <span className="truncate">{c.code ? countryName(c.code, lang) : t('wk.otherCountry')}</span>
                <span className="ml-auto text-muted tabular">{c.count}</span>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

export function Discoveries({ week, goal }: { week: Week; goal: number }) {
  const t = useT();
  const n = discoveries(week.slots, week.proposals);
  const segments = Math.max(goal, 1);
  return (
    <section
      className="flex flex-col gap-3 rounded-[20px] border border-border bg-surface p-5"
      data-testid="discoveries"
    >
      <div className="flex items-baseline justify-between gap-2">
        <SectionTitle small>{t('wk.discoveries')}</SectionTitle>
        <span className="text-[13px] text-muted tabular">{t('wk.discoveriesGoal', { n, goal })}</span>
      </div>
      <div className="flex gap-1" aria-hidden="true">
        {[...Array(segments).keys()].map((i) => (
          <div
            key={i}
            className={cn('h-2 flex-1 rounded-full', i < n ? 'bg-primary' : 'bg-surface-sunken')}
          />
        ))}
      </div>
    </section>
  );
}

export function EngineSays({ week }: { week: Week }) {
  const t = useT();
  const [all, setAll] = useState(false);
  const [trace, setTrace] = useState(false);
  const remarks = week.engine_remarks;
  if (remarks.length === 0 && week.last_run?.status !== 'done') return null;
  return (
    <section className="flex flex-col gap-2 rounded-[20px] border border-primary-border bg-primary-softer p-5">
      <h2 className="text-2xs font-semibold tracking-[0.08em] text-primary uppercase">
        {t('wk.engineSays')}
      </h2>
      <ul className="flex flex-col gap-1.5 text-[13px] text-muted empty:hidden">
        {remarks.slice(0, 2).map((r) => (
          <li key={r} className="flex gap-2">
            <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-primary" aria-hidden="true" />
            <span className="line-clamp-3">{r}</span>
          </li>
        ))}
      </ul>
      {remarks.length > 2 && (
        <button
          type="button"
          className="self-start text-[13px] font-medium text-primary underline-offset-2 hover:underline"
          onClick={() => setAll(true)}
        >
          {t('wk.allRemarks', { n: remarks.length })}
        </button>
      )}
      <button
        type="button"
        className="self-start text-[13px] font-medium text-primary underline-offset-2 hover:underline"
        onClick={() => setTrace(true)}
      >
        {t('wk.trace')}
      </button>
      {trace && <TraceDialog weekId={week.id} onClose={() => setTrace(false)} />}
      <Dialog open={all} onClose={() => setAll(false)} title={t('wk.remarksTitle')}>
        <ul className="flex flex-col gap-2 text-sm text-muted">
          {remarks.map((r) => (
            <li key={r} className="flex gap-2">
              <AlertTriangle className="mt-1 size-3.5 shrink-0 text-primary" aria-hidden="true" />
              {r}
            </li>
          ))}
        </ul>
      </Dialog>
    </section>
  );
}

/** R-MENU-07: what the engine could take, then the menu and the remarks of each turn. */
function TraceDialog({ weekId, onClose }: { weekId: number; onClose: () => void }) {
  const t = useT();
  const trace = useQuery({
    queryKey: ['trace', weekId],
    queryFn: () => api.get<EngineTrace>(`/weeks/${weekId}/engine/trace`),
    staleTime: 0,
  }).data;
  const label = (slot: number | null) => trace?.meals?.find((m) => m.slot === slot)?.label ?? t('trace.week');
  return (
    <Dialog open onClose={onClose} title={t('wk.trace')} className="w-[min(760px,calc(100vw-32px))]">
      {!trace ? (
        <p className="text-sm text-muted">{t('common.loading')}</p>
      ) : !trace.meals ? (
        <p className="text-sm text-muted">{t('trace.empty')}</p>
      ) : (
        <div className="flex flex-col gap-5 text-sm">
          <div className="flex flex-col gap-1 text-muted">
            <p>{t('trace.offered', trace.offered)}</p>
            <p>{t('trace.share', trace.share)}</p>
          </div>
          {trace.dropped.length > 0 && (
            <details>
              <summary className="cursor-pointer font-medium">
                {t('trace.dropped', { n: trace.dropped.length })}
              </summary>
              <ul className="mt-1 ml-5 list-disc text-muted">
                {trace.dropped.map((d) => (
                  <li key={d.dish}>{d.reason}</li>
                ))}
              </ul>
            </details>
          )}
          {trace.turns.map((turn, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: the turns have no other id and never move
            <section key={i} className="flex flex-col gap-2" data-testid="trace-turn">
              <h3 className="font-semibold">{t('trace.turn', { n: i + 1 })}</h3>
              <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-0.5">
                {turn.menu.map((m) => (
                  <Fragment key={m.slot}>
                    <dt className="text-muted">{label(m.slot)}</dt>
                    <dd>{m.dish || t('trace.none')}</dd>
                  </Fragment>
                ))}
              </dl>
              {turn.remarks.length === 0 ? (
                <p className="text-success">{t('trace.ok')}</p>
              ) : (
                <ul className="flex flex-col gap-1 border-l-2 border-primary-border pl-3">
                  {turn.remarks.map((r) => (
                    <li key={`${r.by}-${r.slot}-${r.text}`} className={cn(r.blocking && 'text-danger')}>
                      <span className="font-medium">
                        {t(`trace.by.${r.by}`)}, {label(r.slot)} :
                      </span>{' '}
                      {r.text}
                    </li>
                  ))}
                </ul>
              )}
            </section>
          ))}
          {trace.final.length > 0 && (
            <section className="flex flex-col gap-1">
              <h3 className="font-semibold">{t('trace.final')}</h3>
              <ul className="ml-5 list-disc text-muted">
                {trace.final.map((r) => (
                  <li key={r}>{r}</li>
                ))}
              </ul>
            </section>
          )}
        </div>
      )}
    </Dialog>
  );
}
