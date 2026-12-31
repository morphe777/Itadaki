import { Link } from '@tanstack/react-router';
import {
  ArrowLeft,
  ArrowLeftRight,
  BookOpen,
  Check,
  CookingPot,
  Minus,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Undo2,
  Users,
  UtensilsCrossed,
} from 'lucide-react';
import { useState } from 'react';
import { SheetRow, sheet } from '@/components/DisplaySheet';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { useToast } from '@/components/ui/toast';
import { useLang, useT } from '@/i18n';
import type { Week } from '@/lib/api';
import { useRecipes } from '../recipes/DishList';
import { WishField } from '../week/OtherDish';
import { dayMeal, type SlotPatch, useWeekActions } from '../week/shared';
import { rowProposal } from '../week/stats';
import { type MealView, mealsOf } from './meals';

const ELSEWHERE = ['restaurant', 'friends', 'leftovers', 'delivery'];

/** What one changes of a meal away from home, or together in the kitchen: how many, when, or what. ai: a dish can be
 * asked to the AI, for this meal alone, and what waits for a choice is shown (R-VIEW-02). */
export function MealSheet({
  week,
  start,
  meal,
  ai = false,
  onClose,
}: {
  week: Week;
  start: string;
  meal: MealView;
  ai?: boolean;
  onClose: () => void;
}) {
  const t = useT();
  const lang = useLang();
  const toast = useToast();
  const a = useWeekActions(week, start);
  const [step, setStep] = useState<'' | 'swap' | 'else' | 'choose' | 'ask'>('');
  const [wish, setWish] = useState('');
  const { slot } = meal;
  const waiting = ai ? rowProposal(slot, week.proposals) : undefined;
  const proposal = meal.proposal ?? waiting;
  const running = week.last_run?.status === 'running';
  const patch = (data: SlotPatch, id = slot.id) => a.patchSlot.mutateAsync({ id, data });
  /** Said on the screen by the mutation when it fails; then the sheet stays open. */
  const act = (work: () => Promise<unknown>, said: string, undo?: () => Promise<unknown>) =>
    work().then(
      () => {
        toast(
          said,
          undo && { action: { label: t('common.undo'), run: () => undo().catch(() => undefined) } },
        );
        onClose();
      },
      (e) => console.warn('meal not changed', e),
    );
  const busy =
    a.patchSlot.isPending ||
    a.other.isPending ||
    a.addRecipe.isPending ||
    a.select.isPending ||
    a.run.isPending;
  const title = meal.label || waiting?.label || dayMeal(slot, lang, t);

  const other = () =>
    act(async () => {
      if (!proposal) return;
      const before = new Set(week.proposals.map((p) => p.id));
      const w = await a.other.mutateAsync(proposal);
      const found = w.proposals.find((p) => !before.has(p.id) && p.planned_position === slot.position);
      if (found) await patch({ proposal_id: found.id });
    }, t('meal.changed'));

  const back = (
    <Button className="mb-2" variant="ghost" onClick={() => setStep('')}>
      <ArrowLeft />
      {t('common.back')}
    </Button>
  );
  return (
    <Dialog
      open
      onClose={onClose}
      title={title}
      className={sheet(step === 'else' || step === 'choose' || step === 'ask')}
    >
      {step === '' && (
        <div className="-my-2 flex flex-col">
          {(meal.label || waiting) && (
            <p className="pb-1 text-[14px] text-muted">
              {[dayMeal(slot, lang, t), waiting && t('meal.waiting')].filter(Boolean).join(' · ')}
            </p>
          )}
          {meal.kind === 'work' ? (
            <p className="pb-3 text-[16px] leading-6">{t('meal.work', { n: slot.lunchboxes })}</p>
          ) : (
            <>
              {meal.kind !== 'off' && (
                <div className="flex min-h-16 items-center gap-3.5 border-b border-border py-2">
                  <span className="flex size-[44px] shrink-0 items-center justify-center rounded-xl bg-primary-soft text-primary">
                    <Users className="size-5" aria-hidden="true" />
                  </span>
                  <span className="flex-1 text-[17px] font-semibold">{t('week.guests')}</span>
                  <Button
                    className="size-[44px]! rounded-full px-0!"
                    aria-label={t('week.guestsLess')}
                    disabled={slot.guests <= 0 || busy}
                    onClick={() => a.patchSlot.mutate({ id: slot.id, data: { guests: slot.guests - 1 } })}
                  >
                    <Minus />
                  </Button>
                  <span className="w-7 text-center text-[20px] font-bold tabular" data-testid="guests">
                    {slot.guests}
                  </span>
                  <Button
                    className="size-[44px]! rounded-full px-0!"
                    aria-label={t('week.guestsMore')}
                    disabled={busy}
                    onClick={() => a.patchSlot.mutate({ id: slot.id, data: { guests: slot.guests + 1 } })}
                  >
                    <Plus />
                  </Button>
                </div>
              )}
              {meal.cooks && (
                <Link
                  to="/cuisine"
                  search={{ week: week.id, slot: slot.id }}
                  className="flex min-h-16 items-center gap-3.5 border-b border-border py-2"
                >
                  <span className="flex size-[44px] shrink-0 items-center justify-center rounded-xl bg-primary-soft text-primary">
                    <BookOpen className="size-5" aria-hidden="true" />
                  </span>
                  <span className="flex flex-col">
                    <span className="text-[17px] leading-6 font-semibold">{t('meal.recipe')}</span>
                    <span className="text-[14px] leading-5 text-muted">{t('meal.recipeHint')}</span>
                  </span>
                </Link>
              )}
              {waiting && (
                <SheetRow
                  icon={<Check />}
                  title={t('meal.keep')}
                  hint={t('meal.keepHint')}
                  disabled={busy}
                  onClick={() => act(() => patch({ proposal_id: waiting.id }), t('meal.changed'))}
                />
              )}
              {meal.proposal && (
                <SheetRow
                  icon={<ArrowLeftRight />}
                  title={t('meal.swap')}
                  hint={t('meal.swapHint')}
                  disabled={busy}
                  onClick={() => setStep('swap')}
                />
              )}
              {proposal && (
                <SheetRow
                  icon={<RefreshCw className={a.other.isPending ? 'animate-spin' : ''} />}
                  title={t('meal.other')}
                  hint={t('meal.otherHint')}
                  disabled={busy}
                  onClick={other}
                />
              )}
              {ai && meal.kind !== 'fixed' && meal.kind !== 'off' && (
                <SheetRow
                  icon={<Sparkles />}
                  title={t('meal.ask')}
                  hint={t(running ? 'meal.askBusy' : 'meal.askHint')}
                  disabled={busy || running}
                  onClick={() => setStep('ask')}
                />
              )}
              {meal.kind !== 'fixed' && meal.kind !== 'off' && (
                <SheetRow
                  icon={<Search />}
                  title={t('meal.choose')}
                  hint={t('meal.chooseHint')}
                  disabled={busy}
                  onClick={() => setStep('choose')}
                />
              )}
              {meal.kind === 'off' ? (
                <SheetRow
                  icon={<Undo2 />}
                  title={t('meal.home')}
                  hint={t('meal.homeHint')}
                  disabled={busy}
                  onClick={() => act(() => patch({ off_track: '' }), t('meal.changed'))}
                />
              ) : (
                meal.kind !== 'fixed' && (
                  <SheetRow
                    icon={<UtensilsCrossed />}
                    title={t('meal.else')}
                    hint={t('meal.elseHint')}
                    disabled={busy}
                    onClick={() => setStep('else')}
                  />
                )
              )}
            </>
          )}
        </div>
      )}
      {step === 'swap' && (
        <>
          {back}
          <p className="mb-1 text-[14px] text-muted">{t('meal.swapWith')}</p>
          {mealsOf(week)
            .filter((m) => m.slot.id !== slot.id && (m.kind === 'dish' || m.kind === 'free'))
            .map((m) => (
              <SheetRow
                key={m.slot.id}
                icon={<CookingPot />}
                title={m.label || t('today.nothing')}
                hint={dayMeal(m.slot, lang, t)}
                disabled={busy}
                onClick={() =>
                  act(
                    () => patch({ proposal_id: slot.proposal_id }, m.slot.id),
                    t('meal.swapped'),
                    () => patch({ proposal_id: slot.proposal_id }),
                  )
                }
              />
            ))}
        </>
      )}
      {step === 'else' && (
        <>
          {back}
          <Else
            busy={busy}
            onSay={(text) =>
              act(
                () => patch({ off_track: text }),
                t('meal.changed'),
                () =>
                  patch({ off_track: '', ...(slot.proposal_id ? { proposal_id: slot.proposal_id } : {}) }),
              )
            }
          />
        </>
      )}
      {step === 'ask' && (
        <>
          {back}
          <form
            className="flex flex-col gap-3.5"
            onSubmit={(e) => {
              e.preventDefault();
              if (busy || running) return;
              a.run
                .mutateAsync({ slot_id: slot.id, instruction: wish.trim() })
                .then(onClose, () => undefined); // said on the screen by the mutation
            }}
          >
            <WishField wish={wish} onWish={setWish} large />
            <p className="text-[14px] leading-5 text-muted">
              {t(proposal ? 'meal.askReplaces' : 'wk.wishAi')} {t('meal.askPaid')}
            </p>
            <Button type="submit" variant="primary" className="h-13! text-[17px]!" disabled={busy || running}>
              <Sparkles />
              {t('wk.redoGo')}
            </Button>
          </form>
        </>
      )}
      {step === 'choose' && (
        <>
          {back}
          <Choose
            week={week}
            busy={busy}
            onProposal={(id) => act(() => patch({ proposal_id: id }), t('meal.changed'))}
            onRecipe={(recipeId) =>
              act(async () => {
                const before = new Set(week.proposals.map((p) => p.id));
                const w = await a.addRecipe.mutateAsync({ recipeId });
                const added = w.proposals.find((p) => !before.has(p.id));
                if (added) await patch({ proposal_id: added.id });
              }, t('meal.changed'))
            }
          />
        </>
      )}
    </Dialog>
  );
}

/** A meal outside tracking: a tap for the usual ones, a few words for the others. */
function Else({ busy, onSay }: { busy: boolean; onSay: (text: string) => void }) {
  const t = useT();
  const [text, setText] = useState('');
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (text.trim()) onSay(text.trim());
      }}
    >
      <div className="grid grid-cols-2 gap-2">
        {ELSEWHERE.map((k) => (
          <Button
            key={k}
            className="h-13! text-[16px]!"
            disabled={busy}
            onClick={() => onSay(t(`meal.else.${k}`))}
          >
            {t(`meal.else.${k}`)}
          </Button>
        ))}
      </div>
      <div className="flex gap-2">
        <Input
          aria-label={t('wk.offTrackLabel')}
          placeholder={t('meal.elsePlaceholder')}
          maxLength={200}
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        <Button type="submit" variant="primary" disabled={busy || !text.trim()}>
          {t('common.save')}
        </Button>
      </div>
    </form>
  );
}

/** First the dishes chosen for the week that have no meal, then any recipe. */
function Choose({
  week,
  busy,
  onProposal,
  onRecipe,
}: {
  week: Week;
  busy: boolean;
  onProposal: (id: number) => void;
  onRecipe: (id: number) => void;
}) {
  const t = useT();
  const [q, setQ] = useState('');
  const placed = new Set(week.slots.map((s) => s.proposal_id));
  const inWeek = new Set(week.proposals.filter((p) => p.status !== 'rejected').map((p) => p.recipe_id));
  const typed = q.trim();
  const recipes = useRecipes(q)
    .filter((r) => r.status !== 'failed' && !inWeek.has(r.id))
    .slice(0, 30);
  return (
    <>
      <Input
        type="search"
        className="mb-2"
        aria-label={t('week.addRecipe')}
        placeholder={t('week.searchRecipe')}
        value={q}
        onChange={(e) => setQ(e.target.value)}
      />
      {!typed &&
        week.proposals
          .filter((p) => p.status === 'kept' && !placed.has(p.id))
          .map((p) => (
            <SheetRow
              key={`p${p.id}`}
              icon={<CookingPot />}
              title={p.label}
              hint={t('meal.toPlace')}
              disabled={busy}
              onClick={() => onProposal(p.id)}
            />
          ))}
      {recipes.map((r) => (
        <SheetRow
          key={r.id}
          icon={<BookOpen />}
          title={r.name}
          hint={[
            r.minutes && t('recipes.minutes', { n: r.minutes }),
            r.status === 'discovery' && t('status.discovery'),
          ]
            .filter(Boolean)
            .join(' · ')}
          disabled={busy}
          onClick={() => onRecipe(r.id)}
        />
      ))}
    </>
  );
}
