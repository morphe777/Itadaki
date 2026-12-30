import { useQuery } from '@tanstack/react-query';
import { Link, useSearch } from '@tanstack/react-router';
import { Briefcase, ChevronRight, CookingPot, Minus, Plus, UtensilsCrossed } from 'lucide-react';
import { Thumb } from '@/components/RecipePhoto';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/card';
import { PageTitle, SectionTitle } from '@/components/ui/heading';
import { useT } from '@/i18n';
import { api, type CurrentWeek, type Week } from '@/lib/api';
import { useReadWeek, useTwoWeeks } from '@/lib/hooks';
import { formatQty } from '@/lib/utils';
import type { Kitchen } from '../Kitchen';
import { useWeekActions } from '../week/shared';
import { KitchenWeek } from './KitchenWeek';
import { isPast, mealsOf, nextMeal } from './meals';
import { NoneLeft } from './Out';
import { useWhen } from './PhoneWeek';

/** « Cuisine »: what is cooked now, and what it takes, readable from the hob. */
export function TodayPage() {
  const t = useT();
  const { start } = useSearch({ strict: false }) as { start?: string };
  const { now, current } = useTwoWeeks();
  const week = useReadWeek(now);
  if (start) return <KitchenWeek />; // a week asked for by its address
  if (!week.data || !current || !now)
    return <p className="text-muted">{t(week.error ? 'net.notKept' : 'common.loading')}</p>;
  return <Today week={week.data} start={now} current={current} />;
}

function Today({ week, start, current }: { week: Week; start: string; current: CurrentWeek }) {
  const t = useT();
  const when = useWhen(current);
  const a = useWeekActions(week, start);
  const meals = mealsOf(week);
  const m = nextMeal(meals, current);
  const slot = m?.slot;
  const kitchen = useQuery({
    queryKey: ['kitchen', week.id, slot?.id, slot?.guests, slot?.proposal_id],
    queryFn: () => api.get<Kitchen>(`/weeks/${week.id}/slots/${slot?.id}/kitchen`),
    enabled: !!slot,
    placeholderData: (before) => before,
  });
  const others = meals.filter((x) => x !== m && x.slot.day === current.today && !isPast(x.slot, current));
  // R-LEFT-02: the lunches of tomorrow that this dinner feeds.
  const boxes = week.slots.find((s) => s.lunchboxes > 0 && s.lunchbox_from === slot?.id);
  if (!m || !slot)
    return (
      <div className="flex flex-col gap-4">
        <PageTitle className="pr-14 text-[42px] leading-[52px]">{t('nav.today')}</PageTitle>
        <EmptyState icon={<CookingPot />}>{t('today.none')}</EmptyState>
      </div>
    );
  const sections = kitchen.data?.sections ?? [];
  const guests = (n: number) => a.patchSlot.mutate({ id: slot.id, data: { guests: n } });
  return (
    <div className="grid gap-6 pb-2 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
      <section
        aria-label={when(slot)}
        data-testid="today"
        className="flex flex-col gap-4 rounded-[24px] bg-primary-soft p-7"
      >
        <p className="text-[20px] leading-7 text-primary-active max-lg:pr-12">{when(slot)}</p>
        <h1 className="font-display text-[46px] leading-[1.04] font-extrabold tracking-[-0.02em] break-words xl:text-[54px]">
          {m.label}
        </h1>
        {(m.minutes || m.proposal?.effort) && (
          <p className="text-[20px] leading-7">
            {[
              m.minutes && t('recipes.minutes', { n: m.minutes }),
              m.proposal?.effort && t(`effort.${m.proposal.effort}`),
            ]
              .filter(Boolean)
              .join(' · ')}
          </p>
        )}
        {m.photo && <img src={m.photo} alt="" className="max-h-64 w-full rounded-[18px] object-cover" />}
        <div className="flex items-center gap-4">
          <span className="text-[20px] font-semibold">{t('cook.guests')}</span>
          <Button
            className="size-14! rounded-full px-0! [&_svg]:size-6!"
            aria-label={t('cook.fewer')}
            disabled={slot.guests <= 1 || a.patchSlot.isPending}
            onClick={() => guests(slot.guests - 1)}
          >
            <Minus />
          </Button>
          <span className="w-10 text-center text-[32px] font-bold tabular" data-testid="today-guests">
            {slot.guests}
          </span>
          <Button
            className="size-14! rounded-full px-0! [&_svg]:size-6!"
            aria-label={t('cook.more')}
            disabled={a.patchSlot.isPending}
            onClick={() => guests(slot.guests + 1)}
          >
            <Plus />
          </Button>
        </div>
        <Link
          to="/cuisine"
          search={{ week: week.id, slot: slot.id }}
          className="flex h-20 items-center justify-center gap-3.5 rounded-[20px] bg-primary text-[26px] font-bold text-primary-foreground shadow-sm active:bg-primary-active"
        >
          <CookingPot className="size-8" aria-hidden="true" />
          {t('today.start')}
        </Link>
        {boxes && (
          <p className="flex items-center gap-3.5 rounded-[18px] bg-surface p-4 text-[18px] leading-6">
            <Briefcase className="size-7 shrink-0 text-primary" aria-hidden="true" />
            <span>
              <b>{t('today.boxes', { n: boxes.lunchboxes })}</b>
              <br />
              {t('today.boxesHint')}
            </span>
          </p>
        )}
      </section>
      <section className="min-w-0 lg:pt-2 lg:pr-12">
        <SectionTitle>{t('today.ingredients', { n: kitchen.data?.guests ?? slot.guests })}</SectionTitle>
        {sections.map((s) => (
          <div key={s.title} className="mt-3">
            {sections.length > 1 && <h3 className="pt-1 text-[18px] font-bold">{s.title}</h3>}
            <ul aria-label={s.title || t('recipes.ingredients')}>
              {s.ingredients.map((i) => (
                <li
                  key={`${i.name}-${i.detail}`}
                  className="flex min-h-15 items-center gap-4 border-b border-border py-1.5 text-[20px] leading-7"
                >
                  <b className="min-w-24 shrink-0 text-right whitespace-nowrap tabular">
                    {i.quantity === null ? '' : `${formatQty(i.quantity)} ${i.unit}`}
                  </b>
                  <span className="min-w-0 flex-1 break-words">
                    {i.name}
                    {i.detail && <span className="text-muted">, {i.detail}</span>}
                  </span>
                  <NoneLeft key={i.name} name={i.name} />
                </li>
              ))}
            </ul>
          </div>
        ))}
        {others.length > 0 && (
          <div className="mt-6">
            <h2 className="text-[18px] font-bold">{t('today.also')}</h2>
            {others.map((x) => {
              const what = (
                <>
                  <Thumb
                    url={x.photo}
                    className="size-14 rounded-xl"
                    icon={x.cooks ? undefined : UtensilsCrossed}
                  />
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="text-[16px] text-muted">{t(`meal.${x.slot.meal}`)}</span>
                    <span className="text-[20px] font-semibold break-words">
                      {x.label || t('today.nothing')}
                    </span>
                  </span>
                </>
              );
              return x.cooks ? (
                <Link
                  key={x.slot.id}
                  to="/cuisine"
                  search={{ week: week.id, slot: x.slot.id }}
                  className="flex min-h-18 items-center gap-4 py-2"
                >
                  {what}
                  <ChevronRight className="size-6 text-subtle" aria-hidden="true" />
                </Link>
              ) : (
                <div key={x.slot.id} className="flex min-h-18 items-center gap-4 py-2">
                  {what}
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
