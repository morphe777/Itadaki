import { useMutation, useQueryClient } from '@tanstack/react-query';
import { PiggyBank, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Choices } from '@/components/PageHeader';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { SortableTable } from '@/components/ui/sortable-table';
import { useToast } from '@/components/ui/toast';
import { errorText, useLang, useT } from '@/i18n';
import { type Analysis, type AnalysisProduct, api, type Cheaper, type CheaperSide } from '@/lib/api';
import { found } from '@/lib/utils';
import { ProductEditor } from '../products/ProductEditor';
import { PRODUCTS, useMoney, useProducts } from '../products/shared';
import { Change, usePercent } from './shared';

const FILTERS = ['all', 'up', 'down', 'cheaper'] as const;
export type Filter = (typeof FILTERS)[number];
/** What the tab is opened on. only: a week or a month, with what was bought then. */
export interface Shown {
  filter?: Filter;
  aisle?: string;
  only?: { title: string; bought: { id: number; bought: number; spent: number }[] };
}

export function AnalysisProducts({
  data: a,
  shown,
  onShown,
}: {
  data: Analysis;
  shown: Shown;
  onShown: (shown: Shown) => void;
}) {
  const t = useT();
  const money = useMoney();
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<number | null>(null);
  const product = useProducts().data?.find((p) => p.id === open);
  const { filter = 'all', aisle, only } = shown;
  const rows = useMemo(() => {
    const then = only && new Map(only.bought.map((x) => [x.id, x]));
    return a.products
      .flatMap((p) => (then ? (then.has(p.id) ? { ...p, ...then.get(p.id) } : []) : p))
      .filter((p) => {
        const percent = p.price?.percent ?? 0;
        return (
          (aisle === undefined || p.section === aisle) &&
          (filter === 'up' ? percent > 0 : filter === 'down' ? percent < 0 : true) &&
          found(q, `${p.name} ${p.brand}`)
        );
      });
  }, [a, q, filter, aisle, only]);
  const cheap = a.cheaper.filter((x) =>
    found(q, [...x.needs.map((n) => n.name), x.now.name, x.now.brand, x.best.name, x.best.brand].join(' ')),
  );
  const most = Math.max(...rows.map((p) => p.spent), 0.01);
  const total = rows.reduce((sum, p) => sum + p.spent, 0);
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2.5">
        <Input
          type="search"
          className="w-72 max-sm:w-full"
          aria-label={t('spend.search')}
          placeholder={t('spend.search')}
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        <Choices
          label={t('spend.filter')}
          options={FILTERS.map((key) => ({ key, label: t(`spend.filter.${key}`) }))}
          value={filter}
          onChange={(f) => onShown({ ...shown, filter: f })}
        />
        {filter !== 'cheaper' && aisle !== undefined && (
          <Tag
            label={aisle || t('prod.toClassify')}
            onRemove={() => onShown({ ...shown, aisle: undefined })}
          />
        )}
        {filter !== 'cheaper' && only && (
          <Tag label={only.title} onRemove={() => onShown({ ...shown, only: undefined })} />
        )}
        <span className="ml-auto text-sm text-muted tabular" data-testid="spend-count">
          {filter === 'cheaper'
            ? t('spend.needs', { n: cheap.length })
            : t('spend.count', { n: rows.length, amount: money(total) })}
        </span>
      </div>
      {filter === 'cheaper' ? (
        <CheaperTable rows={cheap} none={a.cheaper.length === 0} />
      ) : (
        <SortableTable<AnalysisProduct>
          rows={rows}
          rowKey={(p) => p.id}
          initialSort="spent"
          initialDir={-1}
          onRowClick={(p) => setOpen(p.id)}
          empty={<EmptyState>{t('prod.noMatch')}</EmptyState>}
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
                    {[p.brand, p.section || t('prod.toClassify')].filter(Boolean).join(' · ')}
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
              className: 'w-24 text-right md:w-72 md:text-left',
              render: (p) => (
                <span className="flex items-center gap-3">
                  <span className="w-17 text-right font-semibold tabular">{money(p.spent)}</span>
                  <span aria-hidden="true" className="flex-1 max-md:hidden">
                    <span
                      className="block h-2 rounded-r-sm bg-(--color-primary)"
                      style={{ width: `${Math.max(1, (p.spent / most) * 100)}%` }}
                    />
                  </span>
                </span>
              ),
            },
            {
              key: 'last',
              label: t('spend.last'),
              value: (p) => p.last.price,
              className: 'w-36 text-right tabular max-md:hidden',
              render: (p) => `${money(p.last.price)}${p.last.unit && `/${p.last.unit}`}`,
            },
            {
              key: 'change',
              label: t('spend.change'),
              value: (p) => p.price?.percent ?? null,
              className: 'w-28 text-right tabular',
              render: (p) =>
                p.price && (
                  <Change
                    percent={p.price.percent}
                    from={t('spend.first', {
                      price: `${money(p.price.first)}${p.price.unit && `/${p.price.unit}`}`,
                    })}
                  />
                ),
            },
          ]}
        />
      )}
      {filter !== 'cheaper' && <p className="text-xs text-muted">{t('spend.help')}</p>}
      {product && <ProductEditor key={product.id} product={product} onClose={() => setOpen(null)} />}
    </div>
  );
}

function Tag({ label, onRemove }: { label: string; onRemove: () => void }) {
  const t = useT();
  return (
    <span className="inline-flex h-9 items-center gap-1 rounded-lg border border-primary-border bg-primary-soft pl-3 text-sm font-medium text-primary pointer-coarse:h-12">
      {label}
      <button
        type="button"
        aria-label={t('spend.untag', { label })}
        className="flex h-full items-center rounded-r-lg px-2 hover:bg-primary-softer pointer-coarse:px-3.5"
        onClick={onRemove}
      >
        <X className="size-3.5" aria-hidden="true" />
      </button>
    </span>
  );
}

/** R-SPEND-08: « Prefer » puts the product first for the ingredient, as R-CART-06 does. */
function CheaperTable({ rows, none }: { rows: Cheaper[]; none: boolean }) {
  const t = useT();
  const lang = useLang();
  const percent = usePercent();
  const toast = useToast();
  const qc = useQueryClient();
  const prefer = useMutation({
    mutationFn: async ({ of, undo }: { of: Cheaper; undo?: boolean }) => {
      for (const n of of.needs) {
        const ids = undo ? n.product_ids : [of.best.id, ...n.product_ids.filter((id) => id !== of.best.id)];
        await api.put('/ingredients', { name: n.name, product_ids: ids });
      }
    },
    onSuccess: (_, { of, undo }) => {
      qc.invalidateQueries({ queryKey: PRODUCTS });
      qc.invalidateQueries({ queryKey: ['shopping'] });
      if (undo) toast(t('common.undone'));
      else
        toast(t('spend.preferred', { name: of.best.name, need: needsOf(of) }), {
          action: { label: t('common.undo'), run: () => prefer.mutate({ of, undo: true }) },
        });
    },
    onError: (e: Error) => toast(errorText(lang, e), { tone: 'error' }),
  });
  if (!rows.length)
    return <EmptyState icon={<PiggyBank />}>{t(none ? 'spend.noCheaper' : 'prod.noMatch')}</EmptyState>;
  return (
    <SortableTable<Cheaper>
      rows={rows}
      rowKey={(x) => `${x.now.id}-${x.best.id}`}
      initialSort="percent"
      columns={[
        {
          key: 'need',
          label: t('spend.need'),
          value: needsOf,
          className: 'w-1/6 font-medium max-md:hidden',
          render: (x) => <span className="inline-block first-letter:uppercase">{needsOf(x)}</span>,
        },
        { key: 'now', label: t('spend.now'), value: (x) => x.now.name, render: (x) => <Side of={x.now} /> },
        {
          key: 'best',
          label: t('spend.best'),
          value: (x) => x.best.name,
          render: (x) => <Side of={x.best} strong />,
        },
        {
          key: 'percent',
          label: t('spend.gap'),
          value: (x) => x.percent,
          className: 'w-20 text-right font-semibold text-success tabular max-sm:hidden',
          render: (x) => percent(x.percent, 0),
        },
        {
          key: 'prefer',
          label: '',
          value: () => null,
          className: 'w-32 text-right',
          render: (x) => (
            <Button
              disabled={prefer.isPending}
              aria-label={t('spend.preferName', { name: x.best.name })}
              onClick={() => prefer.mutate({ of: x })}
            >
              {t('spend.prefer')}
            </Button>
          ),
        },
      ]}
    />
  );
}

const needsOf = (x: Cheaper) => x.needs.map((n) => n.name).join(', ');

function Side({ of, strong }: { of: CheaperSide; strong?: boolean }) {
  const t = useT();
  const money = useMoney();
  return (
    <div className="min-w-0 py-1.5">
      <span className={strong ? 'block truncate font-semibold' : 'block truncate'}>
        {[of.name, of.brand].filter(Boolean).join(', ')}
      </span>
      <span className="block truncate text-xs text-muted">
        {money(of.price)}/{of.unit},{' '}
        {of.nutriscore ? `Nutri-Score ${of.nutriscore.toUpperCase()}` : t('spend.noScore')}
      </span>
    </div>
  );
}
