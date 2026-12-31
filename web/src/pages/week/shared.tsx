import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useToast } from '@/components/ui/toast';
import { errorText, useLang, useT } from '@/i18n';
import { api, type Proposal, type Slot, type Week } from '@/lib/api';
import { parseIsoDate } from '@/lib/utils';

export type SlotPatch = Partial<Omit<Slot, 'guests' | 'fixed'>> & {
  guests?: number | null;
  /** R-WEEK-10: '' = free this week, null = back to the typical week. */
  fixed?: string | null;
};

export const dateLocale = (lang: string) => (lang === 'en' ? 'en-GB' : 'fr-FR');

/** « Jeu. 31 soir »: the meal a dish is planned for. */
export function mealLabel(slot: Pick<Slot, 'day' | 'meal'>, lang: string, t: (k: string) => string): string {
  const d = parseIsoDate(slot.day);
  const day = d.toLocaleDateString(dateLocale(lang), { weekday: 'short' });
  return `${day.charAt(0).toUpperCase()}${day.slice(1)} ${d.getDate()} ${t(`meal.${slot.meal}`).toLowerCase()}`;
}

/** « Mardi soir »: a day and a meal, for the line above the title. */
export function dayMeal(slot: Pick<Slot, 'day' | 'meal'>, lang: string, t: (k: string) => string): string {
  const day = parseIsoDate(slot.day).toLocaleDateString(dateLocale(lang), { weekday: 'long' });
  return `${day.charAt(0).toUpperCase()}${day.slice(1)} ${t(`meal.${slot.meal}`).toLowerCase()}`;
}

export function shortDate(iso: string, lang: string): string {
  return parseIsoDate(iso).toLocaleDateString(dateLocale(lang), { day: 'numeric', month: 'short' });
}

/** Seconds since an ISO date (UTC from the API), refreshed every second. */
export function useElapsed(iso: string | null | undefined): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  return iso ? Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000)) : 0;
}

/** « 1 min 05 s », seconds alone under a minute. */
export function duration(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return m ? `${m} min ${String(s).padStart(2, '0')} s` : `${s} s`;
}

/** One change of the week through the API; its answer, the new week, replaces the shown one. */
function useWeekMutation<A, R extends Week = Week>(
  start: string,
  fn: (a: A) => Promise<R>,
  after?: (w: R, a: A) => void,
) {
  const lang = useLang();
  const qc = useQueryClient();
  const toast = useToast();
  return useMutation({
    mutationFn: fn,
    onSuccess: (w: R, a: A) => {
      qc.setQueryData(['week', start], w);
      after?.(w, a);
    },
    onError: (e: Error) => toast(errorText(lang, e), { tone: 'error' }),
  });
}

/** Every change of the week goes through the API at once (autosave). */
export function useWeekActions(week: Week, start: string) {
  const t = useT();
  const lang = useLang();
  const qc = useQueryClient();
  const toast = useToast();
  const base = `/weeks/${week.id}`;
  const onError = (e: Error) => toast(errorText(lang, e), { tone: 'error' });
  const patchSlot = useWeekMutation(start, ({ id, data }: { id: number; data: SlotPatch }) =>
    api.patch<Week>(`${base}/slots/${id}`, data),
  );
  const setStatus = useWeekMutation(start, ({ id, status }: { id: number; status: Proposal['status'] }) =>
    api.patch<Week>(`${base}/proposals/${id}`, { status }),
  );
  const select = useWeekMutation(
    start,
    (p: Proposal) => api.post<Week & { placed: boolean }>(`${base}/proposals/${p.id}/select`),
    (w, p) => {
      if (!w.placed) toast(t('wk.notPlaced', { dish: p.label }));
    },
  );
  const other = useWeekMutation(start, (p: Proposal) => api.post<Week>(`${base}/proposals/${p.id}/other`));
  const clear = useWeekMutation(
    start,
    () => api.del<Week & { removed: number }>(`${base}/proposals`),
    (w) => toast(t('wk.cleared', { n: w.removed })),
  );
  // R-WEEK-11: a clean sheet.
  const clearWeek = useWeekMutation(
    start,
    () => api.post<Week & { removed: number }>(`${base}/clear`),
    (w) => toast(t(w.removed ? 'week.wasCleared' : 'week.nothingToClear')),
  );
  const place = useWeekMutation(start, () => api.post<Week>(`${base}/place`));
  const loadTypical = useWeekMutation(
    start,
    () => api.post<Week>(`${base}/typical`),
    () => toast(t('week.typicalLoaded')),
  );
  // R-PLACE-06: the best days for the dishes of the week, or (with their former meals) back to what they were.
  const arrange = useWeekMutation(
    start,
    (meals: Record<string, number> | undefined) =>
      api.post<
        Week & {
          moved: number;
          before: Record<string, number>;
          remarks: { before: number; after: number };
        }
      >(`${base}/arrange`, { meals }),
    (w, undone) => {
      if (undone) return;
      if (w.moved === 0) toast(t('wk.arrangedNone'));
      else
        toast(t('wk.arranged', { n: w.moved, before: w.remarks.before, after: w.remarks.after }), {
          action: { label: t('how.week.undo'), run: () => arrange.mutate(w.before) },
        });
    },
  );
  const patchWeek = useWeekMutation(start, (data: { guests: number | null }) => api.patch<Week>(base, data));
  const addRecipe = useWeekMutation(start, ({ recipeId }: { recipeId: number; slotId?: number }) =>
    api.post<Week>(`${base}/proposals`, { recipe_id: recipeId }),
  );
  // R-PLATE-01: the components of a plate, changed where it is placed.
  const changePlate = useWeekMutation(start, ({ id, ids }: { id: number; ids: number[] }) =>
    api.put<Week>(`${base}/proposals/${id}/components`, { component_ids: ids }),
  );
  const addPlate = useWeekMutation(start, (ids: number[]) =>
    api.post<Week>(`${base}/proposals`, { component_ids: ids }),
  );
  const run = useMutation({
    // Without a meal: every free meal. With one: this meal only, the others stay (R-MENU-01).
    mutationFn: (meal: { slot_id?: number; replace_proposal_id?: number; instruction: string } | undefined) =>
      api.post(`${base}/engine`, meal ?? {}),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['week', start] }),
    onError,
  });
  // R-MENU-12
  const review = useMutation({
    mutationFn: () => api.post<{ run_id: number }>(`${base}/engine/review`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['week', start] }),
    onError,
  });
  const cancel = useMutation({
    mutationFn: () => api.post(`${base}/engine/cancel`),
    // R-ENG-03: over on the screen at once, without waiting for the server nor for the AI.
    onMutate: async () => {
      await qc.cancelQueries({ queryKey: ['week', start] });
      qc.setQueryData<Week>(['week', start], (w) =>
        w?.last_run ? { ...w, last_run: { ...w.last_run, status: 'cancelled' } } : w,
      );
    },
    onSuccess: () => toast(t('wk.cancelled')),
    onError,
    onSettled: () => qc.invalidateQueries({ queryKey: ['week', start] }),
  });
  return {
    patchSlot,
    setStatus,
    select,
    other,
    clear,
    place,
    loadTypical,
    clearWeek,
    patchWeek,
    arrange,
    addRecipe,
    addPlate,
    changePlate,
    run,
    review,
    cancel,
  };
}

export type WeekActions = ReturnType<typeof useWeekActions>;
