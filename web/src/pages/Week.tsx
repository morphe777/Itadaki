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
  Check,
  ChevronLeft,
  ChevronRight,
  GripVertical,
  Printer,
  RefreshCw,
  Sparkles,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Badge, Card } from '@/components/ui/card';
import { Dialog } from '@/components/ui/dialog';
import { Checkbox, Field, Input, Textarea } from '@/components/ui/input';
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
  const start = useWeekStart();
  const week = useWeek(start);
  const [error, setError] = useState('');
  const [regen, setRegen] = useState<Proposal | null>(null);

  const setWeek = (w: Week) => qc.setQueryData(['week', start], w);
  const onError = (e: Error) => setError(errorText(lang, e));
  // Autosave: every click is saved at once through the API.
  const patchSlot = useMutation({
    mutationFn: ({ id, data }: { id: number; data: Partial<Slot> }) =>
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
    onSuccess: setWeek,
    onError,
  });
  const runEngine = useMutation({
    mutationFn: (body: { replace_proposal_id?: number; instruction?: string }) =>
      api.post(`/weeks/${week.data?.id}/engine`, body),
    onSuccess: () => {
      setError('');
      qc.invalidateQueries({ queryKey: ['week', start] });
    },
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

  const onDragEnd = (e: DragEndEvent) => {
    if (!e.over) return;
    const proposalId = Number(String(e.active.id).replace('p-', ''));
    const slotId = Number(String(e.over.id).replace('s-', ''));
    patchSlot.mutate({ id: slotId, data: { proposal_id: proposalId } });
  };

  const go = (days: number) => navigate({ to: '/', search: { start: addDays(w.start_date, days) } });

  return (
    <DndContext sensors={sensors} onDragEnd={onDragEnd}>
      <div className="flex flex-col gap-4 print:hidden">
        <div className="flex flex-wrap items-center gap-2">
          <Button size="icon" aria-label={t('week.previous')} onClick={() => go(-7)}>
            <ChevronLeft className="size-4" />
          </Button>
          <h1 className="text-xl font-semibold">{t('week.title', { date: dayLabel(w.start_date, lang) })}</h1>
          <Button size="icon" aria-label={t('week.next')} onClick={() => go(7)}>
            <ChevronRight className="size-4" />
          </Button>
          <div className="ml-auto flex flex-wrap items-center gap-2">
            <Badge tone="primary" data-testid="counter">
              {t('week.counter', { placed: w.counter.placed, toFind: w.counter.to_find })}
            </Badge>
            <Badge>{t('week.kept', { kept: w.counter.kept })}</Badge>
            <Button onClick={() => window.confirm(t('week.confirmTypical')) && loadTypical.mutate()}>
              {t('week.loadTypical')}
            </Button>
            <Button onClick={() => window.print()}>
              <Printer className="size-4" />
              {t('week.print')}
            </Button>
          </div>
        </div>
        {error && (
          <p role="alert" className="rounded-md bg-danger-soft px-3 py-2 text-sm text-danger">
            {error}
          </p>
        )}
        <div className="grid gap-4 lg:grid-cols-[1fr_340px]">
          <WeekGrid week={w} byId={byId} onPatch={(id, data) => patchSlot.mutate({ id, data })} />
          <div className="flex flex-col gap-4">
            <Card className="flex flex-col gap-3">
              <div className="flex items-center gap-2">
                <Button
                  variant="primary"
                  disabled={running || missing === 0}
                  onClick={() => runEngine.mutate({})}
                  data-testid="run-engine"
                >
                  <Sparkles className="size-4" />
                  {running ? t('week.engineRunning') : t('week.runEngine', { count: missing })}
                </Button>
              </div>
              {w.last_run?.status === 'failed' && (
                <p className="text-sm text-danger">{t('week.engineFailed', { error: w.last_run.error })}</p>
              )}
              {w.engine_remarks.length > 0 && (
                <div className="text-sm">
                  <p className="font-medium">{t('week.remarks')}</p>
                  <ul className="list-disc pl-5 text-muted">
                    {w.engine_remarks.map((r) => (
                      <li key={r}>{r}</li>
                    ))}
                  </ul>
                </div>
              )}
            </Card>
            <ProposalsPanel
              week={w}
              placedIds={placedIds}
              onStatus={(id, status) => patchProposal.mutate({ id, status })}
              onRegenerate={setRegen}
              running={running}
            />
            <AddRecipe weekId={w.id} onAdded={setWeek} />
            <Card>
              <Field label={t('week.needs')}>
                <NeedsField value={w.needs} onSave={(needs) => patchWeek.mutate({ needs })} />
              </Field>
            </Card>
          </div>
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
  onPatch: (id: number, data: Partial<Slot>) => void;
}) {
  const lang = useLang();
  const t = useT();
  const days = useMemo(() => [...new Set(week.slots.map((s) => s.day))], [week.slots]);
  return (
    <div className="grid min-w-0 grid-cols-2 content-start gap-2 self-start sm:grid-cols-[88px_1fr_1fr]">
      <div className="hidden sm:block" />
      {(['lunch', 'dinner'] as const).map((meal) => (
        <div key={meal} className="text-center text-sm font-semibold">
          {t(`meal.${meal}`)}
        </div>
      ))}
      {days.map((d) => (
        <div key={d} className="contents">
          <div className="col-span-2 pt-2 text-sm font-medium capitalize text-muted sm:col-span-1">
            {dayLabel(d, lang)}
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
      ))}
    </div>
  );
}

function SlotCell({
  slot,
  byId,
  onPatch,
}: {
  slot: Slot;
  byId: Map<number, Proposal>;
  onPatch: (id: number, data: Partial<Slot>) => void;
}) {
  const t = useT();
  const { isOver, setNodeRef } = useDroppable({
    id: `s-${slot.id}`,
    disabled: !slot.covered || !!slot.fixed,
  });
  const placed = slot.proposal_id ? byId.get(slot.proposal_id) : undefined;
  const [offTrack, setOffTrack] = useState(slot.off_track);
  const [event, setEvent] = useState(slot.event);
  useEffect(() => setOffTrack(slot.off_track), [slot.off_track]);
  useEffect(() => setEvent(slot.event), [slot.event]);
  return (
    <div
      ref={setNodeRef}
      data-testid={`slot-${slot.position}`}
      className={cn(
        'flex min-h-24 flex-col gap-2 rounded-md border p-2 text-sm',
        slot.covered ? 'border-border bg-surface' : 'border-dashed border-border bg-transparent opacity-60',
        isOver && 'border-primary ring-2 ring-primary',
      )}
    >
      <div className="flex items-center gap-2">
        <Checkbox
          checked={slot.covered}
          aria-label={t('week.covered')}
          onChange={(e) => onPatch(slot.id, { covered: e.target.checked })}
        />
        {slot.covered && (
          <label className="ml-auto flex items-center gap-1 text-xs text-muted">
            {t('week.guests')}
            <Input
              type="number"
              min={0}
              max={50}
              className="h-8 w-14 px-2"
              value={slot.guests}
              onChange={(e) => onPatch(slot.id, { guests: Number(e.target.value) })}
            />
          </label>
        )}
      </div>
      {slot.covered && slot.fixed && <Badge tone="primary">{slot.fixed}</Badge>}
      {slot.covered && !slot.fixed && placed && (
        <div className="flex items-start gap-1">
          <DishChip proposal={placed} />
          <button
            type="button"
            aria-label={t('week.unplace')}
            className="mt-1 text-muted hover:text-danger"
            onClick={() => onPatch(slot.id, { proposal_id: null })}
          >
            <X className="size-4" />
          </button>
        </div>
      )}
      {slot.covered && !slot.fixed && !placed && (
        <Input
          className="h-8 px-2 text-xs"
          placeholder={t('week.offTrack')}
          value={offTrack}
          onChange={(e) => setOffTrack(e.target.value)}
          onBlur={() => offTrack !== slot.off_track && onPatch(slot.id, { off_track: offTrack })}
          onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
        />
      )}
      {slot.covered && (
        <Input
          className="mt-auto h-8 px-2 text-xs"
          placeholder={t('week.event')}
          value={event}
          onChange={(e) => setEvent(e.target.value)}
          onBlur={() => event !== slot.event && onPatch(slot.id, { event })}
          onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
        />
      )}
    </div>
  );
}

function DishChip({ proposal }: { proposal: Proposal }) {
  const t = useT();
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({
    id: `p-${proposal.id}`,
  });
  return (
    <button
      type="button"
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform) }}
      className={cn(
        'flex flex-1 touch-none items-start gap-1 rounded-md border border-primary/40 bg-primary-soft px-2 py-1 text-left',
        isDragging && 'z-10 shadow-lg',
      )}
      {...listeners}
      {...attributes}
      aria-label={t('week.dragDish', { dish: proposal.label })}
    >
      <GripVertical className="mt-0.5 size-4 shrink-0 text-primary" />
      <span className="font-medium">{proposal.label}</span>
    </button>
  );
}

function ProposalsPanel({
  week,
  placedIds,
  onStatus,
  onRegenerate,
  running,
}: {
  week: Week;
  placedIds: Set<number>;
  onStatus: (id: number, status: Proposal['status']) => void;
  onRegenerate: (p: Proposal) => void;
  running: boolean;
}) {
  const t = useT();
  const groups: { key: string; items: Proposal[] }[] = [
    { key: 'week.toDecide', items: week.proposals.filter((p) => p.status === 'proposed' && !p.bonus) },
    {
      key: 'week.keptToPlace',
      items: week.proposals.filter((p) => p.status === 'kept' && !placedIds.has(p.id)),
    },
    { key: 'week.bonus', items: week.proposals.filter((p) => p.status === 'proposed' && p.bonus) },
    { key: 'week.rejected', items: week.proposals.filter((p) => p.status === 'rejected') },
  ];
  return (
    <Card className="flex flex-col gap-4">
      {groups.map((g) =>
        g.items.length === 0 ? null : (
          <section key={g.key} className="flex flex-col gap-2">
            <h2 className="text-sm font-semibold">{t(g.key)}</h2>
            {g.items.map((p) => (
              <div
                key={p.id}
                className="flex flex-col gap-1 rounded-md border border-border p-2"
                data-testid="proposal"
              >
                <div className="flex items-start gap-2">
                  {p.status === 'rejected' ? (
                    <span className="flex-1 text-muted line-through">{p.label}</span>
                  ) : (
                    <DishChip proposal={p} />
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-1">
                  <Badge tone={p.source === 'new' ? 'primary' : 'neutral'}>{t(`source.${p.source}`)}</Badge>
                  {p.recipe_status === 'to_test' && <Badge tone="primary">{t('status.to_test')}</Badge>}
                  {p.recipe_status === 'validated' && <Badge tone="success">{t('status.validated')}</Badge>}
                  <span className="ml-auto flex gap-1">
                    {p.status !== 'kept' && (
                      <Button
                        size="sm"
                        variant="success"
                        aria-label={t('week.keep')}
                        onClick={() => onStatus(p.id, 'kept')}
                      >
                        <Check className="size-4" />
                      </Button>
                    )}
                    {p.status !== 'rejected' && (
                      <Button
                        size="sm"
                        aria-label={t('week.reject')}
                        onClick={() => onStatus(p.id, 'rejected')}
                      >
                        <X className="size-4" />
                      </Button>
                    )}
                    {p.status !== 'rejected' && (
                      <Button
                        size="sm"
                        aria-label={t('week.regenerate')}
                        disabled={running}
                        onClick={() => onRegenerate(p)}
                      >
                        <RefreshCw className="size-4" />
                      </Button>
                    )}
                  </span>
                </div>
                {p.reason && p.status !== 'rejected' && <p className="text-xs text-muted">{p.reason}</p>}
              </div>
            ))}
          </section>
        ),
      )}
      {week.proposals.length === 0 && <p className="text-sm text-muted">{t('week.noProposal')}</p>}
    </Card>
  );
}

function AddRecipe({ weekId, onAdded }: { weekId: number; onAdded: (w: Week) => void }) {
  const t = useT();
  const [q, setQ] = useState('');
  const results = useQuery({
    queryKey: ['recipes', q],
    queryFn: () => api.get<Recipe[]>(`/recipes?q=${encodeURIComponent(q)}`),
    enabled: q.trim().length >= 2,
  });
  const add = useMutation({
    mutationFn: (recipeId: number) => api.post<Week>(`/weeks/${weekId}/proposals`, { recipe_id: recipeId }),
    onSuccess: (w) => {
      onAdded(w);
      setQ('');
    },
  });
  return (
    <Card className="flex flex-col gap-2">
      <Field label={t('week.addRecipe')}>
        <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('week.searchRecipe')} />
      </Field>
      {(results.data ?? [])
        .filter((r) => r.status !== 'failed')
        .slice(0, 8)
        .map((r) => (
          <Button key={r.id} variant="ghost" className="justify-start" onClick={() => add.mutate(r.id)}>
            + {r.name}
          </Button>
        ))}
    </Card>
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
        <div className="flex justify-end gap-2">
          <Button onClick={onClose}>{t('common.cancel')}</Button>
          <Button type="submit" variant="primary">
            {t('week.regenerate')}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

/** A5 menu, printed in last: one line per day, lunch and dinner. */
function PrintMenu({ week, byId }: { week: Week; byId: Map<number, Proposal> }) {
  const t = useT();
  const lang = useLang();
  const days = [...new Set(week.slots.map((s) => s.day))];
  const dish = (s: Slot | undefined) => {
    if (!s?.covered) return '';
    if (s.fixed) return s.fixed;
    if (s.proposal_id) return byId.get(s.proposal_id)?.label ?? '';
    return s.off_track;
  };
  return (
    <div className="print-area hidden text-[11pt] text-black print:block">
      <h1 className="mb-2 text-lg font-semibold">
        {t('week.title', { date: dayLabel(week.start_date, lang) })}
      </h1>
      <table className="w-full border-collapse">
        <thead>
          <tr>
            <th className="border px-2 py-1 text-left" />
            <th className="border px-2 py-1 text-left">{t('meal.lunch')}</th>
            <th className="border px-2 py-1 text-left">{t('meal.dinner')}</th>
          </tr>
        </thead>
        <tbody>
          {days.map((d) => (
            <tr key={d}>
              <td className="border px-2 py-1 capitalize">{dayLabel(d, lang)}</td>
              <td className="border px-2 py-1">
                {dish(week.slots.find((s) => s.day === d && s.meal === 'lunch'))}
              </td>
              <td className="border px-2 py-1">
                {dish(week.slots.find((s) => s.day === d && s.meal === 'dinner'))}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
