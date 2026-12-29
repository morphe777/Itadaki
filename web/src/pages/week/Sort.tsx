import { Check, Clock, RefreshCw, ShoppingBasket, Soup, Sparkles, Undo2, X } from 'lucide-react';
import { type PointerEvent, useEffect, useRef, useState } from 'react';
import { countryName, Flag } from '@/components/Flag';
import { Button } from '@/components/ui/button';
import { useLang, useT } from '@/i18n';
import type { Proposal, Week } from '@/lib/api';
import { cn } from '@/lib/utils';
import { mealLabel } from './shared';
import { type Move, moveOf, toSort } from './stats';

const OUT: Record<Move, string> = {
  select: 'translate(120%, 0) rotate(12deg)',
  reject: 'translate(-120%, 0) rotate(-12deg)',
  other: 'translate(0, -110%)',
};
const KEYS: Record<string, Move> = { ArrowRight: 'select', ArrowLeft: 'reject', ArrowUp: 'other' };
const ICONS = { select: Check, reject: X, other: RefreshCw } as const;
const LABELS = { select: 'wk.select', reject: 'wk.reject', other: 'wk.other' } as const;

/** R-PROP-06: the proposals one after the other, full screen: right = select, left = reject, up = another dish. The
 * same three buttons are under the card. */
export function SortProposals({
  week,
  onMove,
  onUndo,
  onList,
  listing,
  onClose,
}: {
  week: Week;
  /** Rejected when the server refuses: the card stays. */
  onMove: (p: Proposal, move: Move) => Promise<unknown>;
  onUndo: (p: Proposal) => Promise<unknown>;
  onList: () => void;
  listing: boolean;
  onClose: () => void;
}) {
  const t = useT();
  const lang = useLang();
  const dialog = useRef<HTMLDialogElement>(null);
  const from = useRef<{ x: number; y: number } | null>(null);
  const [drag, setDrag] = useState({ x: 0, y: 0 });
  const [leaving, setLeaving] = useState<Move | null>(null);
  const [done, setDone] = useState<{ p: Proposal; move: 'select' | 'reject' }[]>([]);
  useEffect(() => dialog.current?.showModal(), []);

  const left = toSort(week.proposals);
  const p = left[0];
  const planned = p && week.slots.find((s) => s.position === p.planned_position);
  const move = async (which: Move) => {
    if (!p || leaving) return;
    setLeaving(which);
    setDrag({ x: 0, y: 0 });
    try {
      await onMove(p, which);
      // Another dish took its place: there is nothing to go back to.
      setDone((d) => (which === 'other' ? d : [...d, { p, move: which }]));
    } catch (e) {
      console.warn('proposal not changed', e); // the reason is shown by the page
    }
    setLeaving(null);
  };
  const undo = async () => {
    const last = done.at(-1);
    if (!last || leaving) return;
    try {
      await onUndo(last.p);
      setDone(done.slice(0, -1));
    } catch (e) {
      console.warn('choice not undone', e);
    }
  };
  const end = (e: PointerEvent) => {
    if (!from.current) return;
    const which = moveOf(e.clientX - from.current.x, e.clientY - from.current.y);
    from.current = null;
    setDrag({ x: 0, y: 0 });
    if (which) move(which);
  };
  const about = moveOf(drag.x * 2, drag.y * 2); // said before it is too late to go back
  const chosen = done.filter((d) => d.move === 'select');
  const pill = 'rounded-full bg-black/55 px-2.5 py-1 text-xs font-medium text-white backdrop-blur-sm';
  return (
    <dialog
      ref={dialog}
      aria-label={t('sort.title')}
      className="m-0 h-dvh max-h-none w-screen max-w-none overflow-hidden bg-background p-0 text-foreground"
      onClose={onClose}
      onKeyDown={(e) => {
        if (!KEYS[e.key]) return;
        e.preventDefault();
        move(KEYS[e.key]);
      }}
    >
      <div className="mx-auto flex h-full max-w-md flex-col gap-3 px-4 pt-[max(12px,env(safe-area-inset-top))] pb-[max(16px,env(safe-area-inset-bottom))]">
        <header className="flex items-center gap-2">
          <h2 className="text-lg font-bold">{t('sort.title')}</h2>
          <span className="text-sm text-muted tabular" data-testid="sort-left">
            {t('sort.left', { n: left.length })}
          </span>
          <Button
            variant="ghost"
            className="ml-auto size-11"
            aria-label={t('common.close')}
            onClick={() => dialog.current?.close()}
          >
            <X />
          </Button>
        </header>
        {p ? (
          <>
            <article
              key={p.id}
              data-testid="sort-card"
              className={cn(
                'relative flex min-h-0 flex-1 cursor-grab touch-none flex-col overflow-hidden rounded-[24px] border border-border bg-surface shadow-md select-none',
                !from.current && 'motion-safe:transition-transform motion-safe:duration-200',
              )}
              style={{
                transform: leaving
                  ? OUT[leaving]
                  : `translate(${drag.x}px, ${Math.min(0, drag.y)}px) rotate(${drag.x / 25}deg)`,
              }}
              onPointerDown={(e) => {
                if (leaving) return;
                from.current = { x: e.clientX, y: e.clientY };
                e.currentTarget.setPointerCapture(e.pointerId);
              }}
              onPointerMove={(e) =>
                from.current && setDrag({ x: e.clientX - from.current.x, y: e.clientY - from.current.y })
              }
              onPointerUp={end}
              onPointerCancel={() => {
                from.current = null;
                setDrag({ x: 0, y: 0 });
              }}
            >
              <div className="relative min-h-0 flex-1 bg-surface-sunken">
                {p.photo_url ? (
                  <img src={p.photo_url} alt="" draggable={false} className="size-full object-cover" />
                ) : (
                  <span
                    className="flex size-full items-center justify-center text-placeholder"
                    aria-hidden="true"
                  >
                    <Soup className="size-20" />
                  </span>
                )}
                {p.recipe_status === 'discovery' && (
                  <span
                    className={cn(pill, 'absolute top-3 left-3 inline-flex items-center gap-1 bg-primary/90')}
                  >
                    <Sparkles className="size-3.5" aria-hidden="true" />
                    {t('wk.discovery')}
                  </span>
                )}
                {planned && (
                  <span className={cn(pill, 'absolute top-3 right-3')}>
                    {t('wk.forMeal', { meal: mealLabel(planned, lang, t) })}
                  </span>
                )}
                {about && (
                  <span
                    className={cn(
                      'absolute inset-x-0 bottom-3 mx-auto w-max rounded-full px-4 py-2 text-base font-bold shadow-md',
                      about === 'select'
                        ? 'bg-success text-background'
                        : about === 'reject'
                          ? 'bg-danger text-background'
                          : 'bg-surface-raised',
                    )}
                    aria-hidden="true"
                  >
                    {t(LABELS[about])}
                  </span>
                )}
              </div>
              <div className="flex max-h-[45%] flex-col gap-1.5 overflow-hidden p-4">
                {p.country && (
                  <span className="flex items-center gap-1.5 text-xs font-semibold tracking-[0.08em] text-muted uppercase">
                    <Flag code={p.country} />
                    {countryName(p.country, lang)}
                  </span>
                )}
                <h3 className="text-xl leading-6 font-bold break-words">{p.label}</h3>
                {p.description && <p className="line-clamp-3 text-sm">{p.description}</p>}
                {p.reason && p.reason.trim().toLowerCase() !== 'ok' && (
                  <p className="line-clamp-3 text-sm text-muted">{p.reason}</p>
                )}
                {p.minutes !== null && (
                  <span className="flex items-center gap-1 text-sm text-muted">
                    <Clock className="size-4" aria-hidden="true" />
                    {p.minutes} min
                    {p.effort && ` · ${t(`effort.${p.effort}`)}`}
                  </span>
                )}
              </div>
            </article>
            <div className="grid grid-cols-3 gap-2">
              {(['reject', 'other', 'select'] as const).map((m) => {
                const Icon = ICONS[m];
                return (
                  <Button
                    key={m}
                    variant={m === 'select' ? 'primary' : 'outline'}
                    className="h-14 flex-col gap-0.5 px-1 text-xs"
                    disabled={!!leaving}
                    onClick={() => move(m)}
                  >
                    <Icon />
                    {t(LABELS[m])}
                  </Button>
                );
              })}
            </div>
            <p className="text-center text-xs text-subtle">{t('sort.hint')}</p>
          </>
        ) : (
          <div className="flex flex-1 flex-col items-center justify-center gap-4 text-center">
            <p className="text-xl font-bold">{t('sort.done')}</p>
            <p className="text-sm text-muted" data-testid="sort-summary">
              {t('sort.summary', { kept: chosen.length, rejected: done.length - chosen.length })}
            </p>
            <ul className="text-sm">
              {chosen.map(({ p: c }) => (
                <li key={c.id}>{c.label}</li>
              ))}
            </ul>
            <Button variant="primary" className="h-12" disabled={listing} onClick={onList}>
              <ShoppingBasket />
              {t('sort.list')}
            </Button>
            <Button variant="ghost" className="h-11" onClick={() => dialog.current?.close()}>
              {t('sort.back')}
            </Button>
          </div>
        )}
        {done.length > 0 && (
          <Button variant="ghost" className="h-11 self-center" disabled={!!leaving} onClick={undo}>
            <Undo2 />
            {t('sort.undo', { dish: done.at(-1)?.p.label ?? '' })}
          </Button>
        )}
      </div>
    </dialog>
  );
}
