import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate, useSearch } from '@tanstack/react-router';
import { Check, Clock, PackageCheck, Plus, RefreshCw } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Segments } from '@/components/Segments';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/card';
import { PageTitle } from '@/components/ui/heading';
import { Input } from '@/components/ui/input';
import { useToast } from '@/components/ui/toast';
import { errorText, useLang, useT } from '@/i18n';
import { api, type ShoppingItem, type ShoppingList } from '@/lib/api';
import { useReadWeek, useShopping, useTwoWeeks } from '@/lib/hooks';
import { enqueue } from '@/lib/queue';
import { cn, formatQty } from '@/lib/utils';
import { choiceOf } from '../products/ShoppingPlan';
import { pack } from '../products/shared';
import { shortDate } from '../week/shared';
import { byAisle } from './aisles';

/** « Itinérant »: the list in the shop: what is left, aisle by aisle, ticked with the thumb, network or not. */
export function StorePage() {
  const t = useT();
  const lang = useLang();
  const navigate = useNavigate();
  const { start } = useSearch({ strict: false }) as { start?: string };
  const { now, next } = useTwoWeeks();
  const going = useReadWeek(now);
  const goingList = useShopping(going.data?.id).data;
  // Nothing left to buy for the week going on, or no list: what matters is the next order.
  // Chosen once: the page does not change under the thumb when the last line is ticked.
  const nothing = goingList && byAisle(goingList).left === 0;
  const [first, setFirst] = useState<string>();
  useEffect(() => {
    if (nothing !== undefined) setFirst((f) => f ?? (nothing ? next : now));
  }, [nothing, now, next]);
  const shown = start ?? first ?? now;
  const week = useReadWeek(start || first || going.error ? shown : undefined);
  const list = useShopping(week.data?.id);
  if (!now || !shown) return <p className="text-muted">{t('common.loading')}</p>;
  return (
    <div className="flex flex-col gap-3">
      <PageTitle className="pr-14 text-[30px] leading-[48px]">
        {shown === now || shown === next
          ? t('nav.shopping')
          : t('week.ofDate', { date: shortDate(shown, lang) })}
      </PageTitle>
      <Segments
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
      {list.data && week.data ? (
        <List key={list.data.week_id} list={list.data} />
      ) : (
        <p className="text-muted">{t(week.error || list.error ? 'net.notKept' : 'common.loading')}</p>
      )}
    </div>
  );
}

function List({ list }: { list: ShoppingList }) {
  const t = useT();
  const lang = useLang();
  const toast = useToast();
  const qc = useQueryClient();
  const [view, setView] = useState<'left' | 'all'>('left');
  const [name, setName] = useState('');
  const wid = list.week_id;
  const { aisles, left, total } = byAisle(list, view === 'left');
  const generate = useMutation({
    mutationFn: () => api.post<ShoppingList>(`/weeks/${wid}/shopping`),
    onSuccess: (l) => {
      qc.setQueryData(['shopping', wid], l);
      toast(t('shopping.generated', { count: l.items.length }));
    },
    onError: (e: Error) => toast(errorText(lang, e), { tone: 'error' }),
  });
  const tick = (i: ShoppingItem) =>
    enqueue({
      slow: false,
      method: 'PATCH',
      path: `/weeks/${wid}/shopping/items/${i.id}`,
      json: { bought: !i.bought },
      tag: { kind: 'bought', week: wid, item: i.id, bought: !i.bought },
    });
  const receive = (items: number[], received: boolean) =>
    enqueue({
      slow: false,
      method: 'PUT',
      path: `/weeks/${wid}/shopping/bought`,
      json: { items, received },
      tag: { kind: 'received', week: wid, items, received },
    });
  const add = () => {
    const text = name.trim();
    if (!text) return;
    setName('');
    enqueue({
      slow: false,
      method: 'POST',
      path: `/weeks/${wid}/shopping/items`,
      json: { name: text, once: true },
      tag: { kind: 'line', week: wid, name: text },
    });
  };
  const known = list.items.filter((i) => i.id > 0);
  const received = () => {
    const before = known.filter((i) => i.bought).map((i) => i.id);
    receive(
      known.map((i) => i.id),
      true,
    );
    setView('all');
    toast(t('store.received'), {
      action: { label: t('common.undo'), run: () => receive(before, false) },
    });
  };
  return (
    <>
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          add();
        }}
      >
        <Input
          className="h-[48px]! rounded-[14px]"
          aria-label={t('pick.title')}
          placeholder={t('pick.title')}
          enterKeyHint="done"
          autoComplete="off"
          maxLength={160}
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <Button
          type="submit"
          className="size-[48px]! shrink-0 px-0!"
          aria-label={t('common.add')}
          disabled={!name.trim()}
        >
          <Plus />
        </Button>
      </form>
      {total > 0 && (
        <Segments
          label={t('prod.filter')}
          value={view}
          onChange={setView}
          options={[
            { key: 'left', label: t('store.left', { n: left }) },
            { key: 'all', label: t('store.all', { n: total }) },
          ]}
        />
      )}
      {list.received_at && view === 'all' && (
        <p className="rounded-xl bg-success-soft px-3.5 py-2.5 text-[15px] leading-5">{t('store.untick')}</p>
      )}
      {aisles.length > 0 ? (
        <div className="-mx-4 flex flex-col">
          {aisles.map((a) => (
            <section key={a.name || '-'} aria-label={a.name || t('store.noAisle')}>
              <h2 className="bg-surface-sunken px-4 py-2 text-[15px] leading-5 font-bold text-band-foreground">
                {a.home ? t('shopping.filter.home') : a.name || t('store.noAisle')}
              </h2>
              {a.items.map((i) => (
                <Line key={i.id} item={i} list={list} onTick={() => tick(i)} />
              ))}
            </section>
          ))}
        </div>
      ) : (
        <EmptyState
          icon={<Check />}
          action={
            !list.generated_at && (
              <Button variant="primary" disabled={generate.isPending} onClick={() => generate.mutate()}>
                {t('shopping.generate')}
              </Button>
            )
          }
        >
          {t(
            total > 0 ? 'store.nothingLeft' : list.generated_at ? 'shopping.empty' : 'shopping.notGenerated',
          )}
        </EmptyState>
      )}
      <div className="flex flex-col items-start gap-1">
        {!list.received_at && left > 0 && known.length > 0 && (
          <Button className="h-13! w-full text-[16px]!" onClick={received}>
            <PackageCheck />
            {t('store.receive')}
          </Button>
        )}
        {list.generated_at && (
          <Button variant="ghost" disabled={generate.isPending} onClick={() => generate.mutate()}>
            <RefreshCw />
            {t('shopping.update')}
          </Button>
        )}
      </div>
    </>
  );
}

function Line({ item: i, list, onTick }: { item: ShoppingItem; list: ShoppingList; onTick: () => void }) {
  const t = useT();
  const waiting = i.id < 0;
  const product = choiceOf(list.products, i.id, 'best')?.choice;
  const about = [
    product && [`${product.packs} × ${product.name}`, pack(product)].filter(Boolean).join(' · '),
    !product && i.detail,
    waiting && t('store.waiting'),
  ].filter(Boolean);
  return (
    <label
      data-testid="store-line"
      className="relative flex min-h-15 w-full items-center gap-3.5 border-t border-border px-4 py-2 text-left first-of-type:border-t-0"
    >
      <input
        type="checkbox"
        className="peer sr-only"
        aria-label={i.name}
        checked={i.bought}
        disabled={waiting}
        onChange={onTick}
      />
      <span
        className={cn(
          'flex size-7.5 shrink-0 items-center justify-center rounded-[9px] border-2 peer-focus-visible:ring-2 peer-focus-visible:ring-primary',
          i.bought ? 'border-success bg-success text-background' : 'border-border-hover bg-surface-raised',
        )}
      >
        {i.bought && <Check className="size-5 stroke-3" aria-hidden="true" />}
        {waiting && <Clock className="size-4 text-muted" aria-hidden="true" />}
      </span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span
          className={cn(
            'text-[18px] leading-6 font-semibold break-words',
            i.bought && 'text-muted line-through',
          )}
        >
          {i.name}
        </span>
        {about.length > 0 && (
          <span className="truncate text-[14px] leading-5 text-muted">{about.join(' · ')}</span>
        )}
      </span>
      {i.quantity !== null && (
        <span className="text-[17px] font-bold whitespace-nowrap tabular">
          {formatQty(i.quantity)} {i.unit}
        </span>
      )}
    </label>
  );
}
