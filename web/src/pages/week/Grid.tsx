import { useDraggable, useDroppable } from '@dnd-kit/core';
import {
  BriefcaseBusiness,
  Check,
  GripVertical,
  Loader2,
  Lock,
  LockOpen,
  MoreHorizontal,
  NotebookPen,
  Package,
  PartyPopper,
  Pencil,
  Plus,
  Sparkles,
  Trash2,
  Users,
  UtensilsCrossed,
  X,
} from 'lucide-react';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { DishPreview, type PreviewDish } from '@/components/DishPreview';
import { countryName, Flag } from '@/components/Flag';
import { ProfileIcon } from '@/components/ProfileIcon';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Popover, PopoverAnchor, PopoverContent } from '@/components/ui/popover';
import { Tip } from '@/components/ui/tooltip';
import { useLang, useT } from '@/i18n';
import type { Proposal, Slot, Week } from '@/lib/api';
import { useConfig } from '@/lib/hooks';
import { cn, parseIsoDate } from '@/lib/utils';
import { GuestsEditor, LunchboxEditor } from './Guests';
import { OtherDish } from './OtherDish';
import type { SlotPatch } from './shared';
import { free, rowProposal } from './stats';

/** Engine sources: a placed dish from them shows the « ajouté » badge (not a recipe added by hand). */
const ENGINE_SOURCES = new Set(['known', 'new', 'plate', 'base']);

export interface GridProps {
  week: Week;
  byId: Map<number, Proposal>;
  /** The meals (positions) to light up: those of the remark under the pointer. */
  pointed: number[];
  running: boolean;
  /** The engine runs, for the week or for one meal: no other run. */
  busy: boolean;
  /** R-MENU-01: this meal alone proposed again, with an instruction. */
  onRedo: (slot: Slot) => void;
  onPatch: (slot: Slot, data: SlotPatch) => void;
  onSelect: (p: Proposal) => void;
  /** wish: what the family would rather have, '' = any other dish. */
  onOther: (p: Proposal, wish: string) => void;
  onReject: (p: Proposal) => void;
  /** R-PLATE-01 */
  onEditPlate: (p: Proposal) => void;
  renderChooser: (slot: Slot, close: () => void) => ReactNode;
}

/** The meals table: one row per day, MIDI and SOIR columns of the same width. As high as the cards on its right. */
export function WeekGrid(props: GridProps) {
  const t = useT();
  const lang = useLang();
  const { week } = props;
  const days = [...new Set(week.slots.map((s) => s.day))];
  const locale = lang === 'en' ? 'en-GB' : 'fr-FR';
  return (
    <div
      className="flex min-w-0 flex-col overflow-hidden rounded-[20px] border border-border bg-surface"
      data-testid="week-grid"
    >
      <div className="grid grid-cols-[64px_minmax(0,1fr)_minmax(0,1fr)] bg-band text-2xs font-semibold tracking-[0.08em] text-band-foreground uppercase">
        <div />
        <div className="px-3 py-2">{t('meal.lunch')}</div>
        <div className="px-3 py-2">{t('meal.dinner')}</div>
      </div>
      {days.map((d) => {
        const date = parseIsoDate(d);
        const weekend = date.getDay() === 0 || date.getDay() === 6;
        return (
          <div
            key={d}
            className="grid min-h-[68px] shrink-0 grow grid-cols-[64px_minmax(0,1fr)_minmax(0,1fr)] border-t border-border"
          >
            <div className={cn('flex flex-col items-center justify-center py-2', weekend && 'text-primary')}>
              <span
                className={cn('text-2xs font-semibold tracking-wider uppercase', weekend ? '' : 'text-muted')}
              >
                {date.toLocaleDateString(locale, { weekday: 'short' }).replace('.', '')}
              </span>
              <span className="font-display text-[22px] leading-6 font-bold tabular">{date.getDate()}</span>
            </div>
            {(['lunch', 'dinner'] as const).map((meal) => {
              const slot = week.slots.find((s) => s.day === d && s.meal === meal);
              return slot ? (
                <SlotCell key={slot.id} slot={slot} {...props} />
              ) : (
                // Before the first meal of the week or after the last one: a cell like the others, hardly seen.
                <div
                  key={meal}
                  className="flex items-center border-l border-border px-3 py-2 text-xs text-subtle opacity-60"
                  data-testid="out-of-week"
                >
                  {t('wk.outOfWeek')}
                </div>
              );
            })}
          </div>
        );
      })}
    </div>
  );
}

function SlotCell({
  slot,
  week,
  byId,
  pointed,
  running,
  onPatch,
  onSelect,
  onOther,
  onReject,
  busy,
  onRedo,
  onEditPlate,
  renderChooser,
}: GridProps & { slot: Slot }) {
  const t = useT();
  const [choosing, setChoosing] = useState(false);
  const [editing, setEditing] = useState<null | 'guests' | 'work' | 'note'>(null);
  const noteForm = useRef<HTMLFormElement>(null);
  const [menuAt, setMenuAt] = useState<{ x: number; y: number } | null>(null); // right click
  const { isOver, setNodeRef } = useDroppable({
    id: `s-${slot.id}`,
    disabled: !slot.covered || !!slot.fixed,
  });
  const placed = slot.proposal_id ? byId.get(slot.proposal_id) : undefined;
  const pending = rowProposal(slot, week.proposals);
  const isFree = free(slot);
  const profile = useConfig().data?.profiles.find((p) => p.id === slot.profile);
  // Like tags: on the line of the country and the guests, never on a line of their own.
  const evening = week.slots.find((s) => s.id === slot.lunchbox_from);
  const lunchbox =
    evening && (evening.fixed || (evening.proposal_id && byId.get(evening.proposal_id)?.label));
  const tags = (slot.lunchboxes > 0 ||
    (slot.covered && ((!slot.fixed && profile) || slot.leftovers_for > 0 || slot.event))) && (
    <>
      {slot.lunchboxes > 0 && (
        <Tip
          title={t('work.for', { n: slot.lunchboxes })}
          label={lunchbox || t(evening ? 'work.toChoose' : 'work.nothing')}
        >
          <span
            className={cn('flex shrink-0 items-center gap-1', !evening && 'font-medium text-danger')}
            data-testid="lunchbox"
          >
            <BriefcaseBusiness className="size-3.5 shrink-0" aria-hidden="true" />
            {t('work.for', { n: slot.lunchboxes })}
          </span>
        </Tip>
      )}
      {slot.covered && !slot.fixed && profile && (
        <span className="flex shrink-0 items-center gap-1">
          <ProfileIcon icon={profile.icon} className="size-3.5 shrink-0" />
          {profile.name}
        </span>
      )}
      {slot.covered && slot.leftovers_for > 0 && (
        <span className="flex shrink-0 items-center gap-1">
          <Package className="size-3.5 shrink-0" aria-hidden="true" />
          {t('wk.leftovers', { n: slot.leftovers_for })}
        </span>
      )}
      {slot.covered && slot.event && (
        <span className="flex min-w-0 items-center gap-1 font-medium text-primary">
          <PartyPopper className="size-3.5 shrink-0" aria-hidden="true" />
          <span className="truncate">{slot.event}</span>
        </span>
      )}
    </>
  );
  const dish = placed ?? (slot.fixed || slot.off_track ? undefined : pending); // the one a plate can be changed on
  const ownLine = !!(slot.fixed || placed || (pending && !running && !slot.off_track)); // the dish shows them itself

  let body: ReactNode;
  if (!slot.covered) {
    body =
      slot.lunchboxes > 0 && lunchbox ? (
        <span className="text-sm font-medium">{lunchbox}</span>
      ) : (
        <span className="text-[13px] text-subtle">{t('wk.notHome')}</span>
      );
  } else if (slot.fixed) {
    body = (
      <Dish
        about={{ description: slot.description }}
        photo={slot.photo_url}
        country={slot.country}
        name={slot.fixed}
        guests={slot.guests}
        tags={tags}
        icon={<Lock className="size-3.5 shrink-0 text-subtle" aria-label={t('wk.fixed')} />}
      />
    );
  } else if (placed) {
    body = <PlacedDish proposal={placed} slot={slot} tags={tags} />;
  } else if (slot.off_track) {
    body = (
      <span className="flex items-center gap-2 text-sm text-muted italic">
        <NotebookPen className="size-4 shrink-0 text-subtle" aria-hidden="true" />
        {slot.off_track}
      </span>
    );
  } else if (running) {
    body = (
      <div className="flex h-12 items-center gap-2 rounded-xl border border-dashed border-border-strong px-3 text-sm text-muted">
        <Loader2 className="size-4 text-primary motion-safe:animate-spin" aria-hidden="true" />
        {t('wk.searching')}
      </div>
    );
  } else if (pending) {
    body = (
      <PendingRow
        p={pending}
        tags={tags}
        onEdit={pending.kind === 'plate' ? () => onEditPlate(pending) : undefined}
        onSelect={onSelect}
        onOther={onOther}
        onReject={onReject}
        busy={busy}
      />
    );
  } else {
    body = (
      <Popover open={choosing} onOpenChange={setChoosing}>
        <PopoverAnchor asChild>
          <button
            type="button"
            onClick={() => setChoosing(true)}
            className="flex h-12 w-full items-center gap-1.5 rounded-xl border border-dashed border-border-strong px-3 text-left text-sm text-muted transition-colors hover:border-primary-border hover:bg-primary-softer hover:text-primary"
          >
            <Plus className="size-4 shrink-0" aria-hidden="true" />
            {t('wk.choose')}
          </button>
        </PopoverAnchor>
        <PopoverContent align="start" className="w-80">
          {renderChooser(slot, () => setChoosing(false))}
        </PopoverContent>
      </Popover>
    );
  }

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: a shortcut; the keyboard has the three dots, same menu
    <div
      ref={setNodeRef}
      data-testid={`slot-${slot.position}`}
      data-drop={`s-${slot.id}`}
      data-free={isFree || undefined}
      data-pointed={pointed.includes(slot.position) || undefined}
      onContextMenu={(e) => {
        // Not from a window opened by the cell, nor from a long press, which drags the dish.
        const touch = (e.nativeEvent as PointerEvent).pointerType === 'touch';
        if (touch || !e.currentTarget.contains(e.target as Node)) return;
        e.preventDefault();
        setMenuAt({ x: e.clientX, y: e.clientY });
      }}
      className={cn(
        'group relative flex min-w-0 flex-col justify-center gap-1 border-l border-border px-3 py-2 transition-[outline-color]',
        pointed.includes(slot.position) &&
          'z-10 rounded-xl bg-primary-soft outline-2 outline-offset-[-3px] outline-primary',
        isOver && 'z-10 rounded-xl outline-2 outline-offset-[-3px] outline-primary',
      )}
    >
      <div className="flex min-w-0 items-center gap-1">
        <div className="min-w-0 flex-1">{body}</div>
        {!ownLine && tags && (
          <div className="flex max-w-[45%] items-center gap-2 pl-1 text-xs text-muted">{tags}</div>
        )}
        {/* R-PLATE-01: a placed plate stays open to change, with the same pencil as a proposal */}
        {placed?.kind === 'plate' && !busy && (
          <Tip title={t('plate.edit')} label={t('tip.editPlate')}>
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label={t('plate.edit')}
              onClick={() => onEditPlate(placed)}
            >
              <Pencil />
            </Button>
          </Tip>
        )}
        {slot.covered && slot.fixed && (
          <Tip title={t('wk.freeFixed')} label={t('tip.freeFixed')}>
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label={t('wk.freeFixed')}
              onClick={() => onPatch(slot, { fixed: '' })}
            >
              <LockOpen />
            </Button>
          </Tip>
        )}
        <Popover open={editing !== null} onOpenChange={(o) => !o && setEditing(null)}>
          <PopoverAnchor asChild>
            <span className="flex">
              <SlotMenu
                at={menuAt}
                onAtClose={() => setMenuAt(null)}
                slot={slot}
                hasDish={!!placed}
                onPatch={(data) => onPatch(slot, data)}
                onEdit={setEditing}
                onRedo={slot.fixed || slot.off_track || busy ? undefined : () => onRedo(slot)}
                redoLabel={t(placed || pending ? 'wk.redo' : 'wk.redoFree')}
                onEditPlate={dish?.kind === 'plate' && !busy ? () => onEditPlate(dish) : undefined}
              />
            </span>
          </PopoverAnchor>
          {/* R-DIALOG-01: a click outside saves the note too */}
          <PopoverContent
            align="end"
            className="w-72"
            onPointerDownOutside={() => noteForm.current?.requestSubmit()}
            onFocusOutside={(e) => e.preventDefault()} // the menu that opened it gives the focus back: not a click
          >
            {editing === 'guests' && (
              <GuestsEditor
                slot={slot}
                onChange={(guests) => onPatch(slot, { guests })}
                onLeftovers={(leftovers) => onPatch(slot, { leftovers })}
              />
            )}
            {editing === 'work' && (
              <LunchboxEditor slot={slot} onChange={(lunchboxes) => onPatch(slot, { lunchboxes })} />
            )}
            {editing === 'note' && (
              <NoteEditor
                form={noteForm}
                slot={slot}
                onSave={(data) => onPatch(slot, data)}
                onDone={() => setEditing(null)}
              />
            )}
          </PopoverContent>
        </Popover>
      </div>
    </div>
  );
}

/** Photo (or a sand tile with cutlery), name, flag + country · guests. The photo opens a preview of the dish. */
function Dish({
  about,
  photo,
  country,
  name,
  guests,
  tags,
  icon,
  badge,
}: {
  about: Omit<PreviewDish, 'name' | 'photo_url' | 'country'>;
  photo: string;
  country: string;
  name: string;
  guests: number;
  tags?: ReactNode;
  icon?: ReactNode;
  badge?: ReactNode;
}) {
  const t = useT();
  const lang = useLang();
  return (
    <span className="flex min-w-0 items-center gap-3">
      <DishPreview dish={{ ...about, name, photo_url: photo, country }} className="flex shrink-0">
        {photo ? (
          <img src={photo} alt="" loading="lazy" className="h-12 w-[64px] shrink-0 rounded-lg object-cover" />
        ) : (
          <span
            aria-hidden="true"
            className="inline-flex h-12 w-[64px] shrink-0 items-center justify-center rounded-lg bg-surface-sunken text-placeholder"
          >
            <UtensilsCrossed className="size-5" />
          </span>
        )}
      </DishPreview>
      <span className="flex min-w-0 flex-col">
        <span className="flex items-center gap-1.5 text-sm leading-5 font-semibold">
          {icon}
          <span className="break-words">{name}</span>
          {badge}
        </span>
        <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted">
          {country && (
            <>
              <Flag code={country} />
              <span className="truncate">{countryName(country, lang)}</span>
              <span aria-hidden="true">·</span>
            </>
          )}
          <span className="shrink-0 tabular">{t('wk.persons', { n: guests })}</span>
          {tags && <span aria-hidden="true">·</span>}
          {tags}
        </span>
      </span>
    </span>
  );
}

function PlacedDish({ proposal, slot, tags }: { proposal: Proposal; slot: Slot; tags: ReactNode }) {
  const t = useT();
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({ id: `p-${proposal.id}` });
  return (
    <button
      type="button"
      ref={setNodeRef}
      className={cn(
        'block w-full cursor-grab text-left touch-none rounded-lg active:cursor-grabbing',
        isDragging && 'opacity-40',
      )}
      {...listeners}
      {...attributes}
      aria-label={t('wk.drag', { dish: proposal.label })}
      data-testid="placed"
    >
      <Dish
        about={proposal}
        photo={slot.photo_url || proposal.photo_url}
        country={proposal.country}
        name={proposal.label}
        guests={slot.guests}
        tags={tags}
        badge={
          ENGINE_SOURCES.has(proposal.source) ? (
            <span className="rounded-full border border-success-border bg-success-soft px-1.5 text-2xs font-medium text-success">
              {t('wk.added')}
            </span>
          ) : undefined
        }
      />
    </button>
  );
}

/** A proposal in its row: dashed frame, « PROPOSITION », the dish, ✓ ↻ ✕. */
function PendingRow({
  p,
  tags,
  onEdit,
  onSelect,
  onOther,
  onReject,
  busy,
}: {
  p: Proposal;
  tags: ReactNode;
  /** Only for a composed plate. */
  onEdit?: () => void;
  onSelect: (p: Proposal) => void;
  onOther: (p: Proposal, wish: string) => void;
  onReject: (p: Proposal) => void;
  /** The engine runs: it cannot be asked for something else. */
  busy: boolean;
}) {
  const t = useT();
  return (
    <div
      data-testid="row-proposal"
      className="flex min-w-0 items-center gap-2 rounded-xl border border-dashed border-primary-border bg-primary-softer px-3 py-1.5"
    >
      <div className="flex min-w-0 flex-1 flex-col">
        <span className="flex min-w-0 items-center gap-2 text-xs text-muted">
          <span className="shrink-0 text-2xs font-semibold tracking-[0.08em] text-primary uppercase">
            {t('wk.proposal')}
          </span>
          {tags}
        </span>
        <DishPreview
          dish={{ ...p, name: p.label }}
          className="flex items-center gap-1.5 self-start text-sm font-semibold"
        >
          <Flag code={p.country} />
          <span className="break-words">{p.label}</span>
        </DishPreview>
      </div>
      <Tip title={t('wk.select')} label={t('tip.select')}>
        <Button size="icon-sm" variant="primary" aria-label={t('wk.select')} onClick={() => onSelect(p)}>
          <Check />
        </Button>
      </Tip>
      {onEdit && (
        <Tip title={t('plate.edit')} label={t('tip.editPlate')}>
          <Button size="icon-sm" variant="ghost" aria-label={t('plate.edit')} onClick={onEdit}>
            <Pencil />
          </Button>
        </Tip>
      )}
      <OtherDish busy={busy} onOther={(wish) => onOther(p, wish)} />
      <Tip title={t('wk.reject')} label={t('tip.reject')}>
        <Button size="icon-sm" variant="danger-ghost" aria-label={t('wk.reject')} onClick={() => onReject(p)}>
          <X />
        </Button>
      </Tip>
    </div>
  );
}

/** ⋯ menu of a meal: at home or not, guests, meal outside tracking and event, remove the dish. */
function SlotMenu({
  at,
  onAtClose,
  slot,
  hasDish,
  onPatch,
  onEdit,
  onRedo,
  redoLabel,
  onEditPlate,
}: {
  slot: Slot;
  hasDish: boolean;
  onRedo?: () => void;
  redoLabel: string;
  /** Only for a composed plate. */
  /** Where the right click was, null = none. */
  at: { x: number; y: number } | null;
  onAtClose: () => void;
  onEditPlate?: () => void;
  onPatch: (data: SlotPatch) => void;
  onEdit: (what: 'guests' | 'work' | 'note') => void;
}) {
  const t = useT();
  const profiles = useConfig().data?.profiles ?? [];
  const current = profiles.find((p) => p.id === slot.profile);
  const editing = useRef(false); // a small window opens: the focus goes to it, not back to the menu button
  const edit = (what: 'guests' | 'work' | 'note') => {
    editing.current = true;
    onEdit(what);
  };
  const items = (align: 'start' | 'end') => (
    <DropdownMenuContent
      align={align}
      onCloseAutoFocus={(e) => {
        if (editing.current) e.preventDefault();
        editing.current = false;
      }}
    >
      <DropdownMenuItem onSelect={() => onPatch({ covered: !slot.covered })}>
        {slot.covered ? <X /> : <Check />}
        {slot.covered ? t('wk.setNotHome') : t('wk.setHome')}
      </DropdownMenuItem>
      {slot.meal === 'lunch' && (
        <DropdownMenuItem onSelect={() => edit('work')}>
          <BriefcaseBusiness />
          {t('work.menu', { n: slot.lunchboxes })}
        </DropdownMenuItem>
      )}
      {slot.covered && (
        <>
          <DropdownMenuItem onSelect={() => edit('guests')}>
            <Users />
            {t('wk.guests', {
              n: slot.leftovers_for ? `${slot.guests} + ${slot.leftovers_for}` : slot.guests,
            })}
          </DropdownMenuItem>
          {!slot.fixed && (
            <DropdownMenuItem onSelect={() => edit('note')}>
              <NotebookPen />
              {slot.off_track ? t('wk.offTrack').replace('…', '') : t('wk.offTrack')}
            </DropdownMenuItem>
          )}
          {!slot.fixed && (
            <DropdownMenuSub>
              <DropdownMenuSubTrigger>
                {current ? <ProfileIcon icon={current.icon} /> : <UtensilsCrossed />}
                {t('wk.profile', { name: current?.name ?? t('profile.none') })}
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent>
                {[{ id: '', name: t('profile.none') }, ...profiles].map((p) => (
                  <DropdownMenuItem key={p.id} onSelect={() => onPatch({ profile: p.id })}>
                    {p.id === (current?.id ?? '') ? <Check /> : <span className="size-4" />}
                    {p.name}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuSubContent>
            </DropdownMenuSub>
          )}
          {slot.fixed ? (
            <DropdownMenuItem onSelect={() => onPatch({ fixed: '' })}>
              <LockOpen />
              {t('wk.freeFixed')}
            </DropdownMenuItem>
          ) : (
            slot.typical_fixed && (
              <DropdownMenuItem onSelect={() => onPatch({ fixed: null })}>
                <Lock />
                {t('wk.refix', { dish: slot.typical_fixed })}
              </DropdownMenuItem>
            )
          )}
          {onRedo && (
            <DropdownMenuItem onSelect={onRedo}>
              <Sparkles />
              {redoLabel}
            </DropdownMenuItem>
          )}
          {onEditPlate && (
            <DropdownMenuItem onSelect={onEditPlate}>
              <UtensilsCrossed />
              {t('plate.edit')}
            </DropdownMenuItem>
          )}
          {(hasDish || slot.off_track) && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                className="text-danger"
                onSelect={() => onPatch(hasDish ? { proposal_id: null } : { off_track: '' })}
              >
                <Trash2 />
                {hasDish ? t('wk.remove') : t('wk.clearOffTrack')}
              </DropdownMenuItem>
            </>
          )}
        </>
      )}
    </DropdownMenuContent>
  );
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label={t('wk.menu')}
            data-testid="slot-menu"
            className="opacity-0 group-focus-within:opacity-100 group-hover:opacity-100 data-[state=open]:opacity-100 pointer-coarse:opacity-100"
          >
            <MoreHorizontal />
          </Button>
        </DropdownMenuTrigger>
        {items('end')}
      </DropdownMenu>
      {/* The same menu by a right click anywhere in the cell, at the pointer. Not modal: a right click on another meal
        goes straight to its menu. */}
      <DropdownMenu modal={false} open={at !== null} onOpenChange={(o) => !o && onAtClose()}>
        <DropdownMenuTrigger asChild>
          <span
            aria-hidden="true"
            className="pointer-events-none fixed size-0"
            style={{ left: at?.x, top: at?.y }}
          />
        </DropdownMenuTrigger>
        {items('start')}
      </DropdownMenu>
    </>
  );
}

/** Meal outside tracking and event: two free texts, saved together. */
function NoteEditor({
  form,
  slot,
  onSave,
  onDone,
}: {
  form: React.RefObject<HTMLFormElement | null>;
  slot: Slot;
  onSave: (data: SlotPatch) => void;
  onDone: () => void;
}) {
  const t = useT();
  const [offTrack, setOffTrack] = useState(slot.off_track);
  const [event, setEvent] = useState(slot.event);
  useEffect(() => {
    setOffTrack(slot.off_track);
    setEvent(slot.event);
  }, [slot.off_track, slot.event]);
  return (
    <form
      ref={form}
      className="flex flex-col gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (offTrack !== slot.off_track || event !== slot.event) onSave({ off_track: offTrack, event });
        onDone();
      }}
    >
      <label className="flex flex-col gap-1 text-xs text-muted">
        {t('wk.offTrackLabel')}
        <Input autoFocus value={offTrack} onChange={(e) => setOffTrack(e.target.value)} />
      </label>
      <label className="flex flex-col gap-1 text-xs text-muted">
        {t('wk.eventLabel')}
        <Input value={event} onChange={(e) => setEvent(e.target.value)} />
      </label>
      <Button type="submit" size="sm" variant="primary" className="self-end">
        {t('wk.save')}
      </Button>
    </form>
  );
}

/** The card shown under the pointer while dragging. */
export function DragPreview({ proposal }: { proposal: Proposal }) {
  return (
    <div className="flex max-w-72 items-center gap-2 rounded-xl border border-border bg-surface-raised px-3 py-2 text-sm font-semibold shadow-lg">
      <GripVertical className="size-4 shrink-0 text-subtle" aria-hidden="true" />
      <Flag code={proposal.country} />
      <span className="break-words">{proposal.label}</span>
    </div>
  );
}
