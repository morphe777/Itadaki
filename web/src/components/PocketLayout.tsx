import { useQueryClient } from '@tanstack/react-query';
import { Link, Outlet, useNavigate } from '@tanstack/react-router';
import {
  BookOpen,
  CalendarDays,
  CloudOff,
  CookingPot,
  Ellipsis,
  Loader2,
  Plus,
  ShoppingBasket,
  Star,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { errorText, useLang, useT } from '@/i18n';
import { ApiError, api, type Idea, type Recipe, type ShoppingList } from '@/lib/api';
import { useDisplay } from '@/lib/display';
import { useReadWeek, useShopping, useTwoWeeks } from '@/lib/hooks';
import { fetchPicture, shrink } from '@/lib/image';
import { keep } from '@/lib/kept';
import { useOffline } from '@/lib/net';
import { type Handlers, startQueue, useQueue } from '@/lib/queue';
import { cn } from '@/lib/utils';
import { AddSheet } from '@/pages/pocket/AddSheet';
import { readPhoto } from '@/pages/pocket/read';
import { usePendingRatings } from '@/pages/Rate';
import { DisplaySheet } from './DisplaySheet';
import { ReloadButton, useVersion } from './Footer';
import { SearchPalette } from './SearchPalette';
import { useToast } from './ui/toast';

const PHONE = [
  { to: '/', key: 'nav.week', icon: CalendarDays },
  { to: '/courses', key: 'nav.shopping', icon: ShoppingBasket },
  { to: '/recettes', key: 'nav.recipes', icon: BookOpen },
  { to: '/noter', key: 'nav.rate', icon: Star },
] as const;
const KITCHEN = [
  { to: '/', key: 'nav.today', icon: CookingPot },
  { to: '/cuisine', key: 'nav.week', icon: CalendarDays },
  { to: '/recettes', key: 'nav.recipes', icon: BookOpen },
  { to: '/noter', key: 'nav.rate', icon: Star },
] as const;

/** R-VIEW-01: « Itinérant » and « Cuisine »: a bar at the bottom, within reach of the thumb, and nothing at the top. */
export function PocketLayout() {
  const t = useT();
  const kitchen = useDisplay() === 'kitchen';
  const toRate = usePendingRatings().data?.length ?? 0;
  const [open, setOpen] = useState<'' | 'display' | 'add' | 'search'>('');
  const { outdated } = useVersion();
  useSending();
  const link = (n: (typeof PHONE | typeof KITCHEN)[number]) => (
    <Link
      key={n.to}
      to={n.to}
      className={cn(
        'relative flex h-full min-w-0 flex-1 items-center justify-center border-b-[3px] border-transparent text-bar-foreground',
        kitchen ? 'gap-3 text-[20px]' : 'flex-col gap-0.5 text-[13px] leading-4',
      )}
      activeProps={{ className: 'border-bar-accent! text-bar-active! font-bold' }}
      activeOptions={{ exact: n.to === '/', includeSearch: false }}
    >
      <n.icon className={kitchen ? 'size-7' : 'size-6'} aria-hidden="true" />
      {t(n.key)}
      {n.to === '/noter' && toRate > 0 && (
        <span
          className={cn(
            'min-w-5 rounded-full bg-primary px-1 text-center text-[13px] leading-5 font-bold text-primary-foreground tabular',
            !kitchen && 'absolute top-1 left-[calc(50%+6px)]',
          )}
          data-testid="to-rate"
        >
          {toRate}
        </span>
      )}
    </Link>
  );
  return (
    <div className="flex min-h-dvh flex-col pt-[env(safe-area-inset-top)]">
      {!kitchen && <ReadAhead />}
      <button
        type="button"
        aria-label={t('display.more')}
        className="absolute top-[calc(12px+env(safe-area-inset-top))] right-[calc(16px+env(safe-area-inset-right))] z-30 flex size-[44px] items-center justify-center rounded-full bg-surface-sunken text-foreground print:hidden"
        onClick={() => setOpen('display')}
      >
        <Ellipsis className="size-6" aria-hidden="true" />
      </button>
      <main
        className={cn(
          'mx-auto w-full flex-1 pt-3',
          kitchen ? 'max-w-[1440px] px-6' : 'max-w-2xl px-4',
          'pb-[calc(24px+var(--bottom-bar))] print:p-0',
        )}
      >
        <Outlet />
        {outdated && (
          <div className="mt-6 text-center">
            <ReloadButton />
          </div>
        )}
      </main>
      <div className="fixed inset-x-0 bottom-0 z-40 print:hidden">
        <Sending />
        <nav
          aria-label={t('nav.menu')}
          className={cn(
            'flex h-(--bottom-bar) items-stretch bg-bar pb-[env(safe-area-inset-bottom)]',
            kitchen ? 'px-6' : 'px-1',
          )}
        >
          {kitchen ? (
            KITCHEN.map(link)
          ) : (
            <>
              {PHONE.slice(0, 2).map(link)}
              <button
                type="button"
                aria-label={t('common.add')}
                className="-mt-4 flex size-15 shrink-0 items-center justify-center rounded-full border-4 border-background bg-primary text-primary-foreground shadow-md active:bg-primary-active"
                onClick={() => setOpen('add')}
              >
                <Plus className="size-7" aria-hidden="true" />
              </button>
              {PHONE.slice(2).map(link)}
            </>
          )}
        </nav>
      </div>
      {open === 'display' && <DisplaySheet onClose={() => setOpen('')} onSearch={() => setOpen('search')} />}
      {open === 'add' && <AddSheet onClose={() => setOpen('')} />}
      <SearchPalette open={open === 'search'} onClose={() => setOpen('')} />
    </div>
  );
}

/** R-OFF-01: the menus and the lists are read before they are needed: in the shop, it may be too late. */
function ReadAhead() {
  const { now, next, current } = useTwoWeeks();
  const going = useReadWeek(now);
  const later = useReadWeek(next, !!current && current.start_date !== current.going_on);
  useShopping(going.data?.id);
  useShopping(later.data?.id);
  return null;
}

/** What is still on this device only. */
function Sending() {
  const t = useT();
  const waiting = useQueue();
  const offline = useOffline();
  const later = waiting.filter((o) => !o.slow || !o.sent).length;
  const reading = waiting.some((o) => o.slow && o.sent);
  if (!offline && !reading) return null;
  return (
    <p
      role="status"
      className="flex items-center justify-center gap-2 border-t border-primary-border bg-primary-soft px-4 pt-2 pb-5 text-center text-[14px] leading-5 text-foreground"
    >
      {offline ? (
        <CloudOff className="size-4 shrink-0 text-primary" aria-hidden="true" />
      ) : (
        <Loader2 className="size-4 shrink-0 animate-spin text-primary" aria-hidden="true" />
      )}
      {offline ? (later ? t('net.offlineWaiting', { n: later }) : t('net.offline')) : t('net.reading')}
    </p>
  );
}

/** Follows the queue of this device: what the server answers goes on the screen, and what it refuses is said. */
function useSending() {
  const t = useT();
  const lang = useLang();
  const toast = useToast();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const handlers = useRef<Handlers>(null);
  const added = (r: Recipe) => {
    qc.invalidateQueries({ queryKey: ['recipes'] });
    qc.invalidateQueries({ queryKey: ['ideas'] });
    toast(t('add.recipeRead', { name: r.name }), {
      action: { label: t('common.see'), run: () => navigate({ to: '/cuisine', search: { recipe: r.id } }) },
    });
  };
  handlers.current = {
    done: (op, result) => {
      const { tag } = op;
      if (tag.kind === 'bought' || tag.kind === 'received' || tag.kind === 'line') {
        qc.cancelQueries({ queryKey: ['shopping', tag.week] }); // read before this change
        qc.setQueryData(['shopping', tag.week], result as ShoppingList);
        keep(`/weeks/${tag.week}/shopping`, result);
      } else if (tag.kind === 'next') qc.invalidateQueries({ queryKey: ['shopping'] });
      else if (tag.kind === 'idea') qc.invalidateQueries({ queryKey: ['ideas'] });
      else if (tag.kind === 'photo') {
        qc.invalidateQueries({ queryKey: ['ideas'] });
        readPhoto(result as Idea);
      } else {
        const r = result as Recipe & { image_url?: string };
        added(r);
        if (r.image_url)
          fetchPicture(r.image_url)
            .then(shrink)
            .then((b) => api.put(`/recipes/${r.id}/photo`, b))
            .then(() => qc.invalidateQueries({ queryKey: ['recipes'] }))
            .catch((e) => console.warn('picture of the page not kept', e));
      }
    },
    failed: (op, error) => {
      const { tag } = op;
      if (tag.kind === 'bought' || tag.kind === 'received') {
        // The line is gone from the list meanwhile: the list says it.
        qc.invalidateQueries({ queryKey: ['shopping', tag.week] });
        if (error instanceof ApiError && error.status === 404) return;
      }
      const why = errorText(lang, error);
      toast(
        tag.kind === 'recipe'
          ? t('add.photoKept', { name: tag.name, why })
          : t('add.refused', { name: 'name' in tag ? tag.name : t('nav.shopping'), why }),
        { tone: 'error' },
      );
    },
    unsure: (op) => {
      qc.invalidateQueries({ queryKey: ['recipes'] });
      qc.invalidateQueries({ queryKey: ['ideas'] });
      toast(t('add.unsure', { name: 'name' in op.tag ? op.tag.name : '' }), { tone: 'info' });
    },
  };
  useEffect(() => {
    startQueue({
      done: (op, r) => handlers.current?.done(op, r),
      failed: (op, e) => handlers.current?.failed(op, e),
      unsure: (op) => handlers.current?.unsure(op),
    });
  }, []);
}
