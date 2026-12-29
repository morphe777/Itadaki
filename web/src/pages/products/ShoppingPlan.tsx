import { Sparkles } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { useToast } from '@/components/ui/toast';
import { Tip } from '@/components/ui/tooltip';
import { errorText, useLang, useT } from '@/i18n';
import type { Order, ProductChoice, ShoppingProducts } from '@/lib/api';
import { cn, formatDate } from '@/lib/utils';
import { RunBar, useStartRun } from './RunBar';
import { pack, useMoney, useProductRun, useStores } from './shared';

export type PlanChoice = 'best' | 'two';

/** What the list shows: everything, or the lines that wait for something. */
export const LINE_FILTERS = ['all', 'none', 'ask', 'home'] as const;
export type LineFilter = (typeof LINE_FILTERS)[number];
export const shows = (view: ShoppingProducts, itemId: number, filter: LineFilter): boolean => {
  const line = view.lines[itemId];
  if (filter === 'all') return true;
  if (filter === 'none') return !!line && !line.ignored && line.choices.length === 0;
  return line?.stock?.state === filter;
};

/** The product of a line for the order chosen: the first of its products that this store sells. */
export function choiceOf(
  view: ShoppingProducts,
  itemId: number,
  plan: PlanChoice,
): { choice: ProductChoice; store?: string } | null {
  const choices = view.lines[itemId]?.choices ?? [];
  const order = view.plan?.[plan] ?? view.plan?.best;
  const store = order?.lines[itemId];
  // R-LAST-07: a product that counts alone is never replaced without asking.
  const offered = choices[0]?.alone ? choices.slice(0, 1) : choices;
  const sold = store ? offered.find((c) => c.stores[store]) : undefined;
  return sold ? { choice: sold, store } : choices[0] ? { choice: choices[0] } : null;
}

/** R-ORDER-01: what the list costs in one order, or in two when it is worth it. */
export function ShoppingPlan({
  view,
  weekId,
  plan,
  onPlan,
  onShow,
}: {
  view: ShoppingProducts;
  weekId: number;
  plan: PlanChoice;
  onPlan: (p: PlanChoice) => void;
  onShow: (f: LineFilter) => void;
}) {
  const t = useT();
  const lang = useLang();
  const toast = useToast();
  const money = useMoney();
  const stores = useStores();
  const { running } = useProductRun();
  const start = useStartRun((e) => toast(errorText(lang, e), { tone: 'error' }));
  const name = (id: string) => stores.find((s) => s.id === id)?.name ?? id;
  const count = Object.values(view.lines).filter((l) => !l.ignored).length;
  const stocks = Object.values(view.lines).map((l) => l.stock?.state);
  const asked = stocks.filter((s) => s === 'ask').length;
  const home = stocks.filter((s) => s === 'home').length;
  if (count + home === 0) return null;
  // Each count leads to its lines.
  const link = (filter: LineFilter, label: string, className = '') => (
    <button
      type="button"
      className={cn('underline decoration-dotted underline-offset-4 hover:text-primary', className)}
      onClick={() => onShow(filter)}
    >
      {label}
    </button>
  );
  const option = (key: PlanChoice, o: Order) => (
    <button
      key={key}
      type="button"
      aria-pressed={plan === key}
      className={cn(
        'flex min-w-56 flex-1 flex-col gap-0.5 rounded-xl border px-4 py-3 text-left text-sm transition-colors hover:border-border-hover',
        plan === key ? 'border-primary bg-primary-softer' : 'border-border-strong bg-surface',
      )}
      onClick={() => onPlan(key)}
    >
      <span className="flex items-baseline justify-between gap-3 font-semibold">
        {o.stores.map(name).join(' + ')}
        <span className="tabular">{money(o.total)}</span>
      </span>
      <span className="text-xs text-muted">
        {t('prod.orderLines', { n: Object.keys(o.lines).length, total: count })}
        {o.stores.length > 1 && ` · ${o.stores.map((s) => `${name(s)} ${money(o.subtotals[s])}`).join(', ')}`}
      </span>
      {key === 'two' && view.plan && (
        <span className="text-xs text-success">
          {[
            view.plan.saving > 0 && t('prod.saves', { v: money(view.plan.saving) }),
            view.plan.more > 0 && t('prod.moreLines', { n: view.plan.more }),
          ]
            .filter(Boolean)
            .join(' · ')}
        </span>
      )}
      {o.below.map((s) => (
        <span key={s} className="text-xs text-danger">
          {t('prod.below', { store: name(s), min: money(stores.find((x) => x.id === s)?.min_order ?? 0) })}
        </span>
      ))}
    </button>
  );
  return (
    <Card className="mb-4 flex flex-col gap-3 p-4" data-testid="shopping-plan">
      {view.plan && (
        <div className="flex flex-wrap gap-3">
          {option('best', view.plan.best)}
          {view.plan.two && option('two', view.plan.two)}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm text-muted">
        <span hidden={count === 0}>
          {view.missing > 0 ? link('none', t('prod.linesMissing', { n: view.missing })) : t('prod.linesAll')}
          {view.unpriced > 0 && ` ${t('prod.linesUnpriced', { n: view.unpriced })}`}
        </span>
        {home > 0 && link('home', t('stock.homeCount', { n: home }))}
        {asked > 0 && link('ask', t('stock.askCount', { n: asked }), 'font-medium text-foreground')}
        {view.missing > 0 && (
          <Button
            size="sm"
            className="ml-auto"
            disabled={running || start.isPending}
            onClick={() => start.mutate({ kind: 'link', week_id: weekId })}
          >
            <Sparkles />
            {t('prod.aiChooses', { n: view.missing })}
          </Button>
        )}
      </div>
      {running && <RunBar />}
    </Card>
  );
}

/** Under the name of a line: the packs of its product, the store and the cost; opens the choice of the product. */
export function LineProduct({
  view,
  itemId,
  plan,
  onOpen,
}: {
  view: ShoppingProducts;
  itemId: number;
  plan: PlanChoice;
  onOpen: () => void;
}) {
  const t = useT();
  const money = useMoney();
  const stores = useStores();
  const state = view.lines[itemId];
  if (state?.ignored && state.stock) return null;
  const found = choiceOf(view, itemId, plan);
  const c = found?.choice;
  const at = found?.store ? c?.stores[found.store] : undefined;
  const line = (
    <button
      type="button"
      className={cn(
        'max-w-full truncate px-2 pb-1 text-left text-xs hover:text-primary',
        c ? 'text-muted' : 'text-subtle',
      )}
      onClick={onOpen}
    >
      {c
        ? [
            `${c.sure ? '' : '≈ '}${c.packs} × ${c.name}`,
            pack(c),
            c.doubtful && t('prod.doubtful'),
            at &&
              found?.store &&
              `${stores.find((s) => s.id === found.store)?.name ?? found.store} ${money(at.cost)}`,
          ]
            .filter(Boolean)
            .join(' · ')
        : t(state?.ignored ? 'home.never' : 'prod.toChoose')}
    </button>
  );
  return c ? (
    <Tip
      title={[c.name, c.brand].filter(Boolean).join(' · ')}
      label={c.doubtful ? t('prod.doubtfulWhy') : undefined}
    >
      {line}
    </Tip>
  ) : (
    line
  );
}

/** R-LAST-03: « Is there any left? », or what the invoices say of it. */
export function LineStock({
  view,
  itemId,
  onAnswer,
  onNever,
}: {
  view: ShoppingProducts;
  itemId: number;
  onAnswer: (left: boolean) => void;
  /** R-LAST-05: never bought here. */
  onNever: () => void;
}) {
  const t = useT();
  const lang = useLang();
  const s = view.lines[itemId]?.stock;
  if (!s) return null;
  const day = (d: string | null) => (d ? formatDate(d, lang) : '');
  const answer = (left: boolean, label: string) => (
    <Button size="sm" onClick={() => onAnswer(left)}>
      {label}
    </Button>
  );
  return (
    <div className="flex flex-wrap items-center gap-2 px-2 pb-1.5 text-xs" data-testid="stock">
      <Tip
        title={t(`stock.${s.state}`)}
        label={[
          t(`stock.why.${s.why}`, { until: day(s.until) }),
          s.last && t('stock.last', { day: day(s.last) }),
          s.state === 'ask' && t('stock.noAnswer'),
        ]
          .filter(Boolean)
          .join('\n')}
      >
        <span
          className={s.state === 'home' ? 'text-success' : s.state === 'ask' ? 'font-medium' : 'text-muted'}
        >
          {t(`stock.${s.state}`)}
        </span>
      </Tip>
      {s.state === 'ask' && answer(true, t('stock.yes'))}
      {s.state === 'ask' && answer(false, t('stock.no'))}
      {s.state === 'ask' && (
        <Button size="sm" variant="ghost" onClick={onNever}>
          {t('home.never')}
        </Button>
      )}
      {s.state === 'home' && answer(false, t('stock.buyIt'))}
      {s.state === 'buy' && answer(true, t('stock.some'))}
    </div>
  );
}
