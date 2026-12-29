import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useSearch } from '@tanstack/react-router';
import { ListChecks, Plus, RefreshCw, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Badge, Card, EmptyState, GroupTitle } from '@/components/ui/card';
import { deleteAsk, regenerateAsk, useConfirm } from '@/components/ui/confirm';
import { PageTitle } from '@/components/ui/heading';
import { Checkbox, compactField, Input, Select } from '@/components/ui/input';
import { SortableTable } from '@/components/ui/sortable-table';
import { useToast } from '@/components/ui/toast';
import { Tip } from '@/components/ui/tooltip';
import { errorText, useLang, useT } from '@/i18n';
import {
  type AppConfig,
  api,
  type RestockProduct,
  type ShoppingItem,
  type ShoppingList,
  type Week,
} from '@/lib/api';
import { bullets, cn, formatQty, found } from '@/lib/utils';
import { IngredientDialog } from './products/IngredientDialog';
import { PickProduct } from './products/PickProduct';
import { Restock } from './products/Restock';
import {
  LINE_FILTERS,
  type LineFilter,
  LineProduct,
  LineStock,
  type PlanChoice,
  ShoppingPlan,
  shows,
} from './products/ShoppingPlan';
import { useSayHome } from './products/shared';
import { useWeek } from './Week';

export function ShoppingPage() {
  const t = useT();
  const lang = useLang();
  const toast = useToast();
  const confirm = useConfirm();
  const qc = useQueryClient();
  const onError = (e: Error) => toast(errorText(lang, e), { tone: 'error' });
  const search = useSearch({ strict: false }) as { start?: string };
  const current = useQuery({
    queryKey: ['current-week'],
    queryFn: () => api.get<{ start_date: string }>('/weeks/current'),
    enabled: !search.start,
  });
  const start = search.start ?? current.data?.start_date;
  const week = useWeek(start);
  const config = useQuery({ queryKey: ['config'], queryFn: () => api.get<AppConfig>('/config') });
  const wid = week.data?.id;
  const list = useQuery({
    queryKey: ['shopping', wid],
    queryFn: () => api.get<ShoppingList>(`/weeks/${wid}/shopping`),
    enabled: !!wid,
  });
  const setList = (l: ShoppingList) => qc.setQueryData(['shopping', wid], l);
  const generate = useMutation({
    mutationFn: (afresh: boolean) =>
      api.post<ShoppingList>(`/weeks/${wid}/shopping${afresh ? '?afresh=true' : ''}`),
    onSuccess: (l) => {
      setList(l);
      toast(t('shopping.generated', { count: l.items.length }));
    },
    onError,
  });
  const patch = useMutation({
    mutationFn: ({ id, data }: { id: number; data: Partial<ShoppingItem> }) =>
      api.patch<ShoppingList>(`/weeks/${wid}/shopping/items/${id}`, data),
    onSuccess: setList,
    onError,
  });
  const remove = useMutation({
    mutationFn: (id: number) => api.del<ShoppingList>(`/weeks/${wid}/shopping/items/${id}`),
    onSuccess: (l) => {
      setList(l);
      qc.invalidateQueries({ queryKey: ['week', start] }); // a habit is unticked
    },
    onError,
  });
  const answer = useMutation({
    mutationFn: ({ id, left }: { id: number; left: boolean }) =>
      api.put<ShoppingList>(`/weeks/${wid}/shopping/items/${id}/stock`, { left }),
    onSuccess: setList,
    onError,
  });
  const restock = useMutation({
    mutationFn: ({
      product,
      left,
    }: {
      product: Pick<RestockProduct, 'product_id' | 'name'>;
      left: boolean | null;
    }) => api.put<ShoppingList>(`/weeks/${wid}/shopping/restock/${product.product_id}`, { left }),
    onSuccess: (l, { product, left }) => {
      setList(l);
      if (left)
        toast(t('restock.hidden', { product: product.name }), {
          action: { label: t('common.undo'), run: () => restock.mutate({ product, left: null }) },
        });
    },
    onError,
  });
  const add = useMutation({
    mutationFn: (name: string) => api.post<ShoppingList>(`/weeks/${wid}/shopping/items`, { name }),
    onSuccess: setList,
    onError,
  });
  const checkHabits = useMutation({
    mutationFn: (checked: string[]) => api.patch<Week>(`/weeks/${wid}`, { checked_habits: checked }),
    // Ticked at once: a second box ticked meanwhile does not undo the first one.
    onMutate: (checked) => {
      qc.cancelQueries({ queryKey: ['week', start] }); // a reading on its way does not know of it
      qc.setQueryData<Week>(['week', start], (w) => w && { ...w, checked_habits: checked });
    },
    onSettled: () => {
      if (qc.isMutating({ mutationKey: ['habits', wid] }) > 1) return; // the last answer decides
      qc.invalidateQueries({ queryKey: ['week', start] });
      qc.invalidateQueries({ queryKey: ['shopping', wid] }); // on the list at once
    },
    mutationKey: ['habits', wid],
    scope: { id: `habits-${wid}` }, // one after the other
    onError,
  });
  const never = useSayHome(({ names, home }) => {
    if (home === 'never')
      toast(t('home.neverSaid', { name: names[0] }), {
        action: { label: t('common.undo'), run: () => never.mutate({ names, home: 'need' }) },
      });
  });
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<LineFilter>('all');
  const [picking, setPicking] = useState(false);
  const [notepad, setNotepad] = useState('');
  const [plan, setPlan] = useState<PlanChoice>('best');
  const [choosing, setChoosing] = useState<ShoppingItem | null>(null);

  if (!week.data || !list.data || !config.data) return <p className="text-muted">{t('common.loading')}</p>;
  const cfg = config.data;
  const checked = new Set(week.data.checked_habits);
  const toggle = (name: string, on: boolean) => {
    const next = new Set(checked);
    if (on) next.add(name);
    else next.delete(name);
    checkHabits.mutate([...next]);
  };
  // Those of Administration first, then those of the products; no aisle comes last.
  const categories = [
    ...new Set([...cfg.shopping_categories, ...list.data.items.map((i) => i.category).sort()]),
  ].filter(Boolean);
  const order = (c: string) => (c ? categories.indexOf(c) : null);
  const { items, products } = list.data;
  const rows = items.filter(
    (i) =>
      shows(products, i.id, filter) &&
      found(
        q,
        [i.name, i.category, ...(products.lines[i.id]?.choices ?? []).flatMap((c) => [c.name, c.brand])].join(
          ' ',
        ),
      ),
  );
  const startOver = async () => {
    if (await confirm(regenerateAsk(t))) generate.mutate(true);
  };

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center gap-3">
        <PageTitle>{t('shopping.title')}</PageTitle>
        {list.data.items.length > 0 && <Badge>{list.data.items.length}</Badge>}
        <div className="ml-auto flex flex-wrap gap-2">
          {list.data.generated_at && (
            <Button variant="ghost" disabled={generate.isPending} onClick={startOver}>
              {t('shopping.startOver')}
            </Button>
          )}
          <Tip title={t('shopping.updateHint')}>
            <Button
              variant="primary"
              disabled={generate.isPending}
              onClick={() => generate.mutate(false)}
              data-testid="generate-list"
            >
              <RefreshCw />
              {list.data.generated_at ? t('shopping.update') : t('shopping.generate')}
            </Button>
          </Tip>
        </div>
      </div>
      <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_320px]">
        <div className="min-w-0">
          <ShoppingPlan
            view={list.data.products}
            weekId={list.data.week_id}
            plan={plan}
            onPlan={setPlan}
            onShow={(f) => {
              setFilter(f);
              setQ('');
            }}
          />
          <div className="mb-3 flex flex-wrap items-center gap-2">
            {items.length > 0 && (
              <>
                <Input
                  type="search"
                  className="min-w-48 flex-1"
                  aria-label={t('shopping.search')}
                  placeholder={t('shopping.search')}
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                />
                <Select
                  wrapperClassName="w-52"
                  aria-label={t('prod.filter')}
                  value={filter}
                  onChange={(e) => setFilter(e.target.value as LineFilter)}
                >
                  {LINE_FILTERS.map((f) => (
                    <option key={f} value={f}>
                      {t(`shopping.filter.${f}`)}
                    </option>
                  ))}
                </Select>
                <span className="text-sm text-muted tabular" data-testid="line-count">
                  {t('shopping.count', { n: rows.length })}
                </span>
              </>
            )}
            <Button className={cn(items.length === 0 && 'ml-auto')} onClick={() => setPicking(true)}>
              <Plus />
              {t('pick.title')}
            </Button>
          </div>
          <SortableTable<ShoppingItem>
            empty={
              <EmptyState
                icon={<ListChecks />}
                action={
                  items.length > 0 ? (
                    <Button
                      size="sm"
                      onClick={() => {
                        setFilter('all');
                        setQ('');
                      }}
                    >
                      {t('shopping.showAll')}
                    </Button>
                  ) : (
                    !list.data.generated_at && (
                      <Button variant="primary" size="sm" onClick={() => generate.mutate(false)}>
                        {t('shopping.generate')}
                      </Button>
                    )
                  )
                }
              >
                {t(
                  items.length > 0
                    ? 'shopping.noMatch'
                    : list.data.generated_at
                      ? 'shopping.empty'
                      : 'shopping.notGenerated',
                )}
              </EmptyState>
            }
            rows={rows}
            rowKey={(r) => r.id}
            initialSort="category"
            columns={[
              {
                key: 'category',
                label: t('shopping.category'),
                value: (r) => order(r.category),
                className: 'w-44',
                render: (r) => (
                  <Select
                    className={cn(
                      compactField,
                      'border-transparent bg-transparent px-2 shadow-none hover:border-border-strong',
                    )}
                    value={r.category}
                    aria-label={t('shopping.category')}
                    onChange={(e) => patch.mutate({ id: r.id, data: { category: e.target.value } })}
                  >
                    <option value="">—</option>
                    {categories.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </Select>
                ),
              },
              {
                key: 'name',
                label: t('shopping.item'),
                value: (r) => r.name,
                className: 'max-md:w-60', // the table scrolls on a phone, rather than crushing the names
                render: (r) => (
                  <div className="min-w-0">
                    <div className="flex min-w-0 items-center gap-2">
                      <EditText
                        label={t('shopping.item')}
                        value={r.name}
                        onSave={(name) => patch.mutate({ id: r.id, data: { name } })}
                      />
                      {r.detail && (
                        <Tip
                          title={r.name}
                          label={bullets(r.detail.split(/, (?=\p{Lu})/u), (n) => t('tip.more', { n }))}
                        >
                          <span className="max-w-[45%] shrink-0 truncate text-xs text-muted">{r.detail}</span>
                        </Tip>
                      )}
                    </div>
                    <LineProduct
                      view={list.data.products}
                      itemId={r.id}
                      plan={plan}
                      onOpen={() => setChoosing(r)}
                    />
                    <LineStock
                      view={list.data.products}
                      itemId={r.id}
                      onAnswer={(left) => answer.mutate({ id: r.id, left })}
                      onNever={() => never.mutate({ names: [r.name], home: 'never' })}
                    />
                  </div>
                ),
              },
              {
                key: 'quantity',
                label: t('shopping.quantity'),
                value: (r) => r.quantity,
                className: 'w-28',
                render: (r) => (
                  <EditText
                    label={t('shopping.quantity')}
                    className="tabular"
                    value={formatQty(r.quantity)}
                    inputMode="decimal"
                    onSave={(v) =>
                      patch.mutate({
                        id: r.id,
                        data: { quantity: v.trim() === '' ? null : Number(v.replace(',', '.')) },
                      })
                    }
                  />
                ),
              },
              {
                key: 'unit',
                label: t('shopping.unit'),
                value: (r) => r.unit,
                className: 'w-24',
                render: (r) => (
                  <EditText
                    label={t('shopping.unit')}
                    value={r.unit}
                    onSave={(unit) => patch.mutate({ id: r.id, data: { unit } })}
                  />
                ),
              },
              {
                key: 'origin',
                label: t('shopping.origin'),
                value: (r) => r.origin,
                className: 'w-28',
                // The menu is the usual origin: only the others are marked.
                render: (r) =>
                  r.origin === 'menu' ? (
                    <span className="text-xs text-subtle">{t(`origin.${r.origin}`)}</span>
                  ) : (
                    <Badge tone="primary">{t(`origin.${r.origin}`)}</Badge>
                  ),
              },
              {
                key: 'actions',
                label: '',
                value: () => null,
                className: 'w-12 text-right',
                render: (r) => (
                  <Button
                    size="icon-sm"
                    variant="danger-ghost"
                    className="opacity-60 group-hover/row:opacity-100 pointer-coarse:opacity-100"
                    aria-label={t('common.delete')}
                    onClick={async () => {
                      if (await confirm(deleteAsk(t, t('shopping.confirmDelete', { item: r.name }))))
                        remove.mutate(r.id);
                    }}
                  >
                    <Trash2 />
                  </Button>
                ),
              },
            ]}
          />
        </div>
        <aside className="flex flex-col gap-4 xl:sticky xl:top-20">
          <Card className="flex flex-col gap-2 p-4">
            <GroupTitle>{t('shopping.notepad')}</GroupTitle>
            <form
              className="flex gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                if (notepad.trim()) add.mutate(notepad.trim());
                setNotepad('');
              }}
            >
              <Input
                aria-label={t('shopping.notepad')}
                placeholder={t('shopping.notepadPlaceholder')}
                value={notepad}
                onChange={(e) => setNotepad(e.target.value)}
                data-testid="notepad"
              />
              <Button type="submit" disabled={!notepad.trim()}>
                {t('common.add')}
              </Button>
            </form>
          </Card>
          <Restock
            products={list.data.products.restock}
            busy={restock.isPending}
            onAnswer={(product, left) => restock.mutate({ product, left })}
          />
          {[
            { key: 'shopping.habits', items: cfg.habits },
            { key: 'shopping.consumables', items: cfg.consumables },
          ].map((g) => (
            <Card key={g.key} className="flex flex-col gap-1 p-4">
              <GroupTitle className="mb-1" count={g.items.length}>
                {t(g.key)}
              </GroupTitle>
              {g.items.length === 0 && <p className="text-xs text-subtle">{t('shopping.noneConfigured')}</p>}
              {g.items.map((h) => (
                <label
                  key={h.name}
                  className={cn(
                    '-mx-2 flex h-8 cursor-pointer items-center gap-2.5 rounded-md px-2 text-sm hover:bg-primary-softer pointer-coarse:h-11',
                    checked.has(h.name) && 'text-subtle line-through decoration-subtle/60',
                  )}
                >
                  <Checkbox
                    className="accent-success"
                    checked={checked.has(h.name)}
                    onChange={(e) => toggle(h.name, e.target.checked)}
                  />
                  {h.name}
                </label>
              ))}
            </Card>
          ))}
          <p className="px-1 text-xs text-muted">{t('shopping.habitsHelp')}</p>
        </aside>
      </div>
      {picking && (
        <PickProduct
          listed={
            new Set(
              items.flatMap((i) => products.lines[i.id]?.choices.slice(0, 1) ?? []).map((c) => c.product_id),
            )
          }
          busy={restock.isPending}
          onPick={(p) => restock.mutate({ product: { product_id: p.id, name: p.name }, left: false })}
          onClose={() => setPicking(false)}
        />
      )}
      {choosing && (
        <IngredientDialog
          name={choosing.name}
          itemKey={list.data.products.lines[choosing.id].key}
          onClose={() => setChoosing(null)}
        />
      )}
    </div>
  );
}

/** Looks like text; the border shows on hover or focus. Saved when leaving the field, Escape cancels. */
function EditText({
  label,
  value,
  onSave,
  inputMode,
  className,
}: {
  label: string;
  value: string;
  onSave: (v: string) => void;
  inputMode?: 'decimal' | 'text';
  className?: string;
}) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  return (
    <Input
      aria-label={label}
      className={cn(
        compactField,
        'border-transparent bg-transparent px-2 shadow-none hover:border-border-strong focus:bg-surface',
        className,
      )}
      value={text}
      inputMode={inputMode}
      onChange={(e) => setText(e.target.value)}
      onBlur={() => text !== value && onSave(text)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
        if (e.key === 'Escape') setText(value);
      }}
    />
  );
}
