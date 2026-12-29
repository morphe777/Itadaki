import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Check, FileUp, Loader2, Package, Plus, X } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Badge, EmptyState } from '@/components/ui/card';
import { Input, Select } from '@/components/ui/input';
import { SortableTable } from '@/components/ui/sortable-table';
import { useToast } from '@/components/ui/toast';
import { errorText, useLang, useT } from '@/i18n';
import { api, type Offer, type Product } from '@/lib/api';
import { found } from '@/lib/utils';
import { FindProduct } from './FindProduct';
import { ProductEditor } from './ProductEditor';
import { GradeMark, PRODUCTS, pack, useMoney, useProductRun, useProducts, useStores } from './shared';

const FILTERS = ['used', 'todo', 'approved', 'rejected'] as const;

export const cheapest = (p: Product): Offer | undefined =>
  p.offers.filter((o) => o.price !== null).sort((a, b) => (a.price ?? 0) - (b.price ?? 0))[0];

export function StatusBadge({ status }: { status: Product['status'] }) {
  const t = useT();
  if (!status) return null;
  return <Badge tone={status === 'approved' ? 'success' : 'danger'}>{t(`prod.status.${status}`)}</Badge>;
}

/** R-PROD-01: the products, their scores and their last price; invoices are dropped here. */
export function ProductList() {
  const t = useT();
  const lang = useLang();
  const money = useMoney();
  const toast = useToast();
  const qc = useQueryClient();
  const stores = useStores();
  const products = useProducts();
  const { to_read = 0 } = useProductRun();
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<(typeof FILTERS)[number]>('used');
  const [open, setOpen] = useState<number | null>(null);
  const [adding, setAdding] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const read = useMutation({
    mutationFn: async (files: File[]) => {
      const out = { added: 0, known: 0, created: 0, failed: [] as string[] };
      for (const f of files) {
        try {
          const pdf = new Blob([f], { type: 'application/pdf' });
          const r = await api.post<{ known: boolean; created: number }>('/invoices?store=carrefour', pdf);
          if (r.known) out.known += 1;
          else out.added += 1;
          out.created += r.created;
        } catch (e) {
          out.failed.push(`${f.name} : ${errorText(lang, e as Error)}`);
        }
      }
      return out;
    },
    onSuccess: async (r) => {
      // A first list still on its way was read before the import: given up, or it would be kept.
      await qc.cancelQueries({ queryKey: PRODUCTS });
      qc.invalidateQueries({ queryKey: PRODUCTS });
      qc.invalidateQueries({ queryKey: ['product-run'] });
      if (r.added + r.known > 0) toast(t('prod.invoicesRead', { ...r, failed: r.failed.length }));
      for (const text of r.failed) toast(text, { tone: 'error' });
    },
  });
  const all = products.data ?? [];
  const rows = useMemo(
    () =>
      all.filter(
        (p) =>
          (filter === 'used'
            ? p.status !== 'rejected'
            : filter === 'todo'
              ? !p.status
              : p.status === filter) &&
          found(q, `${p.name} ${p.brand} ${p.section || t('prod.toClassify')} ${p.group} ${p.ean ?? ''}`),
      ),
    [all, q, filter, t],
  );
  // R-PROD-04: the same judgement on every ticked product. Only what is seen is ticked.
  const [ticked, setTicked] = useState<ReadonlySet<string | number>>(new Set());
  const judge = useMutation({
    mutationFn: (status: Product['status']) =>
      api.put<{ changed: number }>('/products/status', { ids: [...ticked], status }),
    onSuccess: ({ changed }, status) => {
      toast(t(`prod.bulk.${status || 'none'}`, { n: changed }));
      setTicked(new Set());
      qc.invalidateQueries({ queryKey: PRODUCTS });
      qc.invalidateQueries({ queryKey: ['shopping'] });
    },
    onError: (e: Error) => toast(errorText(lang, e), { tone: 'error' }),
  });
  const storeName = (id?: string) => stores.find((s) => s.id === id)?.name ?? id ?? '';
  const current = all.find((p) => p.id === open);
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <Input
          type="search"
          className="min-w-48 flex-1"
          aria-label={t('prod.search')}
          placeholder={t('prod.search')}
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setTicked(new Set());
          }}
        />
        <Select
          wrapperClassName="w-40"
          aria-label={t('prod.filter')}
          value={filter}
          onChange={(e) => {
            setFilter(e.target.value as typeof filter);
            setTicked(new Set());
          }}
        >
          {FILTERS.map((f) => (
            <option key={f} value={f}>
              {t(`prod.filter.${f}`)}
            </option>
          ))}
        </Select>
        <span className="text-sm text-muted tabular">{t('prod.count', { n: rows.length })}</span>
        <input
          ref={file}
          type="file"
          accept="application/pdf,.pdf"
          multiple
          hidden
          data-testid="invoice-file"
          onChange={(e) => {
            const files = [...(e.target.files ?? [])];
            e.target.value = '';
            if (files.length) read.mutate(files);
          }}
        />
        <Button disabled={read.isPending} onClick={() => file.current?.click()}>
          {read.isPending ? <Loader2 className="motion-safe:animate-spin" /> : <FileUp />}
          {t('prod.importInvoices')}
        </Button>
        <Button variant="primary" onClick={() => setAdding(true)}>
          <Plus />
          {t('prod.add')}
        </Button>
      </div>
      {to_read > 0 && <p className="text-xs text-muted">{t('prod.toRead', { n: to_read })}</p>}
      {ticked.size > 0 && (
        <fieldset className="flex flex-wrap items-center gap-2" aria-label={t('components.bulk')}>
          <span className="text-sm font-medium tabular">{t('components.selected', { n: ticked.size })}</span>
          <Button variant="primary" disabled={judge.isPending} onClick={() => judge.mutate('approved')}>
            <Check />
            {t('prod.bulkApprove')}
          </Button>
          <Button variant="danger" disabled={judge.isPending} onClick={() => judge.mutate('rejected')}>
            <X />
            {t('prod.bulkReject')}
          </Button>
          <Button disabled={judge.isPending} onClick={() => judge.mutate('')}>
            {t('prod.bulkNone')}
          </Button>
          <Button variant="ghost" onClick={() => setTicked(new Set())}>
            {t('components.unselect')}
          </Button>
        </fieldset>
      )}
      <SortableTable<Product>
        rows={rows}
        selection={{ ticked, onChange: setTicked, label: (p) => p.name }}
        rowKey={(p) => p.id}
        initialSort="name"
        onRowClick={(p) => setOpen(p.id)}
        empty={
          <EmptyState
            icon={<Package />}
            action={
              all.length === 0 && (
                <Button variant="primary" size="sm" onClick={() => file.current?.click()}>
                  {t('prod.importInvoices')}
                </Button>
              )
            }
          >
            {products.isPending ? t('common.loading') : all.length ? t('prod.noMatch') : t('prod.empty')}
          </EmptyState>
        }
        columns={[
          {
            key: 'name',
            label: t('prod.product'),
            value: (p) => p.name,
            render: (p) => (
              <div className="flex min-w-0 items-center gap-2.5 py-1">
                {p.photo_url || p.image ? (
                  <img
                    src={p.photo_url || p.image}
                    alt=""
                    loading="lazy"
                    className="size-9 shrink-0 rounded-md bg-white object-contain"
                  />
                ) : (
                  <span className="size-9 shrink-0 rounded-md bg-surface-sunken" />
                )}
                <div className="min-w-0">
                  <button
                    type="button"
                    className="block max-w-full truncate text-left font-medium hover:text-primary"
                    title={p.name}
                    onClick={(e) => {
                      e.stopPropagation();
                      setOpen(p.id);
                    }}
                  >
                    {p.name}
                  </button>
                  <span className="block truncate text-xs text-muted">
                    {[p.brand, pack(p)].filter(Boolean).join(' · ')}
                  </span>
                </div>
              </div>
            ),
          },
          {
            key: 'section',
            label: t('prod.section'),
            value: (p) => p.section || null,
            className: 'w-36 max-lg:hidden',
            render: (p) => p.section || <span className="text-subtle">{t('prod.toClassify')}</span>,
          },
          {
            key: 'health',
            label: t('prod.health'),
            value: (p) => p.health || null,
            className: 'w-24 text-center',
            render: (p) => <GradeMark grade={p.health} label={t('prod.health')} />,
          },
          {
            key: 'green',
            label: t('prod.greenShort'),
            value: (p) => p.green || null,
            className: 'w-24 text-center',
            render: (p) => <GradeMark grade={p.green} label={t('prod.green')} />,
          },
          {
            key: 'price',
            label: t('prod.price'),
            value: (p) => cheapest(p)?.price ?? null,
            className: 'w-32',
            render: (p) => {
              const o = cheapest(p);
              return (
                o && (
                  <span className="block tabular">
                    {money(o.price ?? 0)}
                    <span className="block truncate text-xs text-muted">{storeName(o.store_id)}</span>
                  </span>
                )
              );
            },
          },
          {
            key: 'bought',
            label: t('prod.bought'),
            value: (p) => p.bought,
            className: 'w-24 text-center tabular max-md:hidden',
            render: (p) => p.bought || '',
          },
          {
            key: 'status',
            label: t('prod.status'),
            value: (p) => p.status,
            className: 'w-28',
            render: (p) => <StatusBadge status={p.status} />,
          },
        ]}
      />
      {current && <ProductEditor key={current.id} product={current} onClose={() => setOpen(null)} />}
      {adding && (
        <FindProduct
          onClose={() => setAdding(false)}
          onPick={(p) => {
            setAdding(false);
            setOpen(p.id);
          }}
        />
      )}
    </div>
  );
}
