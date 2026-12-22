import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, Loader2, RefreshCw, RotateCcw, ShoppingBasket, X } from 'lucide-react';
import { Fragment, useState } from 'react';
import { countryName, Flag } from '@/components/Flag';
import { StepBar } from '@/components/StepBar';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { SectionTitle } from '@/components/ui/heading';
import { inline } from '@/components/ui/rich-text';
import { Tip } from '@/components/ui/tooltip';
import { useLang, useT } from '@/i18n';
import { api, type EngineRemark, type EngineTrace, type Week } from '@/lib/api';
import { cn } from '@/lib/utils';
import { duration, mealLabel, useElapsed } from './shared';
import { countries, discoveries, readiness, remarkOf, tone } from './stats';

// On the brown card, the three colors are lightened so they keep AA contrast.
const ON_BROWN = {
  danger: 'var(--color-espresso-danger)',
  primary: 'var(--color-vivid)',
  success: 'var(--color-espresso-success)',
} as const;
const BROWN = 'border border-espresso-border bg-espresso text-espresso-foreground';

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
    <section className={cn('flex flex-col gap-2.5 rounded-[20px] p-4', BROWN)} data-testid="ready-card">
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
        className="w-full font-normal whitespace-normal"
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

const STEPS = ['prepare', 'compose', 'check', 'critique'] as const;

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
  // « save » comes after the last step shown: all of them are done.
  const index = run.step === 'save' ? STEPS.length : Math.max(0, STEPS.indexOf(run.step || 'prepare'));
  return (
    <section
      role="status"
      aria-live="polite"
      className={cn('flex flex-col gap-2.5 rounded-[20px] p-4', BROWN)}
      data-testid="engine-card"
    >
      <div className="flex items-center gap-2 text-sm font-medium">
        <Loader2 className="size-4 text-vivid-soft motion-safe:animate-spin" aria-hidden="true" />
        {t('wk.engine')}
        {run.max_turns > 0 && (
          <span className="ml-auto text-xs opacity-80 tabular">
            {t('wk.turn', { turn: Math.max(run.turn, 1), max: run.max_turns })}
          </span>
        )}
      </div>
      <StepBar
        className="grid-cols-[repeat(4,auto)]"
        index={index}
        steps={STEPS.map((key) => ({ key, label: t(`engine.short.${key}`) }))}
      />
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 flex-col">
          <span className="text-sm font-semibold">{t(`engine.step.${run.step || 'prepare'}`)}</span>
          <span className="text-xs opacity-80 tabular">
            {t('wk.elapsed', { step: duration(inStep), total: duration(total) })}
          </span>
        </div>
        <Button
          size="sm"
          className="shrink-0 border-white/25 bg-transparent text-inherit hover:bg-white/10"
          disabled={cancelling}
          onClick={onCancel}
          data-testid="engine-cancel"
        >
          <X />
          {cancelling ? t('wk.cancelling') : t('wk.cancel')}
        </Button>
      </div>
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
      className={cn('flex flex-col gap-2 rounded-[20px] p-4', BROWN)}
      data-testid="engine-failed"
    >
      <div className="flex items-center gap-2 text-sm font-semibold text-espresso-danger">
        <AlertTriangle className="size-4" aria-hidden="true" />
        {t('wk.failed')}
        <button
          type="button"
          aria-label={t('common.close')}
          onClick={onClose}
          className="ml-auto rounded-md p-1 text-inherit opacity-70 hover:opacity-100"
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
const WORLD = [1, 2, 3, 4, 5, 6, 7, 8].map((n) => `var(--color-world-${n})`);

/** The three countries served most on one line; the others show when their colour is pointed at. */
export function WorldTour({ week }: { week: Week }) {
  const t = useT();
  const lang = useLang();
  const list = countries(week.slots);
  const color = (code: string, i: number) => (code ? WORLD[i % WORLD.length] : 'var(--color-world-other)');
  const name = (code: string) => (code ? countryName(code, lang) : t('wk.otherCountry'));
  const recipes = (n: number) => (n === 1 ? t('wk.recipeOne') : t('wk.recipes', { n }));
  return (
    <section
      className="flex flex-col gap-2.5 rounded-[20px] border border-border bg-surface-raised p-4"
      data-testid="world"
    >
      <SectionTitle small>{t('wk.world')}</SectionTitle>
      {list.length === 0 ? (
        <p className="text-[13px] text-muted">{t('wk.worldEmpty')}</p>
      ) : (
        <>
          <div
            className="flex h-3.5 gap-0.5 overflow-hidden rounded-full"
            role="img"
            aria-label={list.map((c) => `${name(c.code)} : ${recipes(c.count)}`).join(', ')}
          >
            {list.map((c, i) => (
              <Tip
                key={c.code || 'other'}
                title={
                  <span className="flex items-center gap-1.5">
                    {c.code && <Flag code={c.code} still />}
                    {name(c.code)}
                  </span>
                }
                label={recipes(c.count)}
              >
                <div
                  data-testid="world-segment"
                  className="transition-[filter] hover:brightness-110"
                  style={{ flex: c.count, background: color(c.code, i) }}
                />
              </Tip>
            ))}
          </div>
          <ul className="flex justify-between gap-2 text-xs xl:gap-3 xl:text-[13px]" data-testid="world-top">
            {list.slice(0, 3).map((c) => (
              <li
                key={c.code || 'other'}
                className={cn('flex min-w-0 items-center gap-1 xl:gap-1.5', !c.code && 'text-subtle')}
              >
                {c.code && <Flag code={c.code} />}
                <span className="truncate">{name(c.code)}</span>
                <span className="text-muted tabular">{c.count}</span>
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
      className="flex flex-col gap-2.5 rounded-[20px] border border-border bg-surface-raised p-4"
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

const LINES = 3; // types shown; the others are behind « + n autres »

interface RemarkType {
  name: string;
  remarks: EngineRemark[];
}

/** The remarks type by type, in the order of the server: the same type stays at the same place while the menu changes. */
const byType = (remarks: EngineRemark[], unnamed: string): RemarkType[] => {
  const types = new Map<string, EngineRemark[]>();
  for (const r of remarks) {
    const name = r.short || unnamed; // the AI did not say it in a few words
    types.set(name, [...(types.get(name) ?? []), r]);
  }
  return [...types].map(([name, list]) => ({ name, remarks: list }));
};

/** « Le moteur signale » (R-MENU-09, 11, 12): the remarks on the menu as it stands. Folded: three lines at most, one per
 * type with its meals. Unfolded: the whole height of the column, in place of the other cards. ↻ asks the AI to read the
 * menu again: filled when the menu changed since it last did. onReview: absent while a menu is being made. */
export function EngineSays({
  week,
  reviewing,
  onReview,
  open,
  onOpen,
  onPoint,
}: {
  week: Week;
  reviewing: boolean;
  onReview?: () => void;
  open: boolean;
  onOpen: (open: boolean) => void;
  /** The meals (positions) of the remark under the pointer, to light up in the table; none when it leaves. */
  onPoint: (positions: number[]) => void;
}) {
  const t = useT();
  const lang = useLang();
  const [trace, setTrace] = useState(false);
  const remarks: EngineRemark[] = week.engine_remarks.map(remarkOf);
  const types = byType(remarks, t('wk.aiRemarks'));
  const { possible } = week.engine_review;
  const stale = possible && week.engine_review.stale;
  const hint = reviewing
    ? 'tip.reviewing'
    : !possible
      ? 'tip.reviewNothing'
      : stale
        ? 'tip.reviewStale'
        : 'tip.reviewFresh';
  const hidden = types.slice(LINES).reduce((n, x) => n + x.remarks.length, 0);
  const meal = (r: EngineRemark) => {
    const slot = week.slots.find((s) => s.position === r.position);
    return slot ? mealLabel(slot, lang, t) : t('trace.week');
  };
  const meals = (x: RemarkType) => [...new Set(x.remarks.map(meal))].join(', ');
  const points = (list: EngineRemark[]) => ({
    onMouseEnter: () => onPoint(list.flatMap((r) => r.position ?? [])),
    onMouseLeave: () => onPoint([]),
  });
  const link = 'italic underline-offset-2 hover:underline';
  return (
    <section
      className={cn(
        'flex flex-col gap-2 rounded-[20px] border border-primary-border bg-primary-softer p-4',
        open && 'sm:col-span-2 lg:absolute lg:inset-0',
      )}
      data-testid="engine-says"
    >
      <div className="-my-1.5 flex items-center justify-between gap-2">
        <h2 className="text-2xs font-semibold tracking-[0.08em] text-primary uppercase">
          {t('wk.engineSays')}
          {remarks.length > 0 && ` · ${remarks.length}`}
        </h2>
        <Tip title={t('wk.review')} label={t(hint)} side="left">
          <span>
            <Button
              size="icon-sm"
              variant={stale && !reviewing ? 'primary' : 'ghost'}
              className={cn('rounded-full', !stale && 'text-muted')}
              aria-label={t('wk.review')}
              data-testid="review"
              data-stale={stale || undefined}
              disabled={reviewing || !possible || !onReview}
              onClick={onReview}
            >
              <RefreshCw className={cn(reviewing && 'motion-safe:animate-spin')} />
            </Button>
          </span>
        </Tip>
      </div>
      <div className={open ? '-mr-2 min-h-0 flex-1 overflow-y-auto pt-1 pr-2' : undefined}>
        {remarks.length === 0 ? (
          <p className="text-[13px] text-muted">{t('wk.engineSaysNothing')}</p>
        ) : open ? (
          <ul className="flex flex-col gap-4 text-[13px] leading-5">
            {types.map((x) => (
              <li key={x.name} className="flex gap-2" data-testid="remark-type">
                <AlertTriangle className="mt-[3px] size-3.5 shrink-0 text-danger" aria-hidden="true" />
                <div className="flex min-w-0 flex-col gap-1">
                  <h3 className="font-semibold text-primary" {...points(x.remarks)}>
                    {x.name}
                  </h3>
                  {x.remarks.map((r) => (
                    <p key={r.text} className="text-muted" data-testid="remark-line" {...points([r])}>
                      {inline(`==${meal(r).replace('.', '')}== ${r.detail}`)}
                    </p>
                  ))}
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <ul className="text-[13px]">
            {types.slice(0, LINES).map((x) => (
              <li key={x.name}>
                <Tip
                  title={x.name}
                  label={x.remarks.map((r) => `- **${meal(r)}** : ${r.detail}`).join('\n')}
                  side="left"
                >
                  <button
                    type="button"
                    data-testid="remark"
                    className="flex h-[24px] w-full items-center gap-2 rounded-md text-left hover:text-primary"
                    onClick={() => onOpen(true)}
                  >
                    <AlertTriangle className="size-3.5 shrink-0 text-danger" aria-hidden="true" />
                    <span className="truncate">
                      {x.name}
                      <span className="text-muted"> · {meals(x)}</span>
                    </span>
                  </button>
                </Tip>
              </li>
            ))}
          </ul>
        )}
      </div>
      {open ? (
        <div className="flex items-center justify-between gap-3">
          {week.last_run?.status === 'done' ? (
            <button type="button" className={cn('text-xs text-muted', link)} onClick={() => setTrace(true)}>
              {t('wk.trace')}
            </button>
          ) : (
            <span />
          )}
          <button
            type="button"
            className={cn('text-[13px] text-primary', link)}
            onClick={() => onOpen(false)}
            data-testid="fold-remarks"
          >
            {t('wk.fold')}
          </button>
        </div>
      ) : (
        hidden > 0 && (
          <button
            type="button"
            className={cn('self-end text-[13px] text-primary', link)}
            onClick={() => onOpen(true)}
            data-testid="all-remarks"
          >
            {hidden === 1 ? t('wk.hiddenRemark') : t('wk.hiddenRemarks', { n: hidden })}
          </button>
        )
      )}
      {trace && <TraceDialog weekId={week.id} onClose={() => setTrace(false)} />}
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
            <p>{t('trace.offered', { ...trace.offered, plates: trace.offered.plates ?? 0 })}</p>
            <p>
              {t('trace.share', {
                discoveries: trace.share.discoveries_max ?? trace.share.discoveries ?? 0,
                plates: trace.share.plates ?? t('trace.free'),
              })}
            </p>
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
