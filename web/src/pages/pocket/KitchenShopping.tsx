import { useNavigate, useSearch } from '@tanstack/react-router';
import { Check, Home, ListChecks, RefreshCw, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Segments } from '@/components/Segments';
import { Button } from '@/components/ui/button';
import { Card, EmptyState } from '@/components/ui/card';
import { deleteAsk, useConfirm } from '@/components/ui/confirm';
import { PageTitle } from '@/components/ui/heading';
import { Input } from '@/components/ui/input';
import { useLang, useT } from '@/i18n';
import type { ShoppingItem, ShoppingList, Week } from '@/lib/api';
import { useConfig, useReadWeek, useShopping, useTwoWeeks } from '@/lib/hooks';
import { cn, formatQty } from '@/lib/utils';
import { AddProduct, LARGE } from '../products/AddProduct';
import { Restock } from '../products/Restock';
import { choiceOf } from '../products/ShoppingPlan';
import { pack } from '../products/shared';
import { Usual } from '../products/Usual';
import { useListActions } from '../products/useListActions';
import { shortDate } from '../week/shared';
import { byAisle } from './aisles';

/** R-SHOP-11, « Cuisine »: the list made ready in front of the cupboards: what is still there, what is missing. Buying
 * is ticked in the shop (« Itinérant »), the products and the prices are chosen on « Complet ». */
export function KitchenShopping() {
  const t = useT();
  const lang = useLang();
  const navigate = useNavigate();
  const { start } = useSearch({ strict: false }) as { start?: string };
  const { now, next } = useTwoWeeks();
  const shown = start ?? next; // the week to prepare
  const week = useReadWeek(shown);
  const list = useShopping(week.data?.id);
  if (!shown) return <p className="text-muted">{t('common.loading')}</p>;
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-x-6 gap-y-3 pr-14">
        <PageTitle className="text-[42px] leading-[52px]">
          {shown === now || shown === next
            ? t('nav.shopping')
            : t('week.ofDate', { date: shortDate(shown, lang) })}
        </PageTitle>
        <Segments
          className="min-w-80 flex-1"
          label={t('nav.shopping')}
          value={shown === now ? 'now' : shown === next ? 'next' : ''}
          onChange={(k) =>
            navigate({ to: '/courses', search: { start: k === 'next' ? next : now }, replace: true })
          }
          options={[
            { key: 'now', label: t('two.now') },
            { key: 'next', label: t('two.next') },
          ]}
        />
      </div>
      {list.data && week.data ? (
        <Prepare key={week.data.id} week={week.data} start={shown} list={list.data} />
      ) : (
        <p className="text-muted">{t(week.error || list.error ? 'net.notKept' : 'common.loading')}</p>
      )}
    </div>
  );
}

function Prepare({ week, start, list }: { week: Week; start: string; list: ShoppingList }) {
  const t = useT();
  const config = useConfig().data;
  const a = useListActions(week, start);
  const { lines } = list.products;
  // In their aisle whatever the answer: nothing moves under the finger.
  const { aisles } = byAisle({ ...list, products: { lines: {} } });
  const left = list.items.filter((i) => !lines[i.id]?.ignored && !i.bought).length;
  const home = list.items.filter((i) => lines[i.id]?.stock?.state === 'home').length;
  const asked = list.items.filter((i) => lines[i.id]?.stock?.state === 'ask' && !i.bought).length;
  return (
    <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
      <div className="flex min-w-0 flex-col gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <p className="min-w-0 flex-1 text-[17px] text-muted" data-testid="list-count">
            {list.items.length > 0 &&
              [
                t('kshop.toBuy', { n: left }),
                home > 0 && t('kshop.home', { n: home }),
                asked > 0 && t('kshop.ask', { n: asked }),
              ]
                .filter(Boolean)
                .join(' · ')}
          </p>
          {(list.generated_at || list.items.length > 0) && (
            <Button
              variant="primary"
              className="h-[48px]! text-[17px]!"
              disabled={a.generate.isPending}
              onClick={() => a.generate.mutate(false)}
            >
              <RefreshCw className={a.generate.isPending ? 'animate-spin' : ''} />
              {t(list.generated_at ? 'shopping.update' : 'shopping.generate')}
            </Button>
          )}
        </div>
        {aisles.length > 0 ? (
          <Card className="overflow-hidden p-0">
            {aisles.map((x) => (
              <section key={x.name || '-'} aria-label={x.name || t('store.noAisle')}>
                <h2 className="bg-surface-sunken px-5 py-2 text-[17px] leading-6 font-bold text-band-foreground">
                  {x.name || t('store.noAisle')}
                </h2>
                <ul className="divide-y divide-border">
                  {x.items.map((i) => (
                    <Line key={i.id} item={i} list={list} actions={a} />
                  ))}
                </ul>
              </section>
            ))}
          </Card>
        ) : (
          <EmptyState
            icon={<ListChecks />}
            action={
              !list.generated_at && (
                <Button
                  variant="primary"
                  className="h-[48px]! text-[17px]!"
                  disabled={a.generate.isPending}
                  onClick={() => a.generate.mutate(false)}
                >
                  {t('shopping.generate')}
                </Button>
              )
            }
          >
            {t(list.generated_at ? 'shopping.empty' : 'shopping.notGenerated')}
          </EmptyState>
        )}
      </div>
      <aside className="flex flex-col gap-4 max-lg:order-first max-lg:contents">
        <AddProduct list={list} onList={a.setList} large />
        <Restock
          products={list.products.restock}
          busy={a.restock.isPending}
          onAnswer={(product, some) => a.restock.mutate({ product, left: some })}
          className={LARGE}
        />
        {config && <Usual config={config} checked={week.checked_habits} onTick={a.tick} large />}
      </aside>
    </div>
  );
}

const BIG = 'h-[48px]! px-4! text-[16px]!';

function Line({
  item: i,
  list,
  actions: a,
}: {
  item: ShoppingItem;
  list: ShoppingList;
  actions: ReturnType<typeof useListActions>;
}) {
  const t = useT();
  const confirm = useConfirm();
  const line = list.products.lines[i.id];
  const state = line?.stock?.state;
  const never = !!line?.ignored && !line.stock;
  const home = state === 'home';
  const product = choiceOf(list.products, i.id, 'best')?.choice;
  const about = product
    ? [`${product.packs} × ${product.name}`, pack(product)].filter(Boolean).join(' · ')
    : i.detail;
  const busy = a.answer.isPending || a.remove.isPending;
  const say = (left: boolean) => a.answer.mutate({ id: i.id, left });
  return (
    <li
      aria-label={i.name}
      data-testid="prepare-line"
      className="flex min-h-18 flex-wrap items-center gap-x-3 gap-y-2 px-5 py-2.5"
    >
      <div className="flex min-w-44 flex-1 flex-col">
        <span
          className={cn(
            'text-[20px] leading-6 font-semibold break-words',
            (home || never || i.bought) && 'text-muted',
          )}
        >
          {i.name}
        </span>
        {home || never || i.bought ? (
          <span className="flex items-center gap-1.5 text-[15px] leading-5 text-muted">
            {i.bought ? (
              <Check className="size-4" aria-hidden="true" />
            ) : (
              home && <Home className="size-4 text-success" aria-hidden="true" />
            )}
            <span className={cn(home && !i.bought && 'text-success')}>
              {t(i.bought ? 'store.bought' : home ? 'stock.home' : 'home.never')}
            </span>
          </span>
        ) : (
          about && <span className="truncate text-[15px] leading-5 text-muted">{about}</span>
        )}
      </div>
      <Quantity item={i} onSave={(quantity) => a.patch.mutate({ id: i.id, data: { quantity } })} />
      {!i.bought && (
        <div className="flex min-w-[212px] items-center justify-end gap-2">
          {state === 'ask' ? (
            <fieldset className="flex items-center gap-2" aria-label={`${t('stock.ask')} ${i.name}`}>
              <span className="text-[16px] font-semibold whitespace-nowrap">{t('stock.ask')}</span>
              <Button className={BIG} disabled={busy} onClick={() => say(true)}>
                {t('stock.yes')}
              </Button>
              <Button className={BIG} disabled={busy} onClick={() => say(false)}>
                {t('stock.no')}
              </Button>
            </fieldset>
          ) : home ? (
            <Button className={BIG} disabled={busy} onClick={() => say(false)}>
              {t('stock.buyIt')}
            </Button>
          ) : (
            !never &&
            i.origin === 'menu' && (
              <Button className={BIG} disabled={busy} onClick={() => say(true)}>
                <Home />
                {t('kshop.have')}
              </Button>
            )
          )}
        </div>
      )}
      <Button
        variant="danger-ghost"
        className="size-[48px]! px-0! [&_svg]:size-5!"
        aria-label={t('kshop.delete', { name: i.name })}
        disabled={busy}
        onClick={async () => {
          if (await confirm(deleteAsk(t, t('shopping.confirmDelete', { item: i.name }))))
            a.remove.mutate(i.id);
        }}
      >
        <Trash2 />
      </Button>
    </li>
  );
}

/** Saved when leaving the field; what is not a number is not kept. */
function Quantity({ item: i, onSave }: { item: ShoppingItem; onSave: (quantity: number | null) => void }) {
  const t = useT();
  const written = formatQty(i.quantity);
  const said = useLang() === 'fr' ? written.replace('.', ',') : written;
  const [text, setText] = useState(said);
  useEffect(() => setText(said), [said]);
  const save = () => {
    const typed = text.trim();
    const n = typed === '' ? null : Number(typed.replace(',', '.'));
    if (typed === said) return;
    if (n !== null && !(n >= 0)) return setText(said);
    onSave(n);
  };
  return (
    <div className="flex w-[150px] items-center gap-2">
      <Input
        className="h-[48px]! w-20! text-right text-[17px]! tabular"
        inputMode="decimal"
        enterKeyHint="done"
        aria-label={t('kshop.quantity', { name: i.name })}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onBlur={save}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur();
          if (e.key === 'Escape') setText(said);
        }}
      />
      <span className="min-w-0 truncate text-[16px] text-muted">{i.unit}</span>
    </div>
  );
}
