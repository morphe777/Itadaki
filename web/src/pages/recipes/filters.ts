// The filters of the lists of dishes, tested in e2e/unit. No import alias here: the test runner loads this file as is.

export interface DishLike {
  status: string;
  country: string;
  tags: string[];
  equipment: string[];
  minutes: number | null;
  effort: string;
}

/** '' = no filter. */
export const NO_FILTER = { status: '', country: '', tag: '', equipment: '', minutes: '', effort: '' };
export type Filters = typeof NO_FILTER;
export const TIMES = [15, 30, 45, 60, 90];
const EFFORT_ORDER = ['simple', 'normal', 'elaborate'];

/** Every filter set must hold. shown: the statuses of the tab when none is asked for (failed ones are never in it).
 * An unknown time or effort does not fit under a limit, as for a meal (R-PLACE-02). */
export function keep(d: DishLike, f: Filters, shown: readonly string[]): boolean {
  return (
    (f.status ? d.status === f.status : shown.includes(d.status)) &&
    (!f.country || d.country === f.country) &&
    (!f.tag || d.tags.includes(f.tag)) &&
    (!f.equipment || d.equipment.includes(f.equipment)) &&
    (!f.minutes || (d.minutes !== null && d.minutes <= Number(f.minutes))) &&
    (!f.effort || (d.effort !== '' && EFFORT_ORDER.indexOf(d.effort) <= EFFORT_ORDER.indexOf(f.effort)))
  );
}
