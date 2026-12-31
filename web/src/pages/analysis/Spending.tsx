import { Link } from '@tanstack/react-router';
import { type ReactNode, useState } from 'react';
import { Choices } from '@/components/PageHeader';
import { Card } from '@/components/ui/card';
import { InfoHint } from '@/components/ui/input';
import { useLang, useT } from '@/i18n';
import type { Analysis, SpendingOf } from '@/lib/api';
import { cn, parseIsoDate } from '@/lib/utils';
import { useMoney } from '../products/shared';
import { type Bar, Chart } from './Chart';
import type { Filter, Shown } from './Products';
import { Change, Gap, useDay, useEuros, usePercent } from './shared';

const GRADES = ['a', 'b', 'c', 'd', 'e'] as const;
const MANY_WEEKS = 26; // more than that: by month at first

/** R-SPEND: do I spend more, where, and what can be done about it. */
export function Spending({ data: a, onProducts }: { data: Analysis; onProducts: (shown: Shown) => void }) {
  const t = useT();
  const day = useDay();
  const [measure, setMeasure] = useState<'spent' | 'meal'>('spent');
  const [asked, setUnit] = useState<'week' | 'month' | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const unit = asked ?? (a.weeks.length > MANY_WEEKS ? 'month' : 'week');
  const monthly = measure === 'spent' && unit === 'month';
  const of = useMonthName();
  const name = (start: string) => (monthly ? of(start, 'long') : t('spend.weekOf', { day: day(start) }));
  // What is looked at: the one clicked, for as long as it is shown.
  const all: SpendingOf[] = monthly ? a.months : a.weeks;
  const one = all.find((x) => x.start === picked);
  const change = (then: () => void) => {
    setPicked(null);
    then();
  };
  return (
    <div className="flex flex-col gap-4">
      <Figures data={a} />
      <div className="grid gap-4 min-[1100px]:grid-cols-[minmax(0,1.43fr)_minmax(0,1fr)]">
        <Card className="flex flex-col gap-4 p-4.5">
          <ChartCard
            data={a}
            measure={measure}
            monthly={monthly}
            picked={one?.start ?? null}
            name={name}
            onMeasure={(m) => change(() => setMeasure(m))}
            onUnit={(u) => change(() => setUnit(u))}
            onPick={setPicked}
          />
        </Card>
        <Aisles
          of={one ?? a}
          title={one ? name(one.start) : undefined}
          onAll={() => setPicked(null)}
          onAisle={(aisle) =>
            onProducts({ aisle, only: one && { title: name(one.start), bought: one.bought } })
          }
        />
      </div>
      <div className="grid gap-4 min-[1100px]:grid-cols-3">
        <Movers data={a} onAll={(filter) => onProducts({ filter })} />
        <Cheap data={a} onAll={() => onProducts({ filter: 'cheaper' })} />
        <Quality quality={a.quality} />
      </div>
    </div>
  );
}

function useMonthName() {
  const lang = useLang();
  return (start: string, month: 'short' | 'long') =>
    parseIsoDate(start).toLocaleDateString(lang, { month, year: month === 'long' ? 'numeric' : undefined });
}

// ---------------------------------------------------------------- the figures

function Figures({ data: a }: { data: Analysis }) {
  const t = useT();
  const day = useDay();
  const euros = useEuros();
  const money = useMoney();
  const percent = usePercent();
  const mean = a.average.week;
  const last = a.weeks[a.weeks.length - 1];
  const meal = a.meals.weeks[a.meals.weeks.length - 1];
  return (
    <Card
      className="grid grid-cols-2 overflow-hidden p-0 max-sm:grid-cols-1 min-[1100px]:grid-cols-5 [&>*]:border-border max-[1100px]:[&>*]:border-b min-[1100px]:[&>*:not(:last-child)]:border-r"
      data-testid="spend-figures"
    >
      <Figure
        label={t('spend.perWeek')}
        value={mean === null ? '—' : euros(mean)}
        note={mean === null ? t('spend.tooFew') : t('spend.perMonth', { amount: euros((mean * 52) / 12) })}
      />
      <Figure
        label={t('spend.perMeal')}
        hint={t('spend.perMealHint')}
        value={meal ? money(meal.cost) : '—'}
        note={
          !meal ? (
            t('spend.noMeal')
          ) : a.meals.average !== null ? (
            <Gap value={meal.cost} average={a.meals.average} say={money} />
          ) : a.meals.weeks.length === 1 ? (
            t('spend.firstMeal')
          ) : (
            t('spend.fewMeals', { day: day(meal.start) })
          )
        }
      />
      <Figure
        label={t('spend.lastWeek', { day: day(last.start) })}
        value={euros(last.paid)}
        beside={
          mean !== null && (
            <span
              className={cn(
                'text-sm font-semibold',
                last.paid > mean ? 'text-danger' : last.paid < mean && 'text-success',
              )}
            >
              {percent((last.paid / mean - 1) * 100, 0)}
            </span>
          )
        }
        note={mean === null ? t('spend.tooFew') : <Gap value={last.paid} average={mean} say={euros} />}
      />
      <Figure
        label={t('spend.inflation')}
        hint={t('spend.inflationHint')}
        value={a.inflation ? percent(a.inflation.percent) : '—'}
        note={a.inflation ? t('spend.inflationOn', { n: a.inflation.products }) : t('spend.noInflation')}
      />
      <Figure
        label={t('spend.paid')}
        value={euros(a.paid)}
        note={t(a.orders.length > 1 ? 'spend.ordersSince' : 'spend.orderOn', {
          n: a.orders.length,
          day: day(a.orders[0].day),
        })}
      />
    </Card>
  );
}

function Figure({
  label,
  value,
  beside,
  hint,
  note,
}: {
  label: string;
  value: string;
  beside?: ReactNode;
  hint?: string;
  note: ReactNode;
}) {
  return (
    <div className="flex flex-col px-4.5 py-3">
      <h3 className="flex items-center gap-1.5 text-sm text-muted">
        {label}
        {hint && <InfoHint id={`hint-${label}`} label={label} hint={hint} />}
      </h3>
      <p className="flex items-baseline gap-2.5">
        <span className="font-display text-[27px] leading-8 font-bold tabular">{value}</span>
        {beside}
      </p>
      <p className="text-xs text-muted">{note}</p>
    </div>
  );
}

// ---------------------------------------------------------------- the chart

function ChartCard({
  data: a,
  measure,
  monthly,
  picked,
  name,
  onMeasure,
  onUnit,
  onPick,
}: {
  data: Analysis;
  measure: 'spent' | 'meal';
  monthly: boolean;
  picked: string | null;
  name: (start: string) => string;
  onMeasure: (m: 'spent' | 'meal') => void;
  onUnit: (u: 'week' | 'month') => void;
  onPick: (start: string) => void;
}) {
  const t = useT();
  const day = useDay();
  const euros = useEuros();
  const money = useMoney();
  const month = useMonthName();
  const meal = measure === 'meal';
  const say = meal ? money : euros;
  const average = meal ? a.meals.average : a.average[monthly ? 'month' : 'week'];
  const gap = (value: number) => {
    if (average === null) return undefined;
    const d = say(Math.abs(value - average));
    return d === say(0) ? t('spend.same') : t(value > average ? 'spend.more' : 'spend.less', { gap: d });
  };
  const bars: Bar[] = meal
    ? a.meals.weeks.map((w) => ({
        key: w.start,
        label: day(w.start),
        title: name(w.start),
        value: w.cost,
        note: gap(w.cost),
      }))
    : monthly
      ? a.months.map((m) => ({
          key: m.start,
          label: month(m.start, 'short'),
          title: name(m.start),
          value: m.paid,
          note: m.whole ? gap(m.paid) : t('spend.partMonth'),
        }))
      : a.weeks.map((w) => ({
          key: w.start,
          label: day(w.start),
          title: name(w.start),
          value: w.paid,
          note: gap(w.paid),
        }));
  const shown = bars.find((b) => b.key === picked) ?? bars[bars.length - 1];
  return (
    <>
      <div className="flex min-h-9 flex-wrap items-center gap-x-4 gap-y-2">
        <fieldset aria-label={t('spend.measure')} className="flex gap-5">
          {(['spent', 'meal'] as const).map((m) => (
            <button
              key={m}
              type="button"
              aria-pressed={measure === m}
              className={cn(
                'border-b-3 text-lg pointer-coarse:min-h-[44px]',
                measure === m
                  ? 'border-highlight font-semibold'
                  : 'border-transparent text-muted hover:text-foreground',
              )}
              onClick={() => onMeasure(m)}
            >
              {t(`spend.measure.${m}`)}
            </button>
          ))}
        </fieldset>
        {average !== null && (
          <span className="flex items-center gap-2 text-sm text-muted">
            <span aria-hidden="true" className="w-6 border-t-2 border-dashed border-foreground" />
            {t('spend.mean', { amount: say(average) })}
          </span>
        )}
        {!meal && (
          <span className="ml-auto">
            <Choices
              label={t('spend.by')}
              options={(['week', 'month'] as const).map((key) => ({ key, label: t(`spend.by.${key}`) }))}
              value={monthly ? 'month' : 'week'}
              onChange={onUnit}
            />
          </span>
        )}
      </div>
      {shown ? (
        <>
          <Chart
            bars={bars}
            average={average}
            chosen={shown.key}
            onChoose={onPick}
            say={say}
            label={t(`spend.measure.${measure}`)}
          />
          <div
            className="flex min-h-9 flex-wrap items-center gap-x-2.5 gap-y-1 rounded-xl bg-primary-softer px-3.5 py-2 text-sm"
            aria-live="polite"
            data-testid="spend-chosen"
          >
            <strong className="font-semibold">
              {shown.title}, {say(shown.value)}
            </strong>
            <span>
              {meal
                ? t('spend.served', {
                    meals: a.meals.weeks.find((w) => w.start === shown.key)?.meals ?? 0,
                    served: a.meals.weeks.find((w) => w.start === shown.key)?.served ?? 0,
                  })
                : null}
              {meal && shown.note && ', '}
              {shown.note}
            </span>
            <span className="ml-auto flex flex-wrap gap-x-4">
              {meal ? (
                <Link to="/" search={{ start: shown.key }} className={LINK}>
                  {t('spend.seeMenu')}
                </Link>
              ) : (
                <InvoiceLinks of={(monthly ? a.months : a.weeks).find((x) => x.start === shown.key)} />
              )}
            </span>
          </div>
        </>
      ) : (
        <p className="m-auto max-w-sm py-8 text-center text-sm text-muted">{t('spend.noMealYet')}</p>
      )}
    </>
  );
}

const LINK = 'font-semibold text-primary hover:underline pointer-coarse:py-2.5';

function InvoiceLinks({ of }: { of?: SpendingOf }) {
  const t = useT();
  const euros = useEuros();
  const orders = of?.orders ?? [];
  if (orders.length > 3)
    return (
      <Link to="/analyse" search={{ tab: 'invoices' }} className={LINK}>
        {t('spend.seeInvoices')}
      </Link>
    );
  return orders.map((o) => (
    <Link key={o.id} to="/analyse" search={{ tab: 'invoices', invoice: o.id }} className={LINK}>
      {orders.length === 1 ? t('spend.seeInvoice') : t('spend.seeInvoiceOf', { amount: euros(o.paid) })}
    </Link>
  ));
}

// ---------------------------------------------------------------- where the money goes

function Aisles({
  of: { aisles, rest },
  title,
  onAll,
  onAisle,
}: {
  of: Pick<Analysis, 'aisles' | 'rest'>;
  title?: string;
  onAll: () => void;
  onAisle: (aisle: string) => void;
}) {
  const t = useT();
  const money = useMoney();
  const most = aisles[0]?.spent ?? 1;
  const total = aisles.reduce((sum, x) => sum + x.spent, 0);
  return (
    <Card className="flex flex-col p-4.5" data-testid="spend-aisles">
      <div className="mb-2 flex min-h-7 flex-wrap items-baseline justify-between gap-x-3">
        <h3 className="text-lg font-semibold">{t('spend.byAisle')}</h3>
        {title ? (
          <span className="text-sm">
            {title}{' '}
            <button type="button" className={cn('ml-2', LINK)} onClick={onAll}>
              {t('spend.seeAll')}
            </button>
          </span>
        ) : (
          <span className="text-xs text-muted">{t('spend.clickAisle')}</span>
        )}
      </div>
      <ul className="flex flex-1 flex-col justify-between">
        {aisles.map((x) => (
          <li key={x.name}>
            <button
              type="button"
              className="-mx-2 grid min-h-7 w-[calc(100%+16px)] grid-cols-[minmax(0,9rem)_minmax(0,1fr)_5.5rem_2.5rem] items-center gap-3 rounded-md px-2 text-left text-sm hover:bg-primary-softer pointer-coarse:min-h-[44px]"
              onClick={() => onAisle(x.name)}
            >
              <span className="truncate">{x.name || t('prod.toClassify')}</span>
              <span
                aria-hidden="true"
                className="h-2.5 rounded-r-sm bg-(--color-primary)"
                style={{ width: `${Math.max(1, (x.spent / most) * 100)}%` }}
              />
              <span className="text-right font-semibold tabular">{money(x.spent)}</span>
              <span className="text-right text-xs text-muted tabular">
                {Math.round((x.spent / total) * 100)} %
              </span>
            </button>
          </li>
        ))}
      </ul>
      {Math.abs(rest) >= 0.01 && (
        <p className="mt-2 flex justify-between border-t border-border pt-2 text-xs text-muted">
          {t('spend.rest')}
          <span className="tabular">{money(rest).replace('-', '−')}</span>
        </p>
      )}
    </Card>
  );
}

// ---------------------------------------------------------------- what can be done about it

function ActionCard({
  title,
  onAll,
  aside,
  children,
}: {
  title: string;
  onAll?: () => void;
  aside?: string;
  children: ReactNode;
}) {
  const t = useT();
  return (
    <Card className="flex flex-col gap-1 p-4.5">
      <div className="flex items-baseline justify-between gap-3">
        <h3 className="text-lg font-semibold">{title}</h3>
        {onAll && (
          <button
            type="button"
            className={cn('text-sm', LINK)}
            aria-label={`${t('spend.seeAll')} : ${title}`}
            onClick={onAll}
          >
            {t('spend.seeAll')}
          </button>
        )}
        {aside && <span className="text-xs text-muted">{aside}</span>}
      </div>
      {children}
    </Card>
  );
}

const None = ({ children }: { children: ReactNode }) => <p className="py-3 text-sm text-muted">{children}</p>;

function Movers({ data: a, onAll }: { data: Analysis; onAll: (filter: Filter) => void }) {
  const t = useT();
  const money = useMoney();
  const rows = a.movers.flatMap((id) => a.products.find((p) => p.id === id) ?? []);
  const rising = rows.some((p) => (p.price?.percent ?? 0) > 0);
  return (
    <ActionCard
      title={t('spend.movers')}
      onAll={rows.length ? () => onAll(rising ? 'up' : 'down') : undefined}
    >
      {rows.length === 0 && <None>{t('spend.noMover')}</None>}
      <ul className="divide-y divide-border">
        {rows.map(
          (p) =>
            p.price && (
              <li
                key={p.id}
                className="grid grid-cols-[minmax(0,1fr)_auto_4.75rem] items-center gap-3 py-1.5 text-sm"
              >
                <span className="truncate">{p.name}</span>
                <span className="text-xs text-muted tabular">
                  {money(p.price.first).replace(/\s?€/, '')} → {money(p.price.last)}
                  {p.price.unit && `/${p.price.unit}`}
                </span>
                <span className="text-right font-semibold tabular">
                  <Change percent={p.price.percent} />
                </span>
              </li>
            ),
        )}
      </ul>
    </ActionCard>
  );
}

function Cheap({ data: a, onAll }: { data: Analysis; onAll: () => void }) {
  const t = useT();
  const money = useMoney();
  const percent = usePercent();
  return (
    <ActionCard title={t('spend.cheaper')} onAll={a.cheaper.length ? onAll : undefined}>
      {a.cheaper.length === 0 && <None>{t('spend.noCheaper')}</None>}
      <ul className="divide-y divide-border">
        {a.cheaper.slice(0, 2).map((x) => (
          <li
            key={`${x.now.id}-${x.best.id}`}
            className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 py-1.5 text-sm"
          >
            <span className="truncate">{[x.now.name, x.now.brand].filter(Boolean).join(', ')}</span>
            <span className="text-xs text-muted tabular">
              {money(x.now.price)}/{x.now.unit}
            </span>
            <span className="truncate font-semibold">
              {[x.best.name, x.best.brand].filter(Boolean).join(', ')}
            </span>
            <span className="font-semibold text-success tabular">
              {money(x.best.price)}/{x.best.unit}, {percent(x.percent, 0)}
            </span>
          </li>
        ))}
      </ul>
    </ActionCard>
  );
}

function Quality({ quality }: { quality: Analysis['quality'] }) {
  const t = useT();
  return (
    <ActionCard title={t('spend.quality')} aside="Nutri-Score">
      {!quality ? (
        <None>{t('spend.noQuality')}</None>
      ) : (
        <div className="flex flex-col gap-2 pt-1.5 text-sm" data-testid="spend-quality">
          <ul className="flex h-7 gap-0.5 overflow-hidden rounded-md">
            {GRADES.filter((g) => quality.shares[g] > 0).map((g) => (
              <li
                key={g}
                className={cn(
                  'flex items-center justify-center overflow-hidden text-xs font-bold',
                  g === 'a' || g === 'e' ? 'text-grade-light' : 'text-grade-dark',
                )}
                style={{ width: `${quality.shares[g]}%`, background: `var(--color-grade-${g})` }}
              >
                <span aria-hidden="true">{quality.shares[g] >= 5 && g.toUpperCase()}</span>
                <span className="sr-only">
                  {g.toUpperCase()} : {Math.round(quality.shares[g])} %
                </span>
              </li>
            ))}
          </ul>
          <p className="flex justify-between gap-3">
            <span>{t('spend.good', { n: Math.round(quality.shares.a + quality.shares.b) })}</span>
            <span>{t('spend.bad', { n: Math.round(quality.shares.d + quality.shares.e) })}</span>
          </p>
          <p className="text-xs text-muted">{t('spend.qualityHint', { n: quality.products })}</p>
        </div>
      )}
    </ActionCard>
  );
}
