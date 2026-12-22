import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarPlus } from 'lucide-react';
import { useToast } from '@/components/ui/toast';
import { errorText, useLang, useT } from '@/i18n';
import { api, type Week } from '@/lib/api';
import { addDays } from '@/lib/utils';
import { shortDate } from '@/pages/week/shared';
import { DropdownMenuItem, DropdownMenuLabel } from './ui/dropdown-menu';

export type WeekDish = { name: string } & ({ recipe_id: number } | { component_ids: number[] });

/** R-PLACE-07: « Add to my week »: one item per week, the one to plan first, then the one going on and the next one.
 * The dish waits in « À placer »; a dish already in the week is refused by the API. */
export function AddToWeekItems({ dish }: { dish: WeekDish }) {
  const t = useT();
  const lang = useLang();
  const qc = useQueryClient();
  const toast = useToast();
  const current = useQuery({
    queryKey: ['current-week'],
    queryFn: () => api.get<{ start_date: string; today: string }>('/weeks/current'),
  });
  const add = useMutation({
    mutationFn: async (start: string) => {
      const week = await api.post<Week>(`/weeks/by-date/${start}`);
      const body =
        'recipe_id' in dish ? { recipe_id: dish.recipe_id } : { component_ids: dish.component_ids };
      await api.post(`/weeks/${week.id}/proposals`, { ...body, once: true });
    },
    onSuccess: (_, start) => {
      toast(t('week.added', { dish: dish.name, date: shortDate(start, lang) }));
      qc.invalidateQueries({ queryKey: ['week'] });
    },
    onError: (e: Error) => toast(errorText(lang, e), { tone: 'error' }),
  });
  const start = current.data?.start_date;
  if (!start || !current.data) return null;
  const weeks = [
    { start, key: 'week.toPlan' },
    ...(current.data.today < start ? [{ start: addDays(start, -7), key: 'week.goingOn' }] : []),
    { start: addDays(start, 7), key: 'week.following' },
  ];
  return (
    <>
      <DropdownMenuLabel>{t('week.addTo')}</DropdownMenuLabel>
      {weeks.map((w) => (
        <DropdownMenuItem key={w.start} onSelect={() => add.mutate(w.start)}>
          <CalendarPlus aria-hidden="true" />
          {t('week.ofDate', { date: shortDate(w.start, lang) })}
          <span className="ml-auto pl-4 text-xs text-muted">{t(w.key)}</span>
        </DropdownMenuItem>
      ))}
    </>
  );
}
