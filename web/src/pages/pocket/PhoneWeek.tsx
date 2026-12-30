import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useSearch } from '@tanstack/react-router';
import { Briefcase, ChevronRight, CookingPot, ListChecks, Plus } from 'lucide-react';
import { useState } from 'react';
import { Thumb } from '@/components/RecipePhoto';
import { Segments } from '@/components/Segments';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/card';
import { PageTitle } from '@/components/ui/heading';
import { useToast } from '@/components/ui/toast';
import { errorText, useLang, useT } from '@/i18n';
import { api, type CurrentWeek, type ShoppingList, type Week } from '@/lib/api';
import { useReadWeek, useTwoWeeks } from '@/lib/hooks';
import { cn, parseIsoDate } from '@/lib/utils';
import { SortProposals } from '../week/Sort';
import { dateLocale, dayMeal, shortDate, useWeekActions } from '../week/shared';
import { toSort } from '../week/stats';
import { MealSheet } from './MealSheet';
import { isPast, type MealView, mealsOf } from './meals';

/** « Ce soir, mercredi 30 »: a meal of today by its moment, the others by their day. */
export function useWhen(current: CurrentWeek) {
  const t = useT();
  const lang = useLang();
  return ({ day, meal }: { day: string; meal: 'lunch' | 'dinner' }) => {
    if (day !== current.today) return dayMeal({ day, meal }, lang, t);
    const name = parseIsoDate(day).toLocaleDateString(dateLocale(lang), { weekday: 'long', day: 'numeric' });
    return t(`today.${meal}`, { day: name });
  };
}

/** « Itinérant »: the menu as a list, from the meal to come; the next week, to be sorted with the thumb. */
export function PhoneWeek() {
  const t = useT();
  const lang = useLang();
  const navigate = useNavigate();
  const { start } = useSearch({ strict: false }) as { start?: string };
  const { now, next, current } = useTwoWeeks();
  const shown = start ?? now;
  const week = useReadWeek(shown);
  // Counted only when that week is already the one to plan: a week is not opened for its number alone.
  const later = useReadWeek(next, !!current && current.start_date !== current.going_on);
  const waiting = toSort(later.data?.proposals ?? []).length;
  if (!current || !shown || !now) return <p className="text-muted">{t('common.loading')}</p>;
  return (
    <div className="flex flex-col gap-3">
      <PageTitle className="pr-14 text-[30px] leading-[48px]">
        {shown === now || shown === next ? t('nav.week') : t('wk.title', { date: shortDate(shown, lang) })}
      </PageTitle>
      <Segments
        label={t('nav.week')}
        value={shown === now ? 'now' : shown === next ? 'next' : ''}
        onChange={(k) => navigate({ to: '/', search: k === 'next' ? { start: next } : {}, replace: true })}
        options={[
          { key: 'now', label: t('two.now') },
          { key: 'next', label: waiting ? t('two.nextToSort', { n: waiting }) : t('two.next') },
        ]}
      />
      {week.data ? (
        <Menu key={shown} week={week.data} start={shown} current={current} />
      ) : (
        <p className="text-muted">{t(week.error ? 'net.notKept' : 'common.loading')}</p>
      )}
    </div>
  );
}

function Menu({ week: w, start, current }: { week: Week; start: string; current: CurrentWeek }) {
  const t = useT();
  const when = useWhen(current);
  const [open, setOpen] = useState<number | null>(null);
  const [sorting, setSorting] = useState(false);
  const [past, setPast] = useState(false);
  const meals = mealsOf(w);
  const gone = meals.filter((m) => isPast(m.slot, current));
  const coming = meals.filter((m) => !isPast(m.slot, current));
  // The first page answers « what do we eat? »: the meal to come, apart from the others.
  const first =
    start === current.going_on ? coming.find((m) => m.kind !== 'free' && m.kind !== 'work') : undefined;
  const waiting = toSort(w.proposals).length;
  const opened = meals.find((m) => m.slot.id === open);
  return (
    <>
      {waiting > 0 && (
        <Button
          variant="primary"
          className="h-13! w-full text-[17px]!"
          onClick={() => setSorting(true)}
          data-testid="sort-open"
        >
          <ListChecks />
          {t('two.sort', { n: waiting })}
        </Button>
      )}
      {first && (
        <section
          aria-label={when(first.slot)}
          data-testid="next-meal"
          className="overflow-hidden rounded-[20px] bg-espresso text-espresso-foreground"
        >
          {first.photo && <img src={first.photo} alt="" className="h-40 w-full object-cover" />}
          <div className="p-4">
            <p className="text-[14px] text-bar-foreground">{when(first.slot)}</p>
            <h2 className="mt-1 font-display text-[26px] leading-[1.15] font-extrabold tracking-[-0.02em] break-words">
              {first.label}
            </h2>
            <p className="mt-1 text-[15px] text-bar-foreground">
              {[
                first.minutes && t('recipes.minutes', { n: first.minutes }),
                first.kind !== 'off' && t('today.people', { n: first.slot.guests }),
              ]
                .filter(Boolean)
                .join(' · ')}
            </p>
            <div className="mt-3.5 flex gap-2.5">
              {first.cooks && (
                <Link
                  to="/cuisine"
                  search={{ week: w.id, slot: first.slot.id }}
                  className="flex h-13 flex-1 items-center justify-center gap-2 rounded-[14px] bg-primary text-[17px] font-bold text-primary-foreground"
                >
                  <CookingPot className="size-5" aria-hidden="true" />
                  {t('today.cook')}
                </Link>
              )}
              <button
                type="button"
                className="h-13 flex-1 rounded-[14px] border border-white/35 text-[17px] font-semibold"
                onClick={() => setOpen(first.slot.id)}
              >
                {t('today.change')}
              </button>
            </div>
          </div>
        </section>
      )}
      <Days meals={coming.filter((m) => m !== first)} onOpen={setOpen} />
      {meals.length === 0 && <EmptyState>{t('two.noMeal')}</EmptyState>}
      {gone.length > 0 && (
        <>
          <Button variant="ghost" className="self-start" aria-expanded={past} onClick={() => setPast(!past)}>
            {t(past ? 'two.hidePast' : 'two.past', { n: gone.length })}
          </Button>
          {past && <Days meals={gone} onOpen={setOpen} />}
        </>
      )}
      {opened && <MealSheet week={w} start={start} meal={opened} onClose={() => setOpen(null)} />}
      {sorting && <Sorting week={w} start={start} onClose={() => setSorting(false)} />}
    </>
  );
}

function Days({ meals, onOpen }: { meals: MealView[]; onOpen: (slot: number) => void }) {
  const lang = useLang();
  const days = [...new Set(meals.map((m) => m.slot.day))];
  return (
    <div className="flex flex-col">
      {days.map((day) => {
        const d = parseIsoDate(day);
        const short = d.toLocaleDateString(dateLocale(lang), { weekday: 'short' }).replace('.', '');
        return (
          <section
            key={day}
            aria-label={d.toLocaleDateString(dateLocale(lang), { weekday: 'long', day: 'numeric' })}
            className="flex gap-3 border-t border-border py-1"
          >
            <div
              className={cn('w-9 shrink-0 pt-3 text-center', [0, 6].includes(d.getDay()) && 'text-primary')}
            >
              <div className="text-[13px] leading-4 font-semibold first-letter:uppercase">{short}</div>
              <div className="font-display text-[22px] leading-6 font-extrabold">{d.getDate()}</div>
            </div>
            <div className="min-w-0 flex-1">
              {meals
                .filter((m) => m.slot.day === day)
                .map((m) => (
                  <Row key={m.slot.id} meal={m} onOpen={() => onOpen(m.slot.id)} />
                ))}
            </div>
          </section>
        );
      })}
    </div>
  );
}

function Row({ meal: m, onOpen }: { meal: MealView; onOpen: () => void }) {
  const t = useT();
  const about = {
    dish: t('today.people', { n: m.slot.guests }),
    fixed: t('today.people', { n: m.slot.guests }),
    off: t('today.off'),
    work: t('work.menu', { n: m.slot.lunchboxes }),
    free: m.slot.guests > 0 && t('today.people', { n: m.slot.guests }),
  }[m.kind];
  return (
    <button
      type="button"
      className="flex min-h-16 w-full items-center gap-3 py-1.5 text-left"
      onClick={onOpen}
    >
      <Thumb
        url={m.photo}
        className="size-13 rounded-xl"
        icon={m.kind === 'work' ? Briefcase : m.kind === 'free' ? Plus : undefined}
      />
      <span className="flex min-w-0 flex-1 flex-col">
        <span
          className={cn(
            'line-clamp-2 text-[17px] leading-[22px] font-semibold break-words',
            !m.label && 'font-normal text-muted',
          )}
        >
          {m.label || t(m.kind === 'work' ? 'today.eveningToChoose' : 'today.nothing')}
        </span>
        <span className="text-[14px] leading-5 text-muted">
          {[t(`meal.${m.slot.meal}`), about, m.slot.event].filter(Boolean).join(' · ')}
        </span>
      </span>
      <ChevronRight className="size-5 shrink-0 text-subtle" aria-hidden="true" />
    </button>
  );
}

/** R-PROP-06, from the phone: sorted with the thumb, then the list is made. */
function Sorting({ week: w, start, onClose }: { week: Week; start: string; onClose: () => void }) {
  const t = useT();
  const lang = useLang();
  const toast = useToast();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const a = useWeekActions(w, start);
  const list = useMutation({
    mutationFn: () => api.post<ShoppingList>(`/weeks/${w.id}/shopping`),
    onSuccess: (l) => {
      qc.setQueryData(['shopping', w.id], l);
      toast(t('shopping.generated', { count: l.items.length }));
      navigate({ to: '/courses', search: { start } });
    },
    onError: (e: Error) => toast(errorText(lang, e), { tone: 'error' }),
  });
  return (
    <SortProposals
      week={w}
      onMove={(p, move) =>
        move === 'select'
          ? a.select.mutateAsync(p)
          : move === 'other'
            ? a.other.mutateAsync(p)
            : a.setStatus.mutateAsync({ id: p.id, status: 'rejected' })
      }
      onUndo={(p) => a.setStatus.mutateAsync({ id: p.id, status: 'proposed' })}
      onList={() => list.mutate()}
      listing={list.isPending}
      onClose={onClose}
    />
  );
}
