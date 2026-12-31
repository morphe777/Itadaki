import {
  type Announcements,
  type CollisionDetection,
  DndContext,
  type DragEndEvent,
  DragOverlay,
  type DragStartEvent,
  KeyboardSensor,
  PointerSensor,
  rectIntersection,
  TouchSensor,
  useSensor,
  useSensors,
} from '@dnd-kit/core';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate, useSearch } from '@tanstack/react-router';
import {
  CalendarSync,
  ChevronLeft,
  ChevronRight,
  Info,
  Loader2,
  Plus,
  Printer,
  Sparkles,
  UtensilsCrossed,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/card';
import { Dialog } from '@/components/ui/dialog';
import { PageTitle } from '@/components/ui/heading';
import { Field, Input } from '@/components/ui/input';
import { useToast } from '@/components/ui/toast';
import { Tip } from '@/components/ui/tooltip';
import { errorText, useLang, useT } from '@/i18n';
import { type AppConfig, api, type Proposal, type Recipe, type Slot, type Week } from '@/lib/api';
import { addDays, cn, parseIsoDate } from '@/lib/utils';
import { ProposalsSection } from './week/Carousel';
import { DragPreview, WeekGrid } from './week/Grid';
import { HowItWorks } from './week/HowItWorks';
import { WeekOptions } from './week/Options';
import { PlateDialog } from './week/Plate';
import { Discoveries, EngineCard, EngineSays, FailedCard, ReadyCard, WorldTour } from './week/Side';
import { SortProposals } from './week/Sort';
import { dateLocale, dayMeal, mealLabel, shortDate, useWeekActions } from './week/shared';
import { rowProposal } from './week/stats';

/** The meal under the pointer or the finger receives the dish (read in the page, never from rects measured
 * earlier, which go stale when the table moves); with the keyboard, the meal the dish covers most. */
const collision: CollisionDetection = (args) => {
  const p = args.pointerCoordinates;
  if (!p) return rectIntersection(args);
  const id = document
    .elementsFromPoint(p.x, p.y)
    .map((el) => el.closest('[data-drop]')?.getAttribute('data-drop'))
    .find(Boolean);
  return args.droppableContainers.some((c) => c.id === id && !c.disabled) ? [{ id: id as string }] : [];
};

function useWeekStart(): string | undefined {
  const search = useSearch({ strict: false }) as { start?: string };
  const current = useQuery({
    queryKey: ['current-week'],
    queryFn: () => api.get<{ start_date: string }>('/weeks/current'),
    enabled: !search.start,
  });
  return search.start ?? current.data?.start_date;
}

/** Opening a week creates it from the typical week the first time, then resumes it where it was left.
 * While the engine runs, its state is read again every 2 s (R-ENG-02): a reload picks the follow-up up again. */
export function useWeek(start: string | undefined) {
  return useQuery({
    queryKey: ['week', start],
    queryFn: () => api.post<Week>(`/weeks/by-date/${start}`),
    enabled: !!start,
    refetchInterval: (q) =>
      q.state.data?.last_run?.status === 'running' || q.state.data?.engine_review.status === 'running'
        ? 2000
        : false,
  });
}

export function WeekPage() {
  const start = useWeekStart();
  const week = useWeek(start);
  const config = useQuery({ queryKey: ['config'], queryFn: () => api.get<AppConfig>('/config') });
  const t = useT();
  if (!start || !week.data || !config.data) return <p className="text-muted">{t('common.loading')}</p>;
  return <WeekView week={week.data} start={start} config={config.data} />;
}

function WeekView({ week: w, start, config }: { week: Week; start: string; config: AppConfig }) {
  const t = useT();
  const lang = useLang();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const a = useWeekActions(w, start);
  // Where the dish is held: read when it is dropped (null with the keyboard).
  const pointer = useRef<{ x: number; y: number } | null>(null);
  const [dragged, setDragged] = useState<Proposal | null>(null);
  // R-PLATE-01: the plate being composed for a free meal, or changed where it is placed.
  const [plate, setPlate] = useState<{ slot: Slot } | { proposal: Proposal } | null>(null);
  const savePlate = async (ids: number[]) => {
    if (!plate) return;
    if ('proposal' in plate) {
      await a.changePlate.mutateAsync({ id: plate.proposal.id, ids });
    } else {
      const wk = await a.addPlate.mutateAsync(ids);
      const added = [...wk.proposals].sort((x, y) => y.id - x.id)[0];
      if (added) await a.patchSlot.mutateAsync({ id: plate.slot.id, data: { proposal_id: added.id } });
    }
    setPlate(null);
  };
  const [help, setHelp] = useState(false);
  const [sorting, setSorting] = useState(false); // R-PROP-06
  const [redo, setRedo] = useState<Slot | null>(null);
  const [remarksOpen, setRemarksOpen] = useState(false);
  const [pointed, setPointed] = useState<number[]>([]); // meals of the remark under the pointer
  const [failedSeen, setFailedSeen] = useState<number | null>(null);

  const byId = new Map(w.proposals.map((p) => [p.id, p]));
  const placedIds = new Set(w.slots.map((s) => s.proposal_id).filter((x): x is number => x !== null));
  const running = w.last_run?.status === 'running';
  const rowPending = w.slots.map((s) => rowProposal(s, w.proposals)).filter((p): p is Proposal => !!p);

  // End of a run: the proposals are shown, with a toast.
  const wasRunning = useRef(running);
  useEffect(() => {
    if (wasRunning.current && !running && w.last_run?.status === 'done') {
      toast(t('wk.ready.toast', { n: w.proposals.filter((p) => p.status === 'proposed').length }));
    }
    wasRunning.current = running;
  }, [running, w.last_run?.status, w.proposals, toast, t]);

  // R-MENU-12: the end of the reading asked here, however fast it was.
  const reviewing = w.engine_review.status === 'running';
  const asked = a.review.data?.run_id;
  const told = useRef<number | null>(null);
  useEffect(() => {
    const { id, status, error } = w.engine_review;
    if (!asked || id !== asked || status === 'running' || told.current === id) return;
    told.current = id;
    if (status === 'failed') toast(errorText(lang, new Error(error)), { tone: 'error' });
    else toast(t('wk.reviewed'));
  }, [w.engine_review, asked, toast, t, lang]);

  // « Sélectionner les n et faire la liste »: every row proposal is selected and placed, then the list is made.
  const selectAll = useMutation({
    mutationFn: async () => {
      let last: Week = w;
      for (const p of rowPending) last = await api.post<Week>(`/weeks/${w.id}/proposals/${p.id}/select`);
      qc.setQueryData(['week', start], last);
      const list = await api.post<{ items: unknown[] }>(`/weeks/${w.id}/shopping`);
      qc.setQueryData(['shopping', w.id], list);
    },
    onSuccess: () => navigate({ to: '/courses', search: { start } }),
    onError: (e: Error) => toast(errorText(lang, e), { tone: 'error' }),
  });

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 250, tolerance: 8 } }),
    useSensor(KeyboardSensor),
  );
  const proposalOf = (id: string | number) => byId.get(Number(String(id).replace('p-', '')));
  const slotOf = (id: string | number | undefined) =>
    id === undefined ? undefined : w.slots.find((s) => `s-${s.id}` === String(id));
  const mealName = (id: string | number | undefined) => {
    const s = slotOf(id);
    return s ? mealLabel(s, lang, t) : '';
  };
  const dish = (id: string | number) => proposalOf(id)?.label ?? '';
  const outsideGrid = () => {
    const at = pointer.current;
    return (
      !!at && !document.elementsFromPoint(at.x, at.y).some((el) => el.closest('[data-testid=week-grid]'))
    );
  };
  const announcements: Announcements = {
    onDragStart: ({ active }) => t('wk.dnd.start', { dish: dish(active.id) }),
    onDragOver: ({ active, over }) =>
      over
        ? t('wk.dnd.over', { dish: dish(active.id), meal: mealName(over.id) })
        : t('wk.dnd.overNone', { dish: dish(active.id) }),
    onDragEnd: ({ active, over }) =>
      over
        ? t('wk.dnd.end', { dish: dish(active.id), meal: mealName(over.id) })
        : t(
            placedIds.has(proposalOf(active.id)?.id ?? 0) && outsideGrid()
              ? 'wk.dnd.endOut'
              : 'wk.dnd.endNone',
            {
              dish: dish(active.id),
            },
          ),
    onDragCancel: () => t('wk.dnd.cancel'),
  };
  const onDragStart = (e: DragStartEvent) => setDragged(proposalOf(e.active.id) ?? null);
  // R-PLACE-05: a placed dish dropped outside the table leaves its meal and goes back to « À placer ».
  // R-PLACE-03: a dish dropped on a filled meal swaps (placed dish) or sends the other one to « À placer ».
  const onDragEnd = (e: DragEndEvent) => {
    setDragged(null);
    const slot = slotOf(e.over?.id);
    const p = proposalOf(e.active.id);
    if (slot && p && slot.proposal_id !== p.id)
      a.patchSlot.mutate({ id: slot.id, data: { proposal_id: p.id } });
    const from = p && w.slots.find((s) => s.proposal_id === p.id);
    if (!e.over && from && outsideGrid()) a.patchSlot.mutate({ id: from.id, data: { proposal_id: null } });
  };

  const go = (days: number) => navigate({ to: '/', search: { start: addDays(w.start_date, days) } });
  const first = w.slots[0];
  const last = w.slots[w.slots.length - 1];
  const failed = w.last_run?.status === 'failed' && failedSeen !== w.last_run.id ? w.last_run : null;

  const says = (open: boolean) => (
    <EngineSays
      week={w}
      reviewing={reviewing || a.review.isPending}
      onReview={running ? undefined : () => a.review.mutate()}
      open={open}
      onOpen={(o) => {
        setPointed([]); // the line under the pointer goes away without a word
        setRemarksOpen(o);
      }}
      onPoint={setPointed}
    />
  );
  // Unfolded, the remarks take the place of the other cards; what the engine is doing, or its failure, comes first.
  const remarksAlone = remarksOpen && !running && !failed;
  const side = remarksAlone ? (
    says(true)
  ) : (
    <>
      {running && w.last_run ? (
        <EngineCard run={w.last_run} onCancel={() => a.cancel.mutate()} />
      ) : failed ? (
        <FailedCard
          error={failed.error}
          onRetry={() => a.run.mutate(undefined)}
          onClose={() => setFailedSeen(failed.id)}
        />
      ) : (
        <ReadyCard
          week={w}
          pending={rowPending.length}
          busy={selectAll.isPending}
          onGo={() => selectAll.mutate()}
        />
      )}
      <WorldTour week={w} />
      <Discoveries week={w} goal={config.new_per_week} />
      {says(false)}
    </>
  );

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={(args) => {
        pointer.current = args.pointerCoordinates;
        return collision(args);
      }}
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      onDragCancel={() => setDragged(null)}
      accessibility={{ announcements, screenReaderInstructions: { draggable: t('wk.dnd.instructions') } }}
    >
      <div className="mx-auto flex max-w-[1376px] flex-col gap-7 print:hidden">
        <header className="flex flex-wrap items-end gap-3">
          <div className="flex min-w-0 flex-col gap-1">
            {first && last && (
              <span className="text-[13px] font-medium text-primary" data-testid="week-span">
                {t('wk.span', { from: dayMeal(first, lang, t), to: dayMeal(last, lang, t) })}
              </span>
            )}
            <div className="flex items-center gap-3">
              <div className="inline-flex [&>button+button]:-ml-px [&>button:first-child]:rounded-r-none [&>button:last-child]:rounded-l-none">
                <Button size="icon" aria-label={t('week.previous')} onClick={() => go(-7)}>
                  <ChevronLeft />
                </Button>
                <Button size="icon" aria-label={t('week.next')} onClick={() => go(7)}>
                  <ChevronRight />
                </Button>
              </div>
              <PageTitle>{t('wk.title', { date: shortDate(w.start_date, lang) })}</PageTitle>
            </div>
          </div>
          <div className="ml-auto flex items-center gap-2">
            <WeekOptions
              week={w}
              busy={running || reviewing || a.clearWeek.isPending}
              onGuests={(guests) => a.patchWeek.mutate({ guests })}
              onTypical={() => a.loadTypical.mutate(undefined)}
              onClear={() => a.clearWeek.mutate(undefined)}
            />
            <Tip title={t('week.print')} label={t('tip.print')}>
              <Button size="icon" aria-label={t('week.print')} onClick={() => window.print()}>
                <Printer />
              </Button>
            </Tip>
            <Tip title={t('how.week.title')} label={t('tip.how')}>
              <Button
                size="icon"
                className="rounded-full"
                aria-label={t('how.week.title')}
                onClick={() => setHelp(true)}
              >
                <Info />
              </Button>
            </Tip>
            <Tip title={t('wk.arrange')} label={t('tip.arrange')}>
              <span>
                <Button
                  size="icon"
                  variant="primary"
                  className="rounded-full"
                  aria-label={t('wk.arrange')}
                  data-testid="arrange"
                  disabled={running || reviewing || a.arrange.isPending || !w.engine_review.possible}
                  onClick={() => a.arrange.mutate(undefined)}
                >
                  <CalendarSync />
                </Button>
              </span>
            </Tip>
            <Button
              variant="primary"
              disabled={running || reviewing || a.run.isPending || a.cancel.isPending}
              className={cn(running && 'bg-primary-soft text-primary disabled:opacity-100')}
              onClick={() => a.run.mutate(undefined)}
              data-testid="run-engine"
            >
              {running ? <Loader2 className="motion-safe:animate-spin" /> : <Sparkles />}
              {running ? t('wk.proposing') : t('wk.propose')}
            </Button>
          </div>
        </header>
        <div className="grid gap-7 lg:grid-cols-[minmax(0,1fr)_300px] xl:grid-cols-[minmax(0,1fr)_340px]">
          <WeekGrid
            week={w}
            byId={byId}
            pointed={pointed}
            running={running && !w.last_run?.one_meal}
            busy={running || reviewing}
            onPatch={(slot, data) => a.patchSlot.mutate({ id: slot.id, data })}
            onSelect={(p) => a.select.mutate(p)}
            onOther={(p, instruction) =>
              // R-PROP-04: with a wish, the AI looks for it; the other meals stay.
              instruction ? a.run.mutate({ replace_proposal_id: p.id, instruction }) : a.other.mutate(p)
            }
            onReject={(p) => a.setStatus.mutate({ id: p.id, status: 'rejected' })}
            onRedo={setRedo}
            onEditPlate={(proposal) => setPlate({ proposal })}
            renderChooser={(slot, close) => (
              <Chooser
                week={w}
                slot={slot}
                onChosen={async (recipe) => {
                  close();
                  const wk = await a.addRecipe.mutateAsync({ recipeId: recipe.id });
                  const added = [...wk.proposals].sort((x, y) => y.id - x.id)[0];
                  if (added) a.patchSlot.mutate({ id: slot.id, data: { proposal_id: added.id } });
                }}
                onPlate={() => {
                  close();
                  setPlate({ slot });
                }}
                onOffTrack={(off_track) => {
                  close();
                  a.patchSlot.mutate({ id: slot.id, data: { off_track } });
                }}
              />
            )}
          />
          <aside className="relative grid gap-4 sm:grid-cols-2 lg:flex lg:flex-col">{side}</aside>
        </div>
        <ProposalsSection
          week={w}
          placedIds={placedIds}
          running={running}
          onSelect={(p) => a.select.mutate(p)}
          onReject={(p) => a.setStatus.mutate({ id: p.id, status: 'rejected' })}
          onUndo={(p) => a.setStatus.mutate({ id: p.id, status: 'proposed' })}
          onNewSeries={() => a.run.mutate(undefined)}
          onClear={() => a.clear.mutate(undefined)}
          onPlace={() => a.place.mutate(undefined)}
          placing={a.place.isPending}
          onSort={() => setSorting(true)}
        />
      </div>
      {sorting && (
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
          onList={() => selectAll.mutate()}
          listing={selectAll.isPending}
          onClose={() => setSorting(false)}
        />
      )}
      <DragOverlay dropAnimation={null}>{dragged ? <DragPreview proposal={dragged} /> : null}</DragOverlay>
      <PrintMenu week={w} byId={byId} />
      {help && <HowItWorks onClose={() => setHelp(false)} />}
      {redo && (
        <RedoDialog
          slot={redo}
          busy={a.run.isPending}
          onGo={async (instruction) => {
            await a.run.mutateAsync({ slot_id: redo.id, instruction }).catch(() => undefined); // shown as a toast
            setRedo(null);
          }}
          onClose={() => setRedo(null)}
        />
      )}
      {plate && (
        <PlateDialog
          current={'proposal' in plate ? plate.proposal.component_ids : []}
          busy={a.addPlate.isPending || a.changePlate.isPending || a.patchSlot.isPending}
          onSave={savePlate}
          onClose={() => setPlate(null)}
        />
      )}
    </DndContext>
  );
}

/** One meal proposed again by the engine, with a free instruction. */
function RedoDialog({
  slot,
  busy,
  onGo,
  onClose,
}: {
  slot: Slot;
  busy: boolean;
  onGo: (instruction: string) => void;
  onClose: () => void;
}) {
  const t = useT();
  const lang = useLang();
  const [instruction, setInstruction] = useState('');
  return (
    <Dialog open onClose={onClose} title={t('wk.redoTitle', { meal: mealLabel(slot, lang, t) })}>
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          onGo(instruction.trim());
        }}
      >
        <p className="text-sm text-muted">{t('wk.redoHelp')}</p>
        <Field label={t('wk.instruction')}>
          <Input
            autoFocus
            maxLength={500}
            placeholder={t('wk.instructionPlaceholder')}
            value={instruction}
            onChange={(e) => setInstruction(e.target.value)}
          />
        </Field>
        <Button type="submit" variant="primary" className="self-end" disabled={busy}>
          <Sparkles />
          {t('wk.redoGo')}
        </Button>
      </form>
    </Dialog>
  );
}

/** A free meal, clicked: a recipe of the base, a plate, or a meal outside tracking. */
function Chooser({
  week,
  slot,
  onChosen,
  onPlate,
  onOffTrack,
}: {
  week: Week;
  slot: Slot;
  onChosen: (r: Recipe) => void;
  onPlate: () => void;
  onOffTrack: (text: string) => void;
}) {
  const t = useT();
  const [text, setText] = useState('');
  return (
    <div className="flex flex-col gap-3" data-testid={`chooser-${slot.position}`}>
      <AddRecipe
        existing={new Set(week.proposals.filter((p) => p.status !== 'rejected').map((p) => p.recipe_id))}
        onChoose={onChosen}
        onOffTrack={onOffTrack}
      />
      <Button onClick={onPlate}>
        <UtensilsCrossed />
        {t('plate.compose')}
      </Button>
      <div className="flex items-center gap-2 text-2xs text-subtle uppercase">
        <span className="h-px flex-1 bg-border" />
        {t('wk.or')}
        <span className="h-px flex-1 bg-border" />
      </div>
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (text.trim()) onOffTrack(text.trim());
        }}
      >
        <Input
          aria-label={t('wk.offTrackLabel')}
          placeholder={t('wk.offTrack')}
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        <Button type="submit" size="icon" aria-label={t('wk.save')} disabled={!text.trim()}>
          <Plus />
        </Button>
      </form>
    </div>
  );
}

/** Search the recipe base (1 letter is enough): Enter or a click takes the first / chosen recipe. No result: the text
 * is offered as a meal outside tracking. Nothing here ever creates a recipe. */
function AddRecipe({
  existing,
  onChoose,
  onOffTrack,
}: {
  existing: Set<number | null>;
  onChoose: (r: Recipe) => void;
  onOffTrack: (text: string) => void;
}) {
  const t = useT();
  const [q, setQ] = useState('');
  const [active, setActive] = useState(0);
  const query = q.trim();
  const results = useQuery({
    queryKey: ['recipes', query],
    queryFn: () => api.get<Recipe[]>(`/recipes?q=${encodeURIComponent(query)}`),
    enabled: query.length >= 1,
  });
  const items = (results.data ?? []).filter((r) => r.status !== 'failed').slice(0, 8);
  // Enter takes the highlighted recipe, or the first one not yet in the week.
  const firstFree = items.findIndex((r) => !existing.has(r.id));
  const current = items[active] && !existing.has(items[active].id) ? active : firstFree;
  const choose = (r: Recipe | undefined) => {
    if (r && !existing.has(r.id)) onChoose(r);
  };
  const listId = 'add-recipe-list';
  return (
    <div className="relative">
      <Input
        autoFocus
        aria-controls={listId}
        aria-label={t('week.addRecipe')}
        placeholder={t('week.searchRecipe')}
        value={q}
        onChange={(e) => {
          setQ(e.target.value);
          setActive(0);
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') setActive((a) => Math.min(a + 1, Math.max(items.length - 1, 0)));
          if (e.key === 'ArrowUp') setActive((a) => Math.max(a - 1, 0));
          if (e.key === 'Enter') {
            e.preventDefault();
            if (current >= 0) choose(items[current]);
            else if (items.length === 0 && query && results.isSuccess) onOffTrack(query);
          }
        }}
      />
      {query.length > 0 && (
        <ul
          id={listId}
          className="mt-1 flex flex-col overflow-hidden rounded-md border border-border bg-surface-raised py-1 shadow-md"
        >
          {results.isFetching && items.length === 0 && (
            <li className="px-3 py-1.5 text-xs text-muted">{t('common.searching')}</li>
          )}
          {items.map((r, i) => {
            const already = existing.has(r.id);
            return (
              <li key={r.id}>
                <button
                  type="button"
                  disabled={already}
                  onMouseEnter={() => setActive(i)}
                  onClick={() => choose(r)}
                  className={cn(
                    'flex min-h-8 w-full items-center gap-2 px-3 py-1 text-left text-sm disabled:text-subtle pointer-coarse:min-h-11',
                    i === current && 'bg-primary-softer',
                  )}
                >
                  <span className="break-words">{r.name}</span>
                  {already ? (
                    <span className="ml-auto text-2xs text-subtle">{t('week.alreadyInWeek')}</span>
                  ) : (
                    r.status === 'discovery' && <Badge className="ml-auto">{t('status.discovery')}</Badge>
                  )}
                </button>
              </li>
            );
          })}
          {results.isSuccess && items.length === 0 && (
            <li>
              <p className="px-3 pt-1 text-xs text-muted">{t('week.noRecipeFound', { q: query })}</p>
              <button
                type="button"
                onClick={() => onOffTrack(query)}
                className="flex min-h-8 w-full items-center gap-2 bg-primary-softer px-3 text-left text-sm font-medium text-primary pointer-coarse:h-11"
              >
                <Plus className="size-3.5" />
                {t('week.asOffTrack', { q: query })}
              </button>
            </li>
          )}
        </ul>
      )}
    </div>
  );
}

/** A5 menu for the kitchen wall, on half an A4 sheet (see styles.css), in pure black to save ink. One block per day, always with its noon and its
 * evening, empty when there is no meal, so that the gaps show; lines for notes at the bottom. The last noon of the
 * week, on the day it starts again, gets its block only when a meal is planned on it. */
function PrintMenu({ week, byId }: { week: Week; byId: Map<number, Proposal> }) {
  const t = useT();
  const lang = useLang();
  const meals = week.slots.filter((s) => s.covered);
  const whole = [...Array(7).keys()].map((n) => addDays(week.start_date, n));
  const days = [...new Set([...whole, ...meals.map((s) => s.day)])].sort();
  const dish = (s: Slot) => {
    if (s.fixed) return s.fixed;
    const p = s.proposal_id ? byId.get(s.proposal_id) : undefined;
    if (p) return p.kind === 'plate' ? p.label.replaceAll(' + ', ' · ') : p.label;
    return s.off_track;
  };
  // R-LEFT-02: the lunch taken to work, and what is in it.
  const work = (s: Slot | undefined) => {
    if (!s?.lunchboxes) return '';
    const evening = week.slots.find((x) => x.id === s.lunchbox_from);
    const text = t('work.for', { n: s.lunchboxes });
    return evening && dish(evening) ? `${text} : ${dish(evening)}` : text;
  };
  // Many dishes on two lines: smaller, so that the week stays on one page.
  const compact = meals.filter((s) => dish(s).length + s.event.length > 40).length > 4;
  const label = 'text-[9pt] font-bold tracking-[0.06em] uppercase';
  return (
    <div className="print-area hidden h-[209mm] flex-col px-[11.5mm] pt-[8mm] pb-[8mm] text-[#000] print:flex">
      <header className="flex flex-col gap-[1mm] border-b-2 border-[#000] pb-[3mm]">
        <h1 className="text-[21pt] leading-[1.15] font-bold tracking-[-0.01em]">{t('print.title')}</h1>
        <p className="text-[10pt] text-[#555] italic">
          {t('print.range', printRange(days[0], days[days.length - 1], lang))}
        </p>
      </header>
      <ol className="mt-[1mm] flex shrink-0 flex-col">
        {days.map((day) => (
          <li
            key={day}
            data-testid="print-day"
            className={cn(
              'grid grid-cols-[25mm_minmax(0,1fr)] border-b border-[#000] last:border-b-0',
              compact ? 'py-[1.2mm]' : 'py-[2.2mm]',
            )}
          >
            <div className="flex flex-col leading-[1.3]">
              <h2 className="text-[11.5pt] font-bold capitalize">
                {parseIsoDate(day).toLocaleDateString(dateLocale(lang), { weekday: 'long' })}
              </h2>
              <span className="text-[9pt]">{shortDate(day, lang)}</span>
            </div>
            <div className={cn('flex flex-col', compact ? 'gap-[0.5mm]' : 'gap-[1mm]')}>
              {(['lunch', 'dinner'] as const).map((meal) => {
                const s = meals.find((x) => x.day === day && x.meal === meal);
                const away = work(week.slots.find((x) => x.day === day && x.meal === meal));
                return (
                  <p key={meal} className="grid grid-cols-[12mm_minmax(0,1fr)] items-baseline">
                    <span className={label}>{t(`meal.${meal}`)}</span>
                    <span className={compact ? 'text-[9pt] leading-[1.25]' : 'text-[10.5pt] leading-[1.35]'}>
                      {(s && dish(s)) || (away ? '' : '\u00a0')}
                      {s?.event && <i> · {s.event}</i>}
                      {away && (
                        <i>
                          {s && dish(s) ? ' · ' : ''}
                          {away}
                        </i>
                      )}
                    </span>
                  </p>
                );
              })}
            </div>
          </li>
        ))}
      </ol>
      {/* Long dishes take their room from the lines of the notes, never from a second page. */}
      <section className="mt-auto flex min-h-0 flex-col pt-[5mm]" data-testid="print-notes">
        <h2 className={label}>{t('print.notes')}</h2>
        {[1, 2, 3, 4, 5].map((n) => (
          <div key={n} className="min-h-[3mm] shrink basis-[7mm] border-b border-dashed border-[#000]" />
        ))}
      </section>
    </div>
  );
}

/** « mardi 22 » and « lundi 28 décembre 2026 »: the month and the year are said once when they are the same. */
function printRange(first: string, last: string, lang: string): { from: string; to: string } {
  const say = (iso: string, parts: Intl.DateTimeFormatOptions) =>
    parseIsoDate(iso).toLocaleDateString(dateLocale(lang), { weekday: 'long', day: 'numeric', ...parts });
  return {
    from: say(first, {
      month: first.slice(0, 7) === last.slice(0, 7) ? undefined : 'long',
      year: first.slice(0, 4) === last.slice(0, 4) ? undefined : 'numeric',
    }),
    to: say(last, { month: 'long', year: 'numeric' }),
  };
}
