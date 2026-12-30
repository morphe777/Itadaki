import type { CurrentWeek, Proposal, Slot, Week } from '@/lib/api';

/** What a meal is, for the pages that only show the menu. */
export interface MealView {
  slot: Slot;
  proposal?: Proposal;
  /** work: nobody at home, a lunch taken away; free: nothing chosen yet. */
  kind: 'dish' | 'fixed' | 'off' | 'work' | 'free';
  label: string;
  photo: string;
  minutes: number | null;
  /** It has something to cook: the kitchen can open it. */
  cooks: boolean;
}

export function mealsOf(week: Week): MealView[] {
  const dish = (s: Slot) => week.proposals.find((p) => p.id === s.proposal_id);
  const name = (s: Slot | undefined) => (s ? (dish(s)?.label ?? s.fixed) : '');
  return week.slots.flatMap((slot): MealView[] => {
    const one = { slot, photo: slot.photo_url, minutes: null, cooks: false };
    if (!slot.covered) {
      if (!slot.lunchboxes) return [];
      const evening = week.slots.find((s) => s.id === slot.lunchbox_from);
      return [{ ...one, kind: 'work', label: name(evening), photo: evening?.photo_url ?? '' }];
    }
    if (slot.off_track) return [{ ...one, kind: 'off', label: slot.off_track }];
    const proposal = dish(slot);
    if (proposal)
      return [
        { ...one, kind: 'dish', proposal, label: proposal.label, minutes: proposal.minutes, cooks: true },
      ];
    if (slot.fixed) return [{ ...one, kind: 'fixed', label: slot.fixed, cooks: !!slot.fixed_recipe_id }];
    return [{ ...one, kind: 'free', label: '' }];
  });
}

export const isPast = (slot: Pick<Slot, 'day' | 'meal'>, now: Pick<CurrentWeek, 'today' | 'meal'>) =>
  slot.day < now.today || (slot.day === now.today && slot.meal === 'lunch' && now.meal === 'dinner');

/** The meal of the moment: the next one of today with something to cook, else the next one of all. */
export function nextMeal(meals: MealView[], now: Pick<CurrentWeek, 'today' | 'meal'>): MealView | undefined {
  const coming = meals.filter((m) => m.cooks && !isPast(m.slot, now));
  return coming[0];
}
