import { useMutation } from '@tanstack/react-query';
import { Check, Minus, Plus } from 'lucide-react';
import { useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card, GroupTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Popover, PopoverAnchor, PopoverContent } from '@/components/ui/popover';
import { useToast } from '@/components/ui/toast';
import { errorText, useLang, useT } from '@/i18n';
import { api, type Product, type ShoppingList } from '@/lib/api';
import { cn, found } from '@/lib/utils';
import { cheapest } from './ProductList';
import { pack, useMoney, useProducts } from './shared';

const SHOWN = 30;
/** Every button of a block, large enough for a finger. */
export const LARGE =
  '[&_input]:h-[48px] [&_button]:min-h-[48px] [&_button]:min-w-[48px] [&_button]:text-[16px]';

/** R-SHOP-07: one field to add anything: one of my products, by packs, or the text as it is typed. */
export function AddProduct({
  list,
  onList,
  large = false,
}: {
  list: ShoppingList;
  onList: (l: ShoppingList) => void;
  /** In the kitchen, under a finger. */
  large?: boolean;
}) {
  const t = useT();
  const lang = useLang();
  const toast = useToast();
  const money = useMoney();
  const products = useProducts();
  const input = useRef<HTMLInputElement>(null);
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState(-1);
  // What was just asked, shown before the server answers: « + » is tapped several times in a row.
  const [asked, setAsked] = useState<Record<number, number>>({});
  const onError = (e: Error) => toast(errorText(lang, e), { tone: 'error' });
  const url = `/weeks/${list.week_id}/shopping`;
  const text = useMutation({
    mutationFn: (name: string) => api.post<ShoppingList>(`${url}/items`, { name }),
    onSuccess: (l, name) => {
      onList(l);
      toast(t('add.done', { name }));
    },
    onError,
  });
  const packs = useMutation({
    mutationFn: ({ id, n }: { id: number; n: number }) =>
      api.put<ShoppingList>(`${url}/products/${id}`, { packs: n }),
    scope: { id: `packs-${list.week_id}` }, // one after the other
    onMutate: ({ id, n }) => setAsked((a) => ({ ...a, [id]: n })),
    onSuccess: onList,
    onError,
    onSettled: (_, __, { id, n }) =>
      setAsked((a) => {
        if (a[id] !== n) return a; // tapped again meanwhile
        const { [id]: _done, ...rest } = a;
        return rest;
      }),
  });
  const byHand = new Map<number, number>();
  const menu = new Set<number>();
  for (const i of list.items) {
    const first = list.products.lines[i.id]?.choices[0]?.product_id;
    if (first === undefined) continue;
    if (i.origin === 'menu') menu.add(first);
    else byHand.set(first, i.quantity && !i.unit ? i.quantity : 1);
  }
  const typed = q.trim();
  const rows = typed
    ? (products.data ?? [])
        .filter(
          (p) =>
            p.status !== 'rejected' &&
            found(typed, `${p.name} ${p.brand} ${p.section} ${p.group} ${p.ean ?? ''}`),
        )
        // The most bought first: they are the likely ones.
        .sort((a, b) => b.bought - a.bought || a.name.localeCompare(b.name))
    : [];
  const shown = rows.slice(0, SHOWN);
  const active = open ? Math.min(at, shown.length - 1) : -1;
  const count = (p: Product) => asked[p.id] ?? byHand.get(p.id) ?? 0;
  const set = (p: Product, n: number) => packs.mutate({ id: p.id, n: Math.min(99, Math.max(0, n)) });
  const addText = () => {
    if (!typed) return;
    text.mutate(typed);
    setQ('');
    setOpen(false);
    setAt(-1);
  };
  return (
    <Card className={cn('flex flex-col gap-2 p-4 max-xl:order-first', large && LARGE)}>
      <GroupTitle hint={t('add.hint')}>{t('pick.title')}</GroupTitle>
      <Popover open={open && typed !== ''} onOpenChange={setOpen}>
        <PopoverAnchor asChild>
          <form
            className="flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              const p = shown[active];
              if (!p) addText();
              else if (!menu.has(p.id)) set(p, count(p) + 1);
            }}
          >
            <Input
              ref={input}
              role="combobox"
              autoComplete="off"
              aria-expanded={open && typed !== ''}
              aria-controls="add-product"
              aria-activedescendant={active >= 0 ? `add-product-${shown[active].id}` : undefined}
              aria-label={t('pick.title')}
              placeholder={t('add.placeholder')}
              value={q}
              maxLength={160}
              onChange={(e) => {
                setQ(e.target.value);
                setOpen(true);
                setAt(-1);
              }}
              onFocus={() => setOpen(true)}
              onKeyDown={(e) => {
                if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                  e.preventDefault();
                  setOpen(true);
                  setAt(Math.max(-1, Math.min(shown.length - 1, active + (e.key === 'ArrowDown' ? 1 : -1))));
                }
              }}
              data-testid="add-product"
            />
            <Button type="submit" disabled={!typed}>
              {t('common.add')}
            </Button>
          </form>
        </PopoverAnchor>
        <PopoverContent
          id="add-product"
          align="end"
          collisionPadding={8}
          className={cn(
            'flex max-h-[min(60vh,var(--radix-popover-content-available-height))] w-[min(26rem,calc(100vw-16px))] flex-col overflow-hidden p-0',
            large && LARGE,
          )}
          onOpenAutoFocus={(e) => e.preventDefault()} // one goes on typing
          onCloseAutoFocus={(e) => e.preventDefault()}
          onInteractOutside={(e) => {
            if (e.target instanceof Node && input.current?.form?.contains(e.target)) e.preventDefault();
          }}
        >
          <ul className="flex flex-col divide-y divide-border overflow-y-auto px-3" data-testid="pick-list">
            {shown.map((p, n) => (
              <li
                key={p.id}
                id={`add-product-${p.id}`}
                ref={(el) => {
                  if (n === active) el?.scrollIntoView({ block: 'nearest' });
                }}
                className={cn('-mx-3 flex items-center gap-3 px-3 py-2', n === active && 'bg-primary-soft')}
              >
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
                <div className="min-w-0 flex-1">
                  <p className="line-clamp-2 text-sm font-medium">{p.name}</p>
                  <p className="truncate text-xs text-muted">
                    {[p.brand, pack(p), cheapest(p) && money(cheapest(p)?.price ?? 0)]
                      .filter(Boolean)
                      .join(' · ')}
                  </p>
                </div>
                {menu.has(p.id) ? (
                  <span className="inline-flex shrink-0 items-center gap-1 text-xs text-success">
                    <Check className="size-4" />
                    {t('pick.listed')}
                  </span>
                ) : count(p) > 0 ? (
                  <Stepper name={p.name} value={count(p)} onChange={(v) => set(p, v)} />
                ) : (
                  <Button
                    size="sm"
                    aria-label={t('restock.add', { product: p.name })}
                    onClick={() => set(p, 1)}
                  >
                    <Plus />
                    {t('common.add')}
                  </Button>
                )}
              </li>
            ))}
          </ul>
          {rows.length > SHOWN && (
            <p className="border-t border-border px-3 py-1.5 text-xs text-muted">
              {t('pick.more', { n: rows.length - SHOWN })}
            </p>
          )}
          <button
            type="button"
            className="flex min-h-11 shrink-0 items-center gap-2 border-t border-border px-3 py-2 text-left text-sm hover:bg-primary-softer"
            onClick={addText}
          >
            <Plus className="size-4 shrink-0 text-primary" />
            <span className="min-w-0 break-words">{t('add.text', { text: typed })}</span>
          </button>
        </PopoverContent>
      </Popover>
    </Card>
  );
}

/** − n +: how many packs; under one, the line leaves the list. */
function Stepper({ name, value, onChange }: { name: string; value: number; onChange: (n: number) => void }) {
  const t = useT();
  return (
    <span className="inline-flex shrink-0 items-center gap-1">
      <Button size="icon-sm" aria-label={t('add.less', { name })} onClick={() => onChange(value - 1)}>
        <Minus />
      </Button>
      <span className="w-7 text-center text-sm font-semibold tabular" data-testid="packs">
        {value}
      </span>
      <Button size="icon-sm" aria-label={t('add.more', { name })} onClick={() => onChange(value + 1)}>
        <Plus />
      </Button>
    </span>
  );
}
