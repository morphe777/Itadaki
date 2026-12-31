import { useSearch } from '@tanstack/react-router';
import { X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Segments } from '@/components/Segments';
import { Button } from '@/components/ui/button';
import { PageTitle } from '@/components/ui/heading';
import { useToast } from '@/components/ui/toast';
import { useLang, useT } from '@/i18n';
import type { Week } from '@/lib/api';
import { useReadWeek, useTwoWeeks, type Which } from '@/lib/hooks';
import { cn, parseIsoDate } from '@/lib/utils';
import { EngineCard } from '../week/Side';
import { dateLocale, dayMeal, shortDate, useWeekActions } from '../week/shared';
import { rowProposal } from '../week/stats';
import { MealSheet } from './MealSheet';
import { type MealView, mealsOf } from './meals';

/** R-VIEW-02, « Cuisine »: the menu of the week, gone through and changed together: a tap on a meal opens what can be
 * done with it. */
export function KitchenWeek() {
  const t = useT();
  const lang = useLang();
  const { start } = useSearch({ strict: false }) as { start?: string };
  const { now, next, current } = useTwoWeeks();
  const [which, setWhich] = useState<Which | ''>(start ? '' : 'now');
  const shown = which === 'now' ? now : which === 'next' ? next : start;
  const week = useReadWeek(shown);
  const [open, setOpen] = useState<number | null>(null);
  if (!shown || !current) return <p className="text-muted">{t('common.loading')}</p>;
  const meals = week.data ? mealsOf(week.data) : [];
  const opened = meals.find((m) => m.slot.id === open);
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
      {week.data && <Asked key={shown} week={week.data} start={shown} />}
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
                      <Cell meal={at(meal)} week={week.data} onOpen={setOpen} />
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
      {opened && week.data && (
        <MealSheet
          key={opened.slot.id}
          ai
          week={week.data}
          start={shown}
          meal={opened}
          onClose={() => setOpen(null)}
        />
      )}
    </div>
  );
}

/** What the AI is doing, asked here or elsewhere, and how it ended. */
function Asked({ week, start }: { week: Week; start: string }) {
  const t = useT();
  const toast = useToast();
  const a = useWeekActions(week, start);
  const run = week.last_run;
  const status = run?.status;
  const before = useRef(status);
  const [seen, setSeen] = useState(status === 'failed' ? run?.id : undefined); // an old failure is not news
  useEffect(() => {
    if (before.current === 'running' && status === 'done') toast(t('meal.found'));
    before.current = status;
  }, [status, toast, t]);
  if (run?.status === 'running') return <EngineCard run={run} onCancel={() => a.cancel.mutate()} />;
  if (run?.status !== 'failed' || seen === run.id) return null;
  return (
    <div
      role="alert"
      className="flex items-center gap-3 rounded-2xl bg-danger-soft px-4 py-2 text-[16px] leading-6"
    >
      <p className="min-w-0 flex-1">
        <b>{t('wk.failed')}</b> {run.error}
      </p>
      <Button
        variant="ghost"
        className="size-[44px]! px-0!"
        aria-label={t('common.close')}
        onClick={() => setSeen(run.id)}
      >
        <X />
      </Button>
    </div>
  );
}

function Cell({ meal, week, onOpen }: { meal?: MealView; week?: Week; onOpen: (slot: number) => void }) {
  const t = useT();
  const lang = useLang();
  const box = 'flex min-h-18 w-full items-center px-4 py-2 text-left text-[20px] leading-6 break-words';
  if (!meal || !week) return <span className={cn(box, 'text-subtle')}>—</span>;
  const waiting = rowProposal(meal.slot, week.proposals);
  const said =
    meal.kind === 'work'
      ? `${t('work.title')}${meal.label ? ` : ${meal.label}` : ''}`
      : meal.label || waiting?.label || t('today.nothing');
  return (
    <button
      type="button"
      aria-label={`${dayMeal(meal.slot, lang, t)} : ${said}${waiting ? `, ${t('meal.waiting')}` : ''}`}
      className={cn(
        box,
        'hover:bg-primary-softer focus-visible:-outline-offset-2',
        meal.cooks ? 'font-semibold' : 'text-[17px] text-muted',
      )}
      onClick={() => onOpen(meal.slot.id)}
    >
      <span className="min-w-0">
        <span className={cn('line-clamp-2', waiting && 'text-foreground')}>{said}</span>
        {waiting && <span className="text-[14px] leading-5 text-primary">{t('meal.waiting')}</span>}
      </span>
    </button>
  );
}
