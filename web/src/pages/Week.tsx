import {
  DndContext,
  type DragEndEvent,
  KeyboardSensor,
  PointerSensor,
  TouchSensor,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
} from '@dnd-kit/core';
import { CSS } from '@dnd-kit/utilities';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate, useSearch } from '@tanstack/react-router';
import {
  AlertTriangle,
  CalendarRange,
  Check,
  ChevronLeft,
  ChevronRight,
  GripVertical,
  Loader2,
  Lock,
  Minus,
  PartyPopper,
  Plus,
  Printer,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Undo2,
  Users,
  WandSparkles,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Flag } from '@/components/Flag';
import { Thumb } from '@/components/RecipePhoto';
import { Button } from '@/components/ui/button';
import { Badge, Card, EmptyState, GroupTitle } from '@/components/ui/card';
import { Dialog } from '@/components/ui/dialog';
import { Checkbox, Field, Input, Textarea } from '@/components/ui/input';
import { useToast } from '@/components/ui/toast';
import { errorText, useLang, useT } from '@/i18n';
import { api, type Proposal, type Recipe, type Slot, type Week } from '@/lib/api';
import { addDays, cn, parseIsoDate } from '@/lib/utils';

function useWeekStart(): string | undefined {
  const search = useSearch({ strict: false }) as { start?: string };
  const current = useQuery({
    queryKey: ['current-week'],
    queryFn: () => api.get<{ start_date: string }>('/weeks/current'),
    enabled: !search.start,
  });
  return search.start ?? current.data?.start_date;
}

/** Opening a week creates it from the typical week the first time, then resumes it where it was left. */
export function useWeek(start: string | undefined) {
  return useQuery({
    queryKey: ['week', start],
    queryFn: () => api.post<Week>(`/weeks/by-date/${start}`),
    enabled: !!start,
    refetchInterval: (q) => (q.state.data?.last_run?.status === 'running' ? 2000 : false),
  });
}

function dayLabel(iso: string, lang: string) {
  return parseIsoDate(iso).toLocaleDateString(lang === 'en' ? 'en-GB' : 'fr-FR', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  });
}

export function WeekPage() {
  const t = useT();
  const lang = useLang();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const start = useWeekStart();
  const week = useWeek(start);
  const [regen, setRegen] = useState<Proposal | null>(null);
  const [flash, setFlash] = useState<number | null>(null);

  const setWeek = (w: Week) => qc.setQueryData(['week', start], w);
  const onError = (e: Error) => toast(errorText(lang, e), { tone: 'error' });
  // Autosave: every click is saved at once through the API.
  const patchSlot = useMutation({
    mutationFn: ({ id, data }: { id: number; data: SlotPatch }) =>
      api.patch<Week>(`/weeks/${week.data?.id}/slots/${id}`, data),
    onSuccess: setWeek,
    onError,
  });
  const patchProposal = useMutation({
    mutationFn: ({ id, status }: { id: number; status: Proposal['status'] }) =>
      api.patch<Week>(`/weeks/${week.data?.id}/proposals/${id}`, { status }),
    onSuccess: setWeek,
    onError,
  });
  const patchWeek = useMutation({
    mutationFn: (data: { needs?: string }) => api.patch<Week>(`/weeks/${week.data?.id}`, data),
    onSuccess: setWeek,
    onError,
  });
  const loadTypical = useMutation({
    mutationFn: () => api.post<Week>(`/weeks/${week.data?.id}/typical`),
    onSuccess: (w) => {
      setWeek(w);
      toast(t('week.typicalLoaded'));
    },
    onError,
  });
  const place = useMutation({
    mutationFn: () => api.post<Week & { placed_now: number }>(`/weeks/${week.data?.id}/place`),
    onSuccess: (w) => {
      setWeek(w);
      toast(t('week.placedNow', { n: w.placed_now }));
    },
    onError,
  });
  const runEngine = useMutation({
    mutationFn: (body: { replace_proposal_id?: number; instruction?: string }) =>
      api.post(`/weeks/${week.data?.id}/engine`, body),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['week', start] }),
    onError,
  });

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 150, tolerance: 8 } }),
    useSensor(KeyboardSensor),
  );

  if (!start || !week.data) return <p className="text-muted">{t('common.loading')}</p>;
  const w = week.data;
  const byId = new Map(w.proposals.map((p) => [p.id, p]));
  const placedIds = new Set(w.slots.map((s) => s.proposal_id).filter((x): x is number => x !== null));
  const running = w.last_run?.status === 'running';
  const missing = Math.max(w.counter.to_find - w.counter.kept, 0);
  const progress = w.counter.to_find ? Math.round((w.counter.placed / w.counter.to_find) * 100) : 100;

  const onDragEnd = (e: DragEndEvent) => {
    if (!e.over) return;
    const proposalId = Number(String(e.active.id).replace('p-', ''));
    const slotId = Number(String(e.over.id).replace('s-', ''));
    patchSlot.mutate({ id: slotId, data: { proposal_id: proposalId } });
  };

  const go = (days: number) => navigate({ to: '/', search: { start: addDays(w.start_date, days) } });

  return (
    <DndContext sensors={sensors} onDragEnd={onDragEnd}>
      <div className="flex flex-col gap-5 print:hidden">
        <div className="flex flex-wrap items-center gap-3">
          <div className="inline-flex rounded-md shadow-xs [&>button+button]:-ml-px [&>button:first-child]:rounded-r-none [&>button:last-child]:rounded-l-none">
            <Button size="icon" aria-label={t('week.previous')} onClick={() => go(-7)}>
              <ChevronLeft />
            </Button>
            <Button size="icon" aria-label={t('week.next')} onClick={() => go(7)}>
              <ChevronRight />
            </Button>
          </div>
          <h1 className="page-title text-xl font-semibold tracking-[-0.01em]">
            {t('week.title', { date: dayLabel(w.start_date, lang) })}
          </h1>
          <div className="flex items-center gap-2">
            <span
              data-testid="counter"
              className={cn(
                'rounded-full border px-2.5 py-0.5 text-xs font-medium tabular transition-colors',
                // Three colors, easy to tell apart: nothing or little placed, half way, all placed.
                progress >= 100
                  ? 'border-success-border bg-success-soft text-success'
                  : progress >= 50
                    ? 'border-primary-border bg-primary-soft text-primary'
                    : 'border-danger-border bg-danger-soft text-danger',
              )}
            >
              {t('week.counter', { placed: w.counter.placed, toFind: w.counter.to_find })}
            </span>
          </div>
          <div className="ml-auto flex items-center gap-1">
            <Button
              variant="ghost"
              size="sm"
              title={t('week.loadTypical')}
              onClick={() => window.confirm(t('week.confirmTypical')) && loadTypical.mutate()}
            >
              <CalendarRange />
              <span className="max-xl:sr-only">{t('week.loadTypical')}</span>
            </Button>
            <Button variant="ghost" size="sm" title={t('week.print')} onClick={() => window.print()}>
              <Printer />
              <span className="max-xl:sr-only">{t('week.print')}</span>
            </Button>
          </div>
        </div>
        <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_340px] xl:grid-cols-[minmax(0,1fr)_380px]">
          <WeekGrid week={w} byId={byId} onPatch={(id, data) => patchSlot.mutate({ id, data })} />
          <aside className="flex flex-col gap-4 lg:sticky lg:top-20 lg:max-h-[calc(100vh-6rem)] lg:overflow-y-auto lg:pb-2">
            <Card className="flex flex-col gap-3 p-4">
              <Button
                variant="primary"
                className="w-full"
                disabled={running || missing === 0}
                onClick={() => runEngine.mutate({})}
                data-testid="run-engine"
              >
                {running ? <Loader2 className="animate-spin" /> : <Sparkles />}
                {running ? t('week.engineRunning') : t('week.runEngine', { count: missing })}
              </Button>
              {running && w.last_run && <EngineProgress run={w.last_run} />}
              {w.last_run?.status === 'failed' && (
                <p role="alert" className="text-sm text-danger">
                  {t('week.engineFailed', { error: w.last_run.error })}
                </p>
              )}
              {w.engine_remarks.length > 0 && (
                <details className="rounded-lg border border-primary-border bg-primary-softer p-3 text-sm">
                  <summary className="cursor-pointer text-xs font-semibold tracking-wide text-primary uppercase">
                    {t('week.remarks', { count: w.engine_remarks.length })}
                  </summary>
                  <ul className="mt-2 space-y-1 text-muted">
                    {w.engine_remarks.map((r) => (
                      <li key={r} className="flex gap-2">
                        <AlertTriangle className="mt-1 size-3.5 shrink-0 text-primary" />
                        {r}
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </Card>
            <ProposalsPanel
              week={w}
              placedIds={placedIds}
              flash={flash}
              onStatus={(id, status) => patchProposal.mutate({ id, status })}
              onRegenerate={setRegen}
              onPlace={() => place.mutate()}
              placing={place.isPending}
              running={running}
              onAdded={(wk, proposalId) => {
                setWeek(wk);
                setFlash(proposalId);
              }}
            />
            <Card className="p-4">
              <Field label={t('week.needs')} hint={t('week.needsHint')}>
                <NeedsField value={w.needs} onSave={(needs) => patchWeek.mutate({ needs })} />
              </Field>
            </Card>
          </aside>
        </div>
      </div>
      <PrintMenu week={w} byId={byId} />
      <RegenerateDialog
        proposal={regen}
        onClose={() => setRegen(null)}
        onSubmit={(instruction) => {
          if (regen) runEngine.mutate({ replace_proposal_id: regen.id, instruction });
          setRegen(null);
        }}
      />
    </DndContext>
  );
}

/** Seconds since an ISO date, refreshed every second. */
function useElapsed(iso: string | null | undefined): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  return iso ? Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000)) : 0;
}

function duration(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return m ? `${m} min ${String(s).padStart(2, '0')} s` : `${s} s`;
}

/** R-ENG-02: what the engine is doing, its turn, and for how long. */
function EngineProgress({ run }: { run: NonNullable<Week['last_run']> }) {
  const t = useT();
  const total = useElapsed(run.started_at);
  const inStep = useElapsed(run.step_started_at);
  const steps = ['search', 'generate', 'check', 'save'] as const;
  const index = Math.max(0, steps.indexOf(run.step || 'search'));
  return (
    <div
      role="status"
      className="flex flex-col gap-2 rounded-lg border border-border bg-surface-sunken/50 p-3 text-sm"
    >
      <div className="flex items-center gap-2 font-medium">
        <Loader2 className="size-4 animate-spin text-primary" aria-hidden="true" />
        {t(`engine.step.${run.step || 'search'}`)}
        {run.turn > 0 && run.max_turns > 0 && (
          <span className="text-muted">· {t('engine.turn', { turn: run.turn, max: run.max_turns })}</span>
        )}
      </div>
      <ol className="flex gap-1" aria-hidden="true">
        {steps.map((s, i) => (
          <li
            key={s}
            className={cn(
              'h-1 flex-1 rounded-full',
              i < index ? 'bg-primary' : i === index ? 'bg-primary/50' : 'bg-border',
            )}
          />
        ))}
      </ol>
      <p className="text-xs text-muted tabular">
        {t('engine.elapsed', { step: duration(inStep), total: duration(total) })}
      </p>
    </div>
  );
}

type SlotPatch = Partial<Omit<Slot, 'guests'>> & { guests?: number | null };

function NeedsField({ value, onSave }: { value: string; onSave: (v: string) => void }) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  return (
    <Textarea
      rows={3}
      value={text}
      onChange={(e) => setText(e.target.value)}
      onBlur={() => text !== value && onSave(text)}
    />
  );
}

function WeekGrid({
  week,
  byId,
  onPatch,
}: {
  week: Week;
  byId: Map<number, Proposal>;
  onPatch: (id: number, data: SlotPatch) => void;
}) {
  const lang = useLang();
  const t = useT();
  const days = useMemo(() => [...new Set(week.slots.map((s) => s.day))], [week.slots]);
  const locale = lang === 'en' ? 'en-GB' : 'fr-FR';
  return (
    <div className="grid min-w-0 grid-cols-2 gap-x-3 gap-y-2 sm:grid-cols-[64px_1fr_1fr]">
      <div className="hidden sm:block" />
      {(['lunch', 'dinner'] as const).map((meal) => (
        <div key={meal} className="pl-1 text-2xs font-semibold tracking-[0.08em] text-muted uppercase">
          {t(`meal.${meal}`)}
        </div>
      ))}
      {days.map((d) => {
        const date = parseIsoDate(d);
        const weekend = date.getDay() === 0 || date.getDay() === 6;
        return (
          <div key={d} className="contents">
            <div
              className={cn(
                'col-span-2 flex items-baseline gap-1.5 pt-2 sm:col-span-1 sm:flex-col sm:gap-0',
                weekend && 'text-primary',
              )}
            >
              <span className="text-2xs font-semibold tracking-wider text-muted uppercase">
                {date.toLocaleDateString(locale, { weekday: 'short' })}
              </span>
              <span className="text-lg font-semibold tabular">{date.getDate()}</span>
            </div>
            {(['lunch', 'dinner'] as const).map((meal) => {
              const slot = week.slots.find((s) => s.day === d && s.meal === meal);
              return slot ? (
                <SlotCell key={slot.id} slot={slot} byId={byId} onPatch={onPatch} />
              ) : (
                <div key={`${d}-${meal}`} />
              );
            })}
          </div>
        );
      })}
    </div>
  );
}

/** A text that looks like text until hovered or focused; saved when leaving the field. */
function GhostInput({
  value,
  onSave,
  placeholder,
  className,
}: {
  value: string;
  onSave: (v: string) => void;
  placeholder: string;
  className?: string;
}) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  return (
    <Input
      aria-label={placeholder}
      className={cn(
        'h-7 border-transparent bg-transparent px-1.5 text-sm shadow-none hover:border-border-strong focus:bg-surface pointer-coarse:h-10',
        className,
      )}
      placeholder={placeholder}
      value={text}
      onChange={(e) => setText(e.target.value)}
      onBlur={() => text !== value && onSave(text)}
      onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
    />
  );
}

function SlotCell({
  slot,
  byId,
  onPatch,
}: {
  slot: Slot;
  byId: Map<number, Proposal>;
  onPatch: (id: number, data: SlotPatch) => void;
}) {
  const t = useT();
  const { isOver, setNodeRef } = useDroppable({
    id: `s-${slot.id}`,
    disabled: !slot.covered || !!slot.fixed,
  });
  const placed = slot.proposal_id ? byId.get(slot.proposal_id) : undefined;
  const free = slot.covered && !slot.fixed && !placed && !slot.off_track;
  return (
    <div
      ref={setNodeRef}
      data-testid={`slot-${slot.position}`}
      className={cn(
        'group relative flex min-h-[64px] min-w-0 flex-col gap-1 rounded-lg border p-2 transition-colors',
        !slot.covered && 'min-h-0 border-dashed border-border bg-transparent',
        free && 'border-dashed border-border-strong bg-surface-sunken/40',
        slot.covered && !free && 'border-border bg-surface shadow-xs',
        slot.covered && slot.fixed && 'border-l-[3px] border-l-subtle/50',
        isOver && 'border-primary bg-primary-softer ring-2 ring-ring',
      )}
    >
      <div className="flex items-center gap-2">
        <label className="-m-1 inline-flex items-center gap-1.5 rounded-md p-1 hover:bg-primary-soft/50">
          <Checkbox
            checked={slot.covered}
            className="accent-success"
            onChange={(e) => onPatch(slot.id, { covered: e.target.checked })}
          />
          <span className="sr-only">{t('week.covered')}</span>
        </label>
        {!slot.covered && <span className="text-xs text-subtle italic">{t('week.notCovered')}</span>}
        {slot.covered && slot.fixed && (
          <span className="flex min-w-0 items-start gap-1.5 text-sm font-medium">
            {slot.photo_url && <Thumb url={slot.photo_url} className="size-10" />}
            <Lock className="mt-1 size-3 shrink-0 text-subtle" aria-hidden="true" />
            <span className="break-words">{slot.fixed}</span>
          </span>
        )}
        {slot.covered && <GuestsControl slot={slot} onChange={(guests) => onPatch(slot.id, { guests })} />}
      </div>
      {slot.covered && !slot.fixed && placed && (
        <div className="flex min-w-0 items-start gap-1.5">
          {slot.photo_url && <Thumb url={slot.photo_url} className="size-10" />}
          <DishChip proposal={placed} placed />
          <Button
            variant="danger-ghost"
            size="icon-sm"
            aria-label={t('week.unplace')}
            onClick={() => onPatch(slot.id, { proposal_id: null })}
          >
            <X />
          </Button>
        </div>
      )}
      {slot.covered && !slot.fixed && !placed && (
        <GhostInput
          value={slot.off_track}
          placeholder={t('week.offTrack')}
          onSave={(off_track) => onPatch(slot.id, { off_track })}
          className={cn(!slot.off_track && 'placeholder:text-subtle/80')}
        />
      )}
      {slot.covered && (
        <div
          className={cn(
            'mt-auto items-center gap-1',
            slot.event ? 'flex' : 'hidden group-focus-within:flex group-hover:flex pointer-coarse:flex',
          )}
        >
          <PartyPopper
            aria-hidden="true"
            className={cn('size-3.5 shrink-0', slot.event ? 'text-primary' : 'text-subtle/50')}
          />
          <GhostInput
            value={slot.event}
            placeholder={t('week.event')}
            onSave={(event) => onPatch(slot.id, { event })}
            className={cn('h-6 text-xs', slot.event && 'font-medium text-primary')}
          />
        </div>
      )}
    </div>
  );
}

/** R-WEEK-05: the number of guests follows Administration (people present) until it is set by hand. */
function GuestsControl({ slot, onChange }: { slot: Slot; onChange: (guests: number | null) => void }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const zero = slot.guests === 0;
  const title = slot.guests_auto ? t('week.guestsAuto') : t('week.guestsManual');
  return (
    <fieldset
      className="relative ml-auto"
      onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && setOpen(false)}
      onKeyDown={(e) => e.key === 'Escape' && setOpen(false)}
    >
      <button
        type="button"
        title={title}
        aria-expanded={open}
        aria-label={`${t('week.guests')} : ${slot.guests}. ${title}`}
        data-testid="guests"
        onClick={() => setOpen((o) => !o)}
        className={cn(
          'inline-flex h-6 items-center gap-1 rounded-full border px-2 text-xs font-medium tabular pointer-coarse:h-9 pointer-coarse:px-3',
          slot.guests_auto
            ? 'border-border bg-surface text-muted hover:border-border-strong'
            : 'border-primary-border bg-primary-soft text-primary',
          zero && 'border-danger-border bg-danger-soft text-danger',
        )}
      >
        <Users className="size-3.5" aria-hidden="true" />
        {slot.guests}
      </button>
      {open && (
        <div className="absolute top-full right-0 z-30 mt-1 flex w-56 flex-col gap-2 rounded-lg border border-border bg-surface-raised p-3 shadow-lg">
          <p className="text-xs text-muted">{zero && slot.guests_auto ? t('week.guestsNobody') : title}</p>
          <div className="flex items-center gap-1">
            <Button
              size="icon-sm"
              aria-label={t('week.guestsLess')}
              disabled={slot.guests <= 0}
              onClick={() => onChange(slot.guests - 1)}
            >
              <Minus />
            </Button>
            <span className="w-8 text-center text-sm font-semibold tabular">{slot.guests}</span>
            <Button
              size="icon-sm"
              aria-label={t('week.guestsMore')}
              onClick={() => onChange(slot.guests + 1)}
            >
              <Plus />
            </Button>
          </div>
          {!slot.guests_auto && (
            <Button variant="ghost" size="sm" className="justify-start" onClick={() => onChange(null)}>
              <RotateCcw />
              {t('week.guestsReset')}
            </Button>
          )}
        </div>
      )}
    </fieldset>
  );
}

/** The dish name is always shown in full (on several lines if needed): it is what the choice is made on. */
function DishChip({ proposal, placed = false }: { proposal: Proposal; placed?: boolean }) {
  const t = useT();
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({
    id: `p-${proposal.id}`,
  });
  return (
    <button
      type="button"
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform) }}
      title={proposal.label}
      className={cn(
        'flex min-w-0 flex-1 cursor-grab touch-none items-start gap-1.5 rounded-md px-1.5 py-1 text-left text-sm font-medium active:cursor-grabbing',
        placed ? 'border border-success-border bg-success-soft text-success' : 'hover:bg-primary-softer',
        isDragging && 'z-10 rotate-1 bg-surface-raised opacity-90 shadow-lg',
      )}
      {...listeners}
      {...attributes}
      aria-label={t('week.dragDish', { dish: proposal.label })}
    >
      <GripVertical className="mt-0.5 size-3.5 shrink-0 opacity-60" aria-hidden="true" />
      <Flag code={proposal.country} className="mt-1" />
      <span className="break-words">{proposal.label}</span>
    </button>
  );
}

function ProposalRow({
  p,
  flash,
  running,
  onStatus,
  onRegenerate,
}: {
  p: Proposal;
  flash: boolean;
  running: boolean;
  onStatus: (id: number, status: Proposal['status']) => void;
  onRegenerate: (p: Proposal) => void;
}) {
  const t = useT();
  const reason = p.reason && !['ok', 'bonus'].includes(p.reason.trim().toLowerCase()) ? p.reason : '';
  const badges = (
    <>
      {p.source === 'new' && (
        <Badge tone="primary" title={t('source.newHint')}>
          <Sparkles className="size-3" aria-hidden="true" />
          {t('source.new')}
        </Badge>
      )}
      {p.recipe_status === 'to_test' && p.source !== 'new' && <Badge>{t('status.to_test')}</Badge>}
    </>
  );
  const actions = (
    <>
      {p.status === 'proposed' && (
        <Button
          size="icon-sm"
          variant="success-outline"
          aria-label={t('week.keep')}
          title={t('week.keepHint')}
          onClick={() => onStatus(p.id, 'kept')}
        >
          <Check />
        </Button>
      )}
      {p.status === 'rejected' ? (
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label={t('week.keep')}
          title={t('week.keepHint')}
          onClick={() => onStatus(p.id, 'kept')}
        >
          <Undo2 />
        </Button>
      ) : (
        <>
          <Button
            size="icon-sm"
            variant="danger-ghost"
            aria-label={t('week.reject')}
            title={t('week.rejectHint')}
            onClick={() => onStatus(p.id, 'rejected')}
          >
            <X />
          </Button>
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label={t('week.regenerate')}
            title={t('week.regenerateHint')}
            disabled={running}
            onClick={() => onRegenerate(p)}
          >
            <RefreshCw />
          </Button>
        </>
      )}
    </>
  );
  return (
    <div
      data-testid="proposal"
      className={cn(
        'group/row flex flex-col gap-1 rounded-md border-b border-border/60 px-1 py-1.5 last:border-0 hover:bg-primary-softer/70',
        flash && 'motion-safe:animate-[flash_1.6s_ease-out]',
      )}
    >
      {p.status === 'proposed' ? (
        <>
          <div className="flex min-w-0 items-start gap-1">
            <DishChip proposal={p} />
            <span className="flex shrink-0 items-center gap-0.5">{actions}</span>
          </div>
          {(p.source === 'new' || p.recipe_status === 'to_test') && (
            <div className="flex flex-wrap items-center gap-1 pl-6">{badges}</div>
          )}
        </>
      ) : (
        <div className="flex min-w-0 items-center gap-1">
          {p.status === 'rejected' ? (
            <span className="flex-1 px-1.5 text-sm text-subtle line-through">{p.label}</span>
          ) : (
            <DishChip proposal={p} />
          )}
          {badges}
          <span className="flex shrink-0 items-center gap-0.5">{actions}</span>
        </div>
      )}
      {reason && p.status !== 'rejected' && (
        <p className="line-clamp-2 pl-6 text-xs leading-4 text-muted" title={reason}>
          {reason}
        </p>
      )}
    </div>
  );
}

function ProposalsPanel({
  week,
  placedIds,
  flash,
  onStatus,
  onRegenerate,
  onAdded,
  onPlace,
  placing,
  running,
}: {
  week: Week;
  placedIds: Set<number>;
  flash: number | null;
  onStatus: (id: number, status: Proposal['status']) => void;
  onRegenerate: (p: Proposal) => void;
  onAdded: (w: Week, proposalId: number) => void;
  onPlace: () => void;
  placing: boolean;
  running: boolean;
}) {
  const t = useT();
  const [adding, setAdding] = useState(false);
  const kept = week.proposals.filter((p) => p.status === 'kept' && !placedIds.has(p.id));
  const hasFreeSlot = week.slots.some((s) => s.covered && !s.fixed && !s.proposal_id && !s.off_track);
  const groups: { key: string; items: Proposal[] }[] = [
    { key: 'week.toDecide', items: week.proposals.filter((p) => p.status === 'proposed' && !p.bonus) },
    { key: 'week.bonus', items: week.proposals.filter((p) => p.status === 'proposed' && p.bonus) },
  ];
  const rejected = week.proposals.filter((p) => p.status === 'rejected');
  const row = (p: Proposal) => (
    <ProposalRow
      key={p.id}
      p={p}
      flash={flash === p.id}
      running={running}
      onStatus={onStatus}
      onRegenerate={onRegenerate}
    />
  );
  return (
    <Card className="flex flex-col gap-4 p-4">
      <section className="flex flex-col gap-1.5">
        <div className="flex items-center justify-between gap-2">
          <GroupTitle count={week.counter.kept} hint={t('week.keptEmpty')}>
            {t('week.keptToPlace')}
          </GroupTitle>
          <span className="-mr-1 flex items-center">
            {kept.length > 0 && (
              <Button
                variant="ghost"
                size="sm"
                className="text-primary"
                title={t('week.placeHint')}
                disabled={placing || !hasFreeSlot}
                onClick={onPlace}
              >
                <WandSparkles />
                {t('week.place')}
              </Button>
            )}
            <Button variant="ghost" size="sm" className="text-primary" onClick={() => setAdding((a) => !a)}>
              <Plus />
              {t('week.addRecipe')}
            </Button>
          </span>
        </div>
        {adding && (
          <AddRecipe
            weekId={week.id}
            existing={new Set(week.proposals.filter((p) => p.status !== 'rejected').map((p) => p.recipe_id))}
            onClose={() => setAdding(false)}
            onAdded={onAdded}
          />
        )}
        {kept.map(row)}
      </section>
      {groups.map((g) =>
        g.items.length === 0 ? null : (
          <section key={g.key} className="flex flex-col gap-1.5 border-t border-border pt-3">
            <GroupTitle
              count={g.items.length}
              hint={g.key === 'week.toDecide' ? t('week.toDecideHelp') : undefined}
            >
              {t(g.key)}
            </GroupTitle>
            {g.items.map(row)}
          </section>
        ),
      )}
      {rejected.length > 0 && (
        <details className="border-t border-border pt-3">
          <summary className="cursor-pointer list-none">
            <GroupTitle count={rejected.length} className="inline-flex">
              {t('week.rejected')}
            </GroupTitle>
          </summary>
          <div className="mt-1.5 flex flex-col gap-1">{rejected.map(row)}</div>
        </details>
      )}
      {week.proposals.length === 0 && <EmptyState icon={<Sparkles />}>{t('week.noProposal')}</EmptyState>}
    </Card>
  );
}

/** Manual add: search the recipe base (1 letter is enough), Enter or a click adds the first / chosen recipe;
 * no result offers to create the recipe and add it at once. */
function AddRecipe({
  weekId,
  existing,
  onAdded,
  onClose,
}: {
  weekId: number;
  existing: Set<number | null>;
  onAdded: (w: Week, proposalId: number) => void;
  onClose: () => void;
}) {
  const t = useT();
  const lang = useLang();
  const toast = useToast();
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
  const done = (w: Week, name: string) => {
    const added = [...w.proposals].sort((a, b) => b.id - a.id)[0];
    onAdded(w, added?.id ?? 0);
    setQ('');
    toast(t('week.added', { dish: name }));
  };
  const add = useMutation({
    mutationFn: (r: Recipe) => api.post<Week>(`/weeks/${weekId}/proposals`, { recipe_id: r.id }),
    onSuccess: (w, r) => done(w, r.name),
    onError: (e) => toast(errorText(lang, e), { tone: 'error' }),
  });
  const create = useMutation({
    mutationFn: async (name: string) => {
      const r = await api.post<Recipe>('/recipes', { name });
      return api.post<Week>(`/weeks/${weekId}/proposals`, { recipe_id: r.id });
    },
    onSuccess: (w, name) => done(w, name),
    onError: (e) => toast(errorText(lang, e), { tone: 'error' }),
  });
  const choose = (r: Recipe | undefined) => {
    if (r && !existing.has(r.id)) add.mutate(r);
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
          if (e.key === 'Escape') onClose();
          if (e.key === 'ArrowDown') setActive((a) => Math.min(a + 1, Math.max(items.length - 1, 0)));
          if (e.key === 'ArrowUp') setActive((a) => Math.max(a - 1, 0));
          if (e.key === 'Enter') {
            e.preventDefault();
            if (current >= 0) choose(items[current]);
            else if (items.length === 0 && query && results.isSuccess) create.mutate(query);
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
                    r.status === 'to_test' && <Badge className="ml-auto">{t('status.to_test')}</Badge>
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
                disabled={create.isPending}
                onClick={() => create.mutate(query)}
                className="flex h-8 w-full items-center gap-2 bg-primary-softer px-3 text-left text-sm font-medium text-primary pointer-coarse:h-11"
              >
                <Plus className="size-3.5" />
                {t('week.createRecipe', { q: query })}
              </button>
            </li>
          )}
        </ul>
      )}
    </div>
  );
}

function RegenerateDialog({
  proposal,
  onClose,
  onSubmit,
}: {
  proposal: Proposal | null;
  onClose: () => void;
  onSubmit: (instruction: string) => void;
}) {
  const t = useT();
  const [text, setText] = useState('');
  return (
    <Dialog
      open={!!proposal}
      onClose={onClose}
      title={t('week.regenerateTitle', { dish: proposal?.label ?? '' })}
    >
      <form
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          onSubmit(text);
          setText('');
        }}
      >
        <Field label={t('week.instruction')}>
          <Input
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder={t('week.instructionExample')}
            autoFocus
          />
        </Field>
        <div className="flex justify-end gap-2 pt-1">
          <Button onClick={onClose}>{t('common.cancel')}</Button>
          <Button type="submit" variant="primary">
            {t('week.regenerate')}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

/** A5 portrait menu for the kitchen wall: one row per day (its name on a yellow band), lunch and dinner columns of
 * fixed width, the dates of the week in small print. Colors are fixed: the night theme never reaches the paper. */
function PrintMenu({ week, byId }: { week: Week; byId: Map<number, Proposal> }) {
  const t = useT();
  const lang = useLang();
  const locale = lang === 'en' ? 'en-GB' : 'fr-FR';
  const days = [...new Set(week.slots.map((s) => s.day))];
  const dish = (s: Slot | undefined) => {
    if (!s?.covered) return '—';
    if (s.fixed) return s.fixed;
    if (s.proposal_id) return byId.get(s.proposal_id)?.label ?? '';
    return s.off_track;
  };
  const short = (iso: string) =>
    parseIsoDate(iso).toLocaleDateString(locale, { day: 'numeric', month: 'short' });
  const weekday = (iso: string) => parseIsoDate(iso).toLocaleDateString(locale, { weekday: 'long' });
  const cell = (s: Slot | undefined) => (
    <td className="border-b border-[#eadfc2] px-2 align-middle text-[10.5pt] leading-tight">
      <span className={s?.covered ? '' : 'text-[#b9ad8f]'}>{dish(s)}</span>
      {s?.event && <span className="mt-0.5 block text-[8pt] text-[#7a6a50] italic">{s.event}</span>}
    </td>
  );
  return (
    <div className="print-area hidden text-black print:block">
      <header className="mb-3 flex items-end justify-between">
        <h1 className="text-[15pt] font-semibold tracking-tight">
          <span className="page-title">{t('print.title')}</span>
        </h1>
        {days.length > 0 && (
          <p className="text-[8pt] text-[#7a6a50]">
            {t('print.range', { from: short(days[0]), to: short(days[days.length - 1]) })}
          </p>
        )}
      </header>
      <table className="w-full table-fixed border-collapse">
        <colgroup>
          <col className="w-[22%]" />
          <col className="w-[39%]" />
          <col className="w-[39%]" />
        </colgroup>
        <thead>
          <tr className="text-[8pt] tracking-[0.08em] text-[#7a6a50] uppercase">
            <th />
            <th className="px-2 pb-1 text-left font-semibold">{t('meal.lunch')}</th>
            <th className="px-2 pb-1 text-left font-semibold">{t('meal.dinner')}</th>
          </tr>
        </thead>
        <tbody>
          {days.map((d) => (
            <tr key={d} className="h-[21.5mm]">
              <th
                scope="row"
                className="border-b border-white bg-[#fff1c7] px-2 text-left text-[10pt] font-semibold capitalize"
              >
                {weekday(d)}
              </th>
              {cell(week.slots.find((s) => s.day === d && s.meal === 'lunch'))}
              {cell(week.slots.find((s) => s.day === d && s.meal === 'dinner'))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
