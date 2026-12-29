import { useDraggable } from '@dnd-kit/core';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  Clock,
  GalleryHorizontalEnd,
  GripVertical,
  RefreshCw,
  Soup,
  Sparkles,
  WandSparkles,
  X,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { DishPreview } from '@/components/DishPreview';
import { countryName, Flag } from '@/components/Flag';
import { Button } from '@/components/ui/button';
import { SectionTitle } from '@/components/ui/heading';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Tip } from '@/components/ui/tooltip';
import { useLang, useT } from '@/i18n';
import type { Proposal, Slot, Week } from '@/lib/api';
import { cn } from '@/lib/utils';
import { mealLabel } from './shared';
import { carouselPage } from './stats';

type Tab = 'all' | 'toPlace';
const GAP = 14;

/** Cards per page: 4 from 1280 px, 3 from 1024 px, 2 below (spec « Écrans plus petits »). */
const perPageNow = () =>
  typeof window === 'undefined' ? 4 : window.innerWidth >= 1280 ? 4 : window.innerWidth >= 1024 ? 3 : 2;

function usePerPage(): number {
  const [n, setN] = useState(perPageNow);
  useEffect(() => {
    const on = () => setN(perPageNow());
    window.addEventListener('resize', on);
    return () => window.removeEventListener('resize', on);
  }, []);
  return n;
}

export function ProposalsSection({
  week,
  placedIds,
  running,
  onSelect,
  onReject,
  onUndo,
  onNewSeries,
  onClear,
  onPlace,
  placing,
  onSort,
}: {
  week: Week;
  placedIds: Set<number>;
  running: boolean;
  onSelect: (p: Proposal) => void;
  onReject: (p: Proposal) => void;
  onUndo: (p: Proposal) => void;
  onNewSeries: () => void;
  onClear: () => void;
  onPlace: () => void;
  placing: boolean;
  /** R-PROP-06: one after the other, on a phone. */
  onSort: () => void;
}) {
  const t = useT();
  const [tab, setTab] = useState<Tab>('all');
  // A dish on a meal leaves the list: the list holds only what is not on a meal.
  const engine = week.proposals.filter((p) => p.source !== 'manual' && !placedIds.has(p.id));
  const toPlace = week.proposals.filter((p) => p.status === 'kept' && !placedIds.has(p.id));
  const lists: Record<Tab, Proposal[]> = { all: engine, toPlace };
  const current = tab === 'toPlace' && toPlace.length === 0 ? 'all' : tab;
  const items = lists[current];
  const byPosition = new Map(week.slots.map((s) => [s.position, s]));
  const pending = week.proposals.some((p) => p.status === 'proposed');
  const hasFreeSlot = week.slots.some((s) => s.covered && !s.fixed && !s.proposal_id && !s.off_track);

  return (
    <section className="mt-6 flex flex-col gap-4" data-testid="proposals">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
        <SectionTitle>{t('wk.proposals')}</SectionTitle>
        <Tabs value={current} onValueChange={(v) => setTab(v as Tab)}>
          <TabsList>
            <TabsTrigger value="all">{t('wk.tabAll', { n: lists.all.length })}</TabsTrigger>
            {toPlace.length > 0 && (
              <TabsTrigger value="toPlace">{t('wk.tabToPlace', { n: toPlace.length })}</TabsTrigger>
            )}
          </TabsList>
        </Tabs>
        {pending && (
          <Button variant="primary" className="lg:hidden" disabled={running} onClick={onSort}>
            <GalleryHorizontalEnd />
            {t('sort.open')}
          </Button>
        )}
        <div className="flex items-center gap-1">
          {current === 'toPlace' && (
            <Tip title={t('wk.placeAll')} label={t('wk.placeHint')}>
              <span>
                <Button size="sm" variant="primary" disabled={placing || !hasFreeSlot} onClick={onPlace}>
                  <WandSparkles />
                  {t('wk.placeAll')}
                </Button>
              </span>
            </Tip>
          )}
          <Button size="sm" variant="ghost" disabled={running} onClick={onNewSeries} data-testid="new-series">
            <RefreshCw />
            {t('wk.newSeries')}
          </Button>
          {pending && (
            <Button
              size="sm"
              variant="ghost"
              className="text-muted underline-offset-2 hover:underline"
              disabled={running}
              onClick={onClear}
              data-testid="clear-proposals"
            >
              {t('wk.clearAll')}
            </Button>
          )}
        </div>
      </div>
      {items.length === 0 ? (
        <p className="rounded-[20px] border border-dashed border-border-strong p-6 text-center text-sm text-muted">
          {t('wk.empty')}
        </p>
      ) : (
        <Carousel key={current} count={items.length} disabled={running}>
          {items.map((p) => (
            <ProposalCard
              key={p.id}
              p={p}
              planned={p.planned_position !== null ? byPosition.get(p.planned_position) : undefined}
              onSelect={onSelect}
              onReject={onReject}
              onUndo={onUndo}
            />
          ))}
        </Carousel>
      )}
    </section>
  );
}

/** CSS scroll-snap carousel: arrows scroll one page, wheel, trackpad and finger work too; dots show the page. */
function Carousel({
  count,
  disabled,
  children,
}: {
  count: number;
  disabled: boolean;
  children: React.ReactNode;
}) {
  const t = useT();
  const perPage = usePerPage();
  const track = useRef<HTMLDivElement>(null);
  const [page, setPage] = useState(0);
  const pages = Math.max(1, Math.ceil(count / perPage));
  const scrollTo = (p: number) => {
    const el = track.current;
    if (el)
      el.scrollTo({ left: Math.max(0, Math.min(p, pages - 1)) * (el.clientWidth + GAP), behavior: 'smooth' });
  };
  return (
    <div
      className={cn('flex flex-col gap-3', disabled && 'pointer-events-none opacity-35')}
      aria-busy={disabled}
    >
      {/* The arrows ride on the edges: 12 px over the cards, 36 px outside. Where the page margin is narrower than that,
          the cards give way. */}
      <div className="px-[16px] pointer-coarse:px-[24px] min-[1470px]:px-0">
        <div className="relative">
          <div
            ref={track}
            onScroll={(e) =>
              setPage(carouselPage(e.currentTarget.scrollLeft, e.currentTarget.clientWidth + GAP))
            }
            className="grid snap-x snap-mandatory auto-cols-[calc((100%-14px)/2)] grid-flow-col gap-[14px] overflow-x-auto overscroll-x-contain [scrollbar-width:none] lg:auto-cols-[calc((100%-28px)/3)] xl:auto-cols-[calc((100%-42px)/4)] [&::-webkit-scrollbar]:hidden"
            data-testid="carousel"
          >
            {children}
          </div>
          {pages > 1 && (
            <>
              <Arrow
                side="left"
                label={t('wk.prev')}
                disabled={page === 0}
                onClick={() => scrollTo(page - 1)}
              />
              <Arrow
                side="right"
                label={t('wk.next')}
                disabled={page >= pages - 1}
                onClick={() => scrollTo(page + 1)}
              />
            </>
          )}
        </div>
      </div>
      {pages > 1 && (
        <div className="flex justify-center gap-1.5">
          {[...Array(pages).keys()].map((i) => (
            <button
              key={i}
              type="button"
              aria-label={t('wk.page', { n: i + 1 })}
              aria-current={i === page || undefined}
              onClick={() => scrollTo(i)}
              className={cn(
                'h-1.5 rounded-full transition-[width,background-color]',
                i === page ? 'w-[22px] bg-primary' : 'w-1.5 bg-border-strong',
              )}
            />
          ))}
        </div>
      )}
    </div>
  );
}

/** Round arrow, centred on the whole card; faded when there is no page on its side. */
function Arrow({
  side,
  label,
  disabled,
  onClick,
}: {
  side: 'left' | 'right';
  label: string;
  disabled: boolean;
  onClick: () => void;
}) {
  const Icon = side === 'left' ? ArrowLeft : ArrowRight;
  return (
    <button
      type="button"
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        'absolute top-1/2 z-10 flex size-[48px] -translate-y-1/2 items-center justify-center rounded-full border-2 border-arrow-border bg-arrow text-arrow-foreground shadow-md transition-opacity disabled:opacity-35',
        side === 'left' ? 'left-[-36px]' : 'right-[-36px]',
      )}
    >
      <Icon className="size-[20px]" aria-hidden="true" />
    </button>
  );
}

function ProposalCard({
  p,
  planned,
  onSelect,
  onReject,
  onUndo,
}: {
  p: Proposal;
  planned: Slot | undefined;
  onSelect: (p: Proposal) => void;
  onReject: (p: Proposal) => void;
  onUndo: (p: Proposal) => void;
}) {
  const t = useT();
  const lang = useLang();
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: `p-${p.id}`,
    disabled: p.status === 'rejected',
  });
  const reason = p.reason && p.reason.trim().toLowerCase() !== 'ok' ? p.reason : '';
  const discovery = p.recipe_status === 'discovery';
  const pill = 'rounded-full bg-black/55 px-2 py-0.5 text-2xs font-medium text-white backdrop-blur-sm';
  return (
    <article
      ref={setNodeRef}
      data-testid="proposal"
      data-status={p.status}
      className={cn(
        'flex snap-start flex-col overflow-hidden rounded-[20px] border border-border bg-surface shadow-xs',
        p.status === 'rejected' && 'opacity-55',
        isDragging && 'opacity-40',
      )}
    >
      <button
        type="button"
        className={cn(
          'relative block h-[150px] w-full text-left cursor-grab touch-none bg-surface-sunken active:cursor-grabbing',
          p.status === 'rejected' && 'cursor-default',
        )}
        {...listeners}
        {...attributes}
        aria-label={t('wk.drag', { dish: p.label })}
      >
        <DishPreview dish={{ ...p, name: p.label }} className="block size-full">
          {p.photo_url ? (
            <img src={p.photo_url} alt="" loading="lazy" className="size-full object-cover" />
          ) : (
            <span className="flex size-full items-center justify-center text-placeholder" aria-hidden="true">
              <Soup className="size-12" />
            </span>
          )}
        </DishPreview>
        {discovery && (
          <span
            className={cn(pill, 'absolute top-2.5 left-2.5 inline-flex items-center gap-1 bg-primary/90')}
          >
            <Sparkles className="size-3" aria-hidden="true" />
            {t('wk.discovery')}
          </span>
        )}
        {planned && (
          <span className={cn(pill, 'absolute top-2.5 right-2.5')}>
            {t('wk.forMeal', { meal: mealLabel(planned, lang, t) })}
          </span>
        )}
        <GripVertical
          className="absolute right-2 bottom-2 size-5 rounded bg-black/40 p-0.5 text-white"
          aria-hidden="true"
        />
      </button>
      <div className="flex flex-1 flex-col gap-1 p-[14px]">
        {p.country && (
          <span className="flex items-center gap-1.5 text-2xs font-semibold tracking-[0.08em] text-muted uppercase">
            <Flag code={p.country} />
            {countryName(p.country, lang)}
          </span>
        )}
        <h3 className="text-[15px] leading-5 font-bold break-words">{p.label}</h3>
        {reason && (
          <Tip title={p.label} label={reason}>
            <p className="line-clamp-2 text-xs text-muted">{reason}</p>
          </Tip>
        )}
        {p.minutes !== null && (
          <span className="mt-auto flex items-center gap-1 pt-1 text-xs text-muted">
            <Clock className="size-3.5" aria-hidden="true" />
            {p.minutes} min
            {p.effort && ` · ${t(`effort.${p.effort}`)}`}
          </span>
        )}
      </div>
      <div className="flex items-center gap-2 border-t border-border px-[14px] py-3">
        {p.status === 'proposed' && (
          <>
            <Tip title={t('wk.select')} label={t('tip.select')}>
              <Button
                size="sm"
                variant="primary"
                className="flex-1"
                aria-label={t('wk.select')}
                onClick={() => onSelect(p)}
              >
                <Check />
              </Button>
            </Tip>
            <Tip title={t('wk.reject')} label={t('tip.reject')}>
              <Button
                size="icon-sm"
                variant="danger-ghost"
                aria-label={t('wk.reject')}
                onClick={() => onReject(p)}
              >
                <X />
              </Button>
            </Tip>
          </>
        )}
        {p.status !== 'proposed' && (
          <>
            <span className="flex-1 text-[13px] font-medium text-muted">
              {p.status === 'rejected' ? t('wk.rejected') : t('wk.toPlace')}
            </span>
            <Button size="sm" variant="ghost" onClick={() => onUndo(p)}>
              {t('wk.undo')}
            </Button>
          </>
        )}
      </div>
    </article>
  );
}
