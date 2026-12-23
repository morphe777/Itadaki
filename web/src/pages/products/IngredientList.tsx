import { Link2, Sparkles } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Badge, EmptyState } from '@/components/ui/card';
import { Input, Select } from '@/components/ui/input';
import { SortableTable } from '@/components/ui/sortable-table';
import { useToast } from '@/components/ui/toast';
import { errorText, useLang, useT } from '@/i18n';
import type { IngredientLinks } from '@/lib/api';
import { IngredientDialog } from './IngredientDialog';
import { useStartRun } from './RunBar';
import { useIngredients, useProductRun, useProducts } from './shared';

const FILTERS = ['all', 'none', 'ai'] as const;

/** R-LINK-01: every ingredient of the recipes, with its product. The AI chooses for those that have none. */
export function IngredientList() {
  const t = useT();
  const lang = useLang();
  const toast = useToast();
  const list = useIngredients();
  const products = useProducts();
  const { running } = useProductRun();
  const start = useStartRun((e) => toast(errorText(lang, e), { tone: 'error' }));
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<(typeof FILTERS)[number]>('all');
  const [open, setOpen] = useState<IngredientLinks | null>(null);
  const usable = new Map(
    (products.data ?? []).filter((p) => p.status !== 'rejected').map((p) => [p.id, p] as const),
  );
  const first = (i: IngredientLinks) => i.products.find((p) => usable.has(p.id));
  const all = list.data ?? [];
  const none = all.filter((i) => !i.ignored && !first(i));
  const rows = all.filter(
    (i) =>
      i.name.toLowerCase().includes(q.trim().toLowerCase()) &&
      (filter === 'all' || (filter === 'none' ? none.includes(i) : first(i)?.chosen_by === 'ai')),
  );
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <Input
          type="search"
          className="min-w-48 flex-1"
          aria-label={t('prod.searchIngredient')}
          placeholder={t('prod.searchIngredient')}
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        <Select
          wrapperClassName="w-48"
          aria-label={t('prod.filter')}
          value={filter}
          onChange={(e) => setFilter(e.target.value as typeof filter)}
        >
          {FILTERS.map((f) => (
            <option key={f} value={f}>
              {t(`prod.links.${f}`)}
            </option>
          ))}
        </Select>
        <Button
          variant="primary"
          disabled={running || start.isPending || none.length === 0}
          onClick={() => start.mutate({ kind: 'link' })}
        >
          <Sparkles />
          {t('prod.aiChooses', { n: none.length })}
        </Button>
      </div>
      <SortableTable<IngredientLinks>
        rows={rows}
        rowKey={(i) => i.key}
        initialSort="name"
        onRowClick={(i) => setOpen(i)}
        empty={
          <EmptyState icon={<Link2 />}>
            {list.isPending ? t('common.loading') : t('prod.noIngredient')}
          </EmptyState>
        }
        columns={[
          {
            key: 'name',
            label: t('prod.ingredient'),
            value: (i) => i.name,
            className: 'w-1/3',
            render: (i) => (
              <button
                type="button"
                className="block max-w-full truncate text-left font-medium hover:text-primary"
                onClick={(e) => {
                  e.stopPropagation();
                  setOpen(i);
                }}
              >
                {i.name}
              </button>
            ),
          },
          {
            key: 'count',
            label: t('prod.used'),
            value: (i) => i.count,
            className: 'w-28 text-center tabular',
          },
          {
            key: 'product',
            label: t('prod.product'),
            value: (i) => usable.get(first(i)?.id ?? 0)?.name ?? null,
            render: (i) => {
              if (i.ignored) return <span className="text-xs text-subtle">{t('prod.neverBought')}</span>;
              const link = first(i);
              const p = link && usable.get(link.id);
              if (!p) return <span className="text-sm text-danger">{t('prod.toChoose')}</span>;
              const more = i.products.filter((x) => usable.has(x.id)).length - 1;
              return (
                <span className="flex min-w-0 items-center gap-2">
                  <span className="truncate">{[p.name, p.brand].filter(Boolean).join(' · ')}</span>
                  {more > 0 && <span className="shrink-0 text-xs text-muted">+{more}</span>}
                  {link.chosen_by === 'ai' && <Badge>{t('prod.byAi')}</Badge>}
                </span>
              );
            },
          },
        ]}
      />
      {open && <IngredientDialog name={open.name} itemKey={open.key} onClose={() => setOpen(null)} />}
    </div>
  );
}
