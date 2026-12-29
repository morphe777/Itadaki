// Pure computations of the Week page (spec « Refonte page Semaine »), tested in e2e/unit. No import alias here: the
// test runner loads this file as is.

export interface SlotLike {
  position: number;
  covered: boolean;
  fixed: string;
  proposal_id: number | null;
  off_track: string;
  country: string;
}

export interface ProposalLike {
  id: number;
  status: 'proposed' | 'kept' | 'rejected';
  planned_position: number | null;
  recipe_status: string | null;
  source: string;
}

/** A meal is filled when a dish, a fixed meal or a meal outside tracking is on it. */
export const filled = (s: SlotLike) => s.covered && !!(s.fixed || s.proposal_id || s.off_track);
/** A free meal: covered, nothing on it. */
export const free = (s: SlotLike) => s.covered && !s.fixed && !s.proposal_id && !s.off_track;

/** « Semaine prête à »: filled meals over covered meals (fixed ones count on both sides). */
export function readiness(slots: SlotLike[]): { done: number; total: number; percent: number } {
  const total = slots.filter((s) => s.covered).length;
  const done = slots.filter(filled).length;
  return { done, total, percent: total ? Math.round((done / total) * 100) : 100 };
}

/** The three colors of the counter: red under 50 %, orange up to 99 %, green at 100 %. */
export function tone(percent: number): 'danger' | 'primary' | 'success' {
  return percent >= 100 ? 'success' : percent >= 50 ? 'primary' : 'danger';
}

/** The pending proposal shown in a free meal: the first one planned there by the engine. */
export function rowProposal<P extends ProposalLike>(slot: SlotLike, proposals: P[]): P | undefined {
  if (!free(slot)) return undefined;
  return proposals.find((p) => p.status === 'proposed' && p.planned_position === slot.position);
}

/** « Tour du monde »: placed dishes and fixed meals per country, most frequent first, unknown ("") last. */
export function countries(slots: SlotLike[]): { code: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const s of slots) {
    if (s.covered && (s.proposal_id || s.fixed)) counts.set(s.country, (counts.get(s.country) ?? 0) + 1);
  }
  return [...counts.entries()]
    .map(([code, count]) => ({ code, count }))
    .sort((a, b) =>
      (a.code === '') !== (b.code === '')
        ? a.code === ''
          ? 1
          : -1
        : b.count - a.count || a.code.localeCompare(b.code),
    );
}

/** A server before 0.7, still running behind this page, sends plain sentences. */
export function remarkOf<R extends { text: string }>(r: R | string) {
  return typeof r === 'string' ? { position: null, short: '', text: r, detail: r } : r;
}

/** « Découvertes »: placed recipes nobody rated yet. */
export function discoveries(slots: SlotLike[], proposals: ProposalLike[]): number {
  const placed = new Set(slots.map((s) => s.proposal_id).filter((x) => x !== null));
  return proposals.filter((p) => placed.has(p.id) && p.recipe_status === 'discovery').length;
}

/** Carousel: page shown (0-based) from the scroll position, and the « 1–4 sur 16 » range. */
export function carouselPage(scrollLeft: number, pageWidth: number): number {
  return pageWidth > 0 ? Math.round(scrollLeft / pageWidth) : 0;
}

/** R-WEEK-09: the guests shown for the whole week: the highest number of its meals at home, and whether they differ. */
export function weekGuests(slots: { covered: boolean; guests: number; guests_auto: boolean }[]): {
  value: number;
  varies: boolean;
  auto: boolean;
} {
  const home = slots.filter((s) => s.covered);
  const counts = home.map((s) => s.guests);
  return {
    value: Math.max(0, ...counts),
    varies: new Set(counts).size > 1,
    auto: slots.every((s) => s.guests_auto),
  };
}

/** R-PROP-06: what waits for a choice, in the order of the meals; what has no meal comes last. */
export const toSort = <P extends ProposalLike>(proposals: P[]): P[] =>
  proposals
    .filter((p) => p.status === 'proposed')
    .sort((a, b) => (a.planned_position ?? 99) - (b.planned_position ?? 99) || a.id - b.id);

export type Move = 'select' | 'reject' | 'other';
const SWIPE = 90; // px

/** Where the finger went: right, left, up; null = not far enough, or down. */
export function moveOf(x: number, y: number): Move | null {
  if (Math.abs(x) >= Math.abs(y)) return x >= SWIPE ? 'select' : x <= -SWIPE ? 'reject' : null;
  return y <= -SWIPE ? 'other' : null;
}
