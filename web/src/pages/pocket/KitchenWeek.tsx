import { Link, useSearch } from '@tanstack/react-router';
import { useState } from 'react';
import { Segments } from '@/components/Segments';
import { PageTitle } from '@/components/ui/heading';
import { useLang, useT } from '@/i18n';
import { useReadWeek, useTwoWeeks, type Which } from '@/lib/hooks';
import { cn, parseIsoDate } from '@/lib/utils';
import { dateLocale, shortDate } from '../week/shared';
import { type MealView, mealsOf } from './meals';

/** « Cuisine »: the menu of the week on the fridge: a tap opens the dish. */
export function KitchenWeek() {
  const t = useT();
  const lang = useLang();
  const { start } = useSearch({ strict: false }) as { start?: string };
  const { now, next, current } = useTwoWeeks();
  const [which, setWhich] = useState<Which | ''>(start ? '' : 'now');
  const shown = which === 'now' ? now : which === 'next' ? next : start;
  const week = useReadWeek(shown);
  if (!shown || !current) return <p className="text-muted">{t('common.loading')}</p>;
  const meals = week.data ? mealsOf(week.data) : [];
  const days = [...new Set(week.data?.slots.map((s) => s.day))];
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-x-6 gap-y-3 pr-14">
        <PageTitle className="text-[42px] leading-[52px]">
          {t('wk.title', { date: shortDate(shown, lang) })}
        </PageTitle>
        <Segments<Which | ''>
          className="min-w-80 flex-1"
          label={t('nav.week')}
          value={which}
          onChange={setWhich}
          options={[
            { key: 'now', label: t('two.now') },
            { key: 'next', label: t('two.next') },
          ]}
        />
      </div>
      {week.data ? (
        <table className="w-full table-fixed border-separate border-spacing-0 overflow-hidden rounded-[20px] border border-border bg-surface">
          <thead className="bg-surface-sunken text-left text-[17px] text-band-foreground">
            <tr className="h-[44px]">
              <th className="w-28">
                <span className="sr-only">{t('today.day')}</span>
              </th>
              <th className="px-4 font-bold">{t('meal.lunch')}</th>
              <th className="px-4 font-bold">{t('meal.dinner')}</th>
            </tr>
          </thead>
          <tbody>
            {days.map((day) => {
              const d = parseIsoDate(day);
              const today = day === current.today;
              const at = (meal: 'lunch' | 'dinner') =>
                meals.find((m) => m.slot.day === day && m.slot.meal === meal);
              return (
                <tr
                  key={day}
                  aria-current={today ? 'date' : undefined}
                  className={cn(today && 'bg-primary-soft', day < current.today && 'text-muted')}
                >
                  <th scope="row" className="border-t border-border pl-4 text-left text-[19px] font-normal">
                    <b className="inline-block first-letter:uppercase">
                      {d.toLocaleDateString(dateLocale(lang), { weekday: 'short' })}
                    </b>{' '}
                    {d.getDate()}
                  </th>
                  {(['lunch', 'dinner'] as const).map((meal) => (
                    <td key={meal} className="h-18 border-t border-border p-0">
                      <Cell meal={at(meal)} week={week.data?.id ?? 0} />
                    </td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>
      ) : (
        <p className="text-muted">{t(week.error ? 'net.notKept' : 'common.loading')}</p>
      )}
    </div>
  );
}

function Cell({ meal, week }: { meal?: MealView; week: number }) {
  const t = useT();
  const box = 'flex min-h-18 items-center px-4 py-2 text-[20px] leading-6 break-words';
  if (!meal) return <span className={cn(box, 'text-subtle')}>—</span>;
  if (meal.cooks)
    return (
      <Link to="/cuisine" search={{ week, slot: meal.slot.id }} className={cn(box, 'font-semibold')}>
        <span className="line-clamp-2">{meal.label}</span>
      </Link>
    );
  return (
    <span className={cn(box, 'text-[17px] text-muted')}>
      {meal.kind === 'work'
        ? `${t('work.title')}${meal.label ? ` : ${meal.label}` : ''}`
        : meal.label || t('today.nothing')}
    </span>
  );
}
