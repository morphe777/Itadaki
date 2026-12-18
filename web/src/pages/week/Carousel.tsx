import { useDraggable } from '@dnd-kit/core';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  GripVertical,
  RefreshCw,
  Sparkles,
  WandSparkles,
  X,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { countryName, Flag } from '@/components/Flag';
import { Button } from '@/components/ui/button';
import { SectionTitle } from '@/components/ui/heading';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Tip } from '@/components/ui/tooltip';
import { useLang, useT } from '@/i18n';
import type { Proposal, Slot, Week } from '@/lib/api';
import { cn } from '@/lib/utils';
import { mealLabel } from './shared';
import { carouselPage, carouselRange } from './stats';

type Tab = 'all' | 'free' | 'ideas' | 'toPlace';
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
}) {
  const t = useT();
  const [tab, setTab] = useState<Tab>('all');
  const engine = week.proposals.filter((p) => p.source !== 'manual');
  const toPlace = week.proposals.filter((p) => p.status === 'kept' && !placedIds.has(p.id));
  const lists: Record<Tab, Proposal[]> = {
    all: engine,
    free: engine.filter((p) => !p.bonus),
    ideas: engine.filter((p) => p.bonus),
    toPlace,
  };
  const current = tab === 'toPlace' && toPlace.length === 0 ? 'all' : tab;
  const items = lists[current];
  const slotOf = new Map(week.slots.filter((s) => s.proposal_id).map((s) => [s.proposal_id, s]));
  const byPosition = new Map(week.slots.map((s) => [s.position, s]));
  const pending = week.proposals.some((p) => p.status === 'proposed');
  const hasFreeSlot = week.slots.some((s) => s.covered && !s.fixed && !s.proposal_id && !s.off_track);

  return (
    <section className="flex flex-col gap-4" data-testid="proposals">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
        <SectionTitle>{t('wk.proposals')}</SectionTitle>
        <Tabs value={current} onValueChange={(v) => setTab(v as Tab)}>
          <TabsList>
            <TabsTrigger value="all">{t('wk.tabAll', { n: lists.all.length })}</TabsTrigger>
            <TabsTrigger value="free">{t('wk.tabFree', { n: lists.free.length })}</TabsTrigger>
            <TabsTrigger value="ideas">{t('wk.tabIdeas', { n: lists.ideas.length })}</TabsTrigger>
            {toPlace.length > 0 && (
              <TabsTrigger value="toPlace">{t('wk.tabToPlace', { n: toPlace.length })}</TabsTrigger>
            )}
          </TabsList>
        </Tabs>
        <div className="flex items-center gap-1">
          {current === 'toPlace' && (
            <Tip label={t('wk.placeHint')}>
              <Button size="sm" variant="primary" disabled={placing || !hasFreeSlot} onClick={onPlace}>
                <WandSparkles />
                {t('wk.placeAll')}
              </Button>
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
              placedOn={slotOf.get(p.id)}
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
  const range = carouselRange(page, perPage, count);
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
      <div className="flex items-center justify-end gap-2 text-[13px] text-muted">
        <span className="tabular" data-testid="carousel-range">
          {t('wk.dragHint', { from: range.from, to: range.to, total: count })}
        </span>
        <Button
          size="icon-sm"
          aria-label={t('wk.prev')}
          disabled={page === 0}
          onClick={() => scrollTo(page - 1)}
        >
          <ChevronLeft />
        </Button>
        <Button
          size="icon-sm"
          variant="primary"
          className="bg-foreground text-background hover:bg-foreground/85"
          aria-label={t('wk.next')}
          disabled={page >= pages - 1}
          onClick={() => scrollTo(page + 1)}
        >
          <ChevronRight />
        </Button>
      </div>
      <div
        ref={track}
        onScroll={(e) => setPage(carouselPage(e.currentTarget.scrollLeft, e.currentTarget.clientWidth + GAP))}
        className="grid snap-x snap-mandatory auto-cols-[calc((100%-14px)/2)] grid-flow-col gap-[14px] overflow-x-auto overscroll-x-contain [scrollbar-width:none] lg:auto-cols-[calc((100%-28px)/3)] xl:auto-cols-[calc((100%-42px)/4)] [&::-webkit-scrollbar]:hidden"
        data-testid="carousel"
      >
        {children}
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

function ProposalCard({
  p,
  planned,
  placedOn,
  onSelect,
  onReject,
  onUndo,
}: {
  p: Proposal;
  planned: Slot | undefined;
  placedOn: Slot | undefined;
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
  const reason = p.reason && !['ok', 'bonus'].includes(p.reason.trim().toLowerCase()) ? p.reason : '';
  // D-24: a discovery is a draft of the engine, not yet in the recipes.
  const discovery = p.draft !== null;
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
        {p.photo_url ? (
          <img src={p.photo_url} alt="" loading="lazy" className="size-full object-cover" />
        ) : (
          <span className="flex size-full items-center justify-center" aria-hidden="true">
            {p.country && <Flag code={p.country} className="text-4xl" />}
          </span>
        )}
        {discovery && (
          <span
            className={cn(pill, 'absolute top-2.5 left-2.5 inline-flex items-center gap-1 bg-primary/90')}
          >
            <Sparkles className="size-3" aria-hidden="true" />
            {t('wk.discovery')}
          </span>
        )}
        <span className={cn(pill, 'absolute top-2.5 right-2.5')}>
          {p.bonus || !planned ? t('wk.extraIdea') : t('wk.forMeal', { meal: mealLabel(planned, lang, t) })}
        </span>
        <GripVertical
          className="absolute right-2 bottom-2 size-5 rounded bg-black/40 p-0.5 text-white"
          aria-hidden="true"
        />
      </button>
      <div className="flex flex-1 flex-col gap-1 p-4">
        {p.country && (
          <span className="flex items-center gap-1.5 text-2xs font-semibold tracking-[0.08em] text-muted uppercase">
            <Flag code={p.country} />
            {countryName(p.country, lang)}
          </span>
        )}
        <h3 className="text-[15px] leading-5 font-bold break-words">{p.label}</h3>
        {reason && (
          <p className="line-clamp-2 text-xs text-muted" title={reason}>
            {reason}
          </p>
        )}
        {p.minutes !== null && (
          <span className="mt-auto flex items-center gap-1 pt-1 text-xs text-muted">
            <Clock className="size-3.5" aria-hidden="true" />
            {p.minutes} min
          </span>
        )}
      </div>
      <div className="flex items-center gap-2 border-t border-border px-4 py-3">
        {p.status === 'proposed' && (
          <>
            <Tip label={t('wk.select')}>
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
            <Tip label={t('wk.reject')}>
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
            <span
              className={cn(
                'flex-1 text-[13px] font-medium',
                p.status === 'kept' && placedOn ? 'text-success' : 'text-muted',
              )}
            >
              {p.status === 'rejected'
                ? t('wk.rejected')
                : placedOn
                  ? t('wk.selectedFor', { meal: mealLabel(placedOn, lang, t) })
                  : t('wk.toPlace')}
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
