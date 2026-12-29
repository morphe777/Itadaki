import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { ReceiptText, TrendingDown, TrendingUp } from 'lucide-react';
import { useState } from 'react';
import { PageHeader } from '@/components/PageHeader';
import { Card, EmptyState, GroupTitle } from '@/components/ui/card';
import { SortableTable } from '@/components/ui/sortable-table';
import { Tip } from '@/components/ui/tooltip';
import { useLang, useT } from '@/i18n';
import { type Analysis, type AnalysisProduct, api } from '@/lib/api';
import { cn, formatDate, parseIsoDate } from '@/lib/utils';
import { ProductEditor } from './products/ProductEditor';
import { PRODUCTS, useMoney, useProducts } from './products/shared';

const PERIODS = [
  { key: '3', days: 91 },
  { key: '12', days: 365 },
  { key: 'all', days: null },
] as const;
type Period = (typeof PERIODS)[number]['key'];
const MOST_COLUMNS = 16; // more orders than that: one column a month

/** R-SPEND: what the invoices say of the spending and of the prices. */
export function AnalysisPage() {
  const t = useT();
  const lang = useLang();
  const money = useMoney();
  const [period, setPeriod] = useState<Period>('3');
  const [open, setOpen] = useState<number | null>(null);
  const days = PERIODS.find((p) => p.key === period)?.days;
  const data = useQuery({
    // With the products: a new invoice or a card corrected changes both.
    queryKey: [...PRODUCTS, 'analysis', period],
    queryFn: () => api.get<Analysis>(`/analysis${days ? `?days=${days}` : ''}`),
    placeholderData: (previous) => previous, // the former figures stay until the new ones come
  });
  const product = useProducts().data?.find((p) => p.id === open);
  const a = data.data;
  const percent = (n: number) =>
    `${n > 0 ? '+' : ''}${n.toLocaleString(lang, { maximumFractionDigits: 1 })} %`.replace('-', '−');
  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title={t('nav.analysis')}
        tabs={PERIODS.map((p) => ({ key: p.key, label: t(`spend.period.${p.key}`) }))}
        value={period}
        onChange={setPeriod}
      />
      {!a ? (
        <p className="text-muted">{t('common.loading')}</p>
      ) : a.orders.length === 0 ? (
        <Card>
          <EmptyState
            icon={<ReceiptText />}
            action={
              <Link to="/produits" className="font-medium text-primary hover:underline">
                {t('prod.importInvoices')}
              </Link>
            }
          >
            {t(period === 'all' ? 'spend.none' : 'spend.noneInPeriod')}
          </EmptyState>
        </Card>
      ) : (
        <div className={cn('flex flex-col gap-5', data.isPlaceholderData && 'opacity-60')}>
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-4" data-testid="spend-figures">
            <Figure label={t('spend.paid')} value={money(a.paid)} />
            <Figure label={t('spend.orders')} value={String(a.orders.length)} />
            <Figure label={t('spend.average')} value={a.average === null ? '—' : money(a.average)} />
            <Figure
              label={t('spend.inflation')}
              hint={t('spend.inflationHint')}
              value={a.inflation ? percent(a.inflation.percent) : '—'}
              note={a.inflation ? t('spend.inflationOn', { n: a.inflation.products }) : undefined}
            />
          </div>
          <div className="grid items-start gap-5 lg:grid-cols-2">
            <Columns orders={a.orders} />
            <Aisles data={a} />
          </div>
          <SortableTable<AnalysisProduct>
            rows={a.products}
            rowKey={(p) => p.id}
            initialSort="spent"
            initialDir={-1}
            onRowClick={(p) => setOpen(p.id)}
            columns={[
              {
                key: 'name',
                label: t('prod.product'),
                value: (p) => p.name,
                render: (p) => (
                  <div className="min-w-0 py-1">
                    <button
                      type="button"
                      className="block max-w-full truncate text-left font-medium hover:text-primary"
                      onClick={(e) => {
                        e.stopPropagation();
                        setOpen(p.id);
                      }}
                    >
                      {p.name}
                    </button>
                    <span className="block truncate text-xs text-muted">
                      {[p.brand, p.section].filter(Boolean).join(' · ')}
                    </span>
                  </div>
                ),
              },
              {
                key: 'bought',
                label: t('spend.bought'),
                value: (p) => p.bought,
                className: 'w-24 text-right tabular max-sm:hidden',
              },
              {
                key: 'spent',
                label: t('spend.spent'),
                value: (p) => p.spent,
                className: 'w-24 text-right tabular',
                render: (p) => money(p.spent),
              },
              {
                key: 'prices',
                label: t('spend.prices'),
                value: (p) => p.price?.last ?? null,
                className: 'w-60 text-right tabular max-md:hidden',
                render: (p) =>
                  p.price && (
                    <span className="text-muted">
                      {money(p.price.first)} → {money(p.price.last)}
                      {p.price.unit && `/${p.price.unit}`}
                    </span>
                  ),
              },
              {
                key: 'change',
                label: t('spend.change'),
                value: (p) => p.price?.percent ?? null,
                className: 'w-28 text-right tabular',
                render: (p) =>
                  p.price && <Change percent={p.price.percent} text={percent(p.price.percent)} />,
              },
            ]}
          />
          <p className="text-xs text-muted">{t('spend.help')}</p>
        </div>
      )}
      {product && <ProductEditor key={product.id} product={product} onClose={() => setOpen(null)} />}
    </div>
  );
}

function Columns({ orders }: { orders: Analysis['orders'] }) {
  const t = useT();
  const lang = useLang();
  const money = useMoney();
  const monthly = orders.length > MOST_COLUMNS;
  const columns = monthly ? byMonth(orders, lang) : byOrder(orders, lang);
  const step = niceStep(Math.max(...columns.map((c) => c.paid)) / 4);
  const top = step * Math.ceil(Math.max(...columns.map((c) => c.paid)) / step);
  const ticks = [...Array(Math.round(top / step) + 1).keys()].map((n) => n * step).reverse();
  return (
    <Card className="flex flex-col gap-4">
      <GroupTitle>{t(monthly ? 'spend.byMonth' : 'spend.byOrder')}</GroupTitle>
      <div className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-2" data-testid="spend-columns">
        <div className="flex h-48 flex-col justify-between text-right text-2xs text-muted tabular">
          {ticks.map((n) => (
            <span key={n} className="-my-2">
              {n.toLocaleString(lang)} €
            </span>
          ))}
        </div>
        <div className="relative h-48">
          <div aria-hidden="true" className="absolute inset-0 flex flex-col justify-between">
            {ticks.map((n) => (
              <span key={n} className="h-px bg-border" />
            ))}
          </div>
          <ul className="absolute inset-0 flex">
            {columns.map((c) => (
              <li key={c.key} className="h-full min-w-0 flex-1">
                <Tip title={money(c.paid)} label={c.title}>
                  <button
                    type="button"
                    aria-label={`${c.title} : ${money(c.paid)}`}
                    className="group flex size-full cursor-default items-end justify-center rounded-sm px-px"
                  >
                    <span
                      className="w-full max-w-6 rounded-t-sm bg-(--color-primary) group-hover:opacity-80"
                      style={{ height: `${(c.paid / top) * 100}%` }}
                    />
                  </button>
                </Tip>
              </li>
            ))}
          </ul>
        </div>
        <span />
        <div aria-hidden="true" className="flex pt-1.5 text-2xs text-muted tabular">
          {columns.map((c, n) => (
            <span
              key={c.key}
              className={cn(
                'min-w-0 flex-1 text-center whitespace-nowrap',
                // Narrow screen: one day out of three, the others are in the tooltip.
                columns.length > 6 && n % 3 !== 0 && 'max-xl:invisible',
              )}
            >
              {c.label}
            </span>
          ))}
        </div>
      </div>
    </Card>
  );
}

function Aisles({ data: { aisles, rest } }: { data: Analysis }) {
  const t = useT();
  const money = useMoney();
  const most = aisles[0]?.spent ?? 1;
  const total = aisles.reduce((sum, x) => sum + x.spent, 0);
  return (
    <Card className="flex flex-col gap-4">
      <GroupTitle>{t('spend.byAisle')}</GroupTitle>
      <ul className="flex flex-col gap-2.5" data-testid="spend-aisles">
        {aisles.map((x) => (
          <li
            key={x.name}
            className="grid grid-cols-[minmax(0,9rem)_minmax(0,1fr)_5rem_2.5rem] items-center gap-3 text-sm"
          >
            <span className="truncate">{x.name || t('prod.toClassify')}</span>
            <span
              aria-hidden="true"
              className="h-3 rounded-r-sm bg-(--color-primary)"
              style={{ width: `${Math.max(1, (x.spent / most) * 100)}%` }}
            />
            <span className="text-right tabular">{money(x.spent)}</span>
            <span className="text-right text-xs text-muted tabular">
              {Math.round((x.spent / total) * 100)} %
            </span>
          </li>
        ))}
      </ul>
      {Math.abs(rest) >= 0.01 && (
        <p className="flex justify-between border-t border-border pt-3 text-xs text-muted">
          {t('spend.rest')}
          <span className="tabular">{money(rest)}</span>
        </p>
      )}
    </Card>
  );
}

function Figure({
  label,
  value,
  hint,
  note,
}: {
  label: string;
  value: string;
  hint?: string;
  note?: string;
}) {
  return (
    <Card className="flex flex-col gap-1 p-4">
      <GroupTitle hint={hint}>{label}</GroupTitle>
      <p className="text-2xl font-semibold">{value}</p>
      {note && <p className="text-xs text-muted">{note}</p>}
    </Card>
  );
}

/** Dearer or cheaper: the arrow and the sign say it, the colour helps. */
function Change({ percent, text }: { percent: number; text: string }) {
  if (percent === 0) return <span className="text-subtle">=</span>;
  const Icon = percent > 0 ? TrendingUp : TrendingDown;
  return (
    <span className={cn('inline-flex items-center gap-1', percent > 0 ? 'text-danger' : 'text-success')}>
      <Icon className="size-3.5" aria-hidden="true" />
      {text}
    </span>
  );
}

interface Column {
  key: string;
  label: string;
  title: string;
  paid: number;
}

function byOrder(orders: Analysis['orders'], lang: 'fr' | 'en'): Column[] {
  return orders.map((o) => {
    const title = formatDate(o.day, lang);
    return { key: String(o.id), label: title.slice(0, 5), title, paid: o.paid };
  });
}

function byMonth(orders: Analysis['orders'], lang: 'fr' | 'en'): Column[] {
  const months = new Map<string, Column>();
  for (const o of orders) {
    const key = o.day.slice(0, 7);
    const say = (month: 'short' | 'long') =>
      parseIsoDate(o.day).toLocaleDateString(lang, { month, year: month === 'long' ? 'numeric' : undefined });
    const m = months.get(key) ?? { key, label: say('short'), title: say('long'), paid: 0 };
    months.set(key, { ...m, paid: m.paid + o.paid });
  }
  return [...months.values()];
}

/** 1, 2, 5, 10, 20, 50…: the first one that is large enough. */
function niceStep(least: number): number {
  const power = 10 ** Math.floor(Math.log10(least || 1));
  return power * ([1, 2, 5].find((n) => n * power >= least) ?? 10);
}
