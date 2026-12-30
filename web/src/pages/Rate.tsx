import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarX, Check, Frown, Heart, Wrench } from 'lucide-react';
import { useState } from 'react';
import { Thumb } from '@/components/RecipePhoto';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/card';
import { PageTitle } from '@/components/ui/heading';
import { Input } from '@/components/ui/input';
import { useToast } from '@/components/ui/toast';
import { errorText, useLang, useT } from '@/i18n';
import { api, type Meal, type Rating } from '@/lib/api';
import { cn } from '@/lib/utils';
import { dayMeal } from './week/shared';

export interface PendingMeal {
  week_id: number;
  slot_id: number;
  day: string;
  meal: Meal;
  label: string;
  photo_url: string;
}

const CHOICES = [
  { value: 'failed', icon: Frown, tone: 'border-danger text-danger' },
  { value: 'improve', icon: Wrench, tone: 'border-success text-success' },
  { value: 'again', icon: Heart, tone: 'border-primary text-primary' },
] as const;

export const usePendingRatings = () =>
  useQuery({ queryKey: ['ratings-pending'], queryFn: () => api.get<PendingMeal[]>('/ratings/pending') });

type MealRating = Rating | 'skipped';

/** R-RATE-01: tap 1 opens this page (from the morning notification), tap 2 rates the meal. */
export function RatePage() {
  const t = useT();
  const pending = usePendingRatings();
  const [rated, setRated] = useState<(PendingMeal & { rating: MealRating })[]>([]);
  return (
    <div className="mx-auto flex w-full max-w-xl flex-col gap-4">
      <PageTitle>{t('rate.title')}</PageTitle>
      {pending.data && pending.data.length === 0 && rated.length === 0 && (
        <EmptyState>{t('rate.none')}</EmptyState>
      )}
      {(pending.data ?? []).map((m) => (
        <RateCard key={m.slot_id} meal={m} onRated={(rating) => setRated((r) => [{ ...m, rating }, ...r])} />
      ))}
      {rated.map(({ rating, ...m }) =>
        rating === 'skipped' ? (
          <SkippedCard
            key={m.slot_id}
            meal={m}
            onUndone={() => setRated((r) => r.filter((x) => x.slot_id !== m.slot_id))}
          />
        ) : (
          <CommentCard key={m.slot_id} meal={{ ...m, rating }} />
        ),
      )}
    </div>
  );
}

function RateCard({ meal, onRated }: { meal: PendingMeal; onRated: (r: MealRating) => void }) {
  const t = useT();
  const lang = useLang();
  const qc = useQueryClient();
  const toast = useToast();
  const rate = useMutation({
    mutationFn: (rating: MealRating) =>
      api
        .put(`/weeks/${meal.week_id}/slots/${meal.slot_id}/rating`, { rating, comment: '' })
        .then(() => rating),
    onSuccess: (rating) => {
      onRated(rating);
      qc.invalidateQueries({ queryKey: ['ratings-pending'] });
      qc.invalidateQueries({ queryKey: ['recipes'] });
      qc.invalidateQueries({ queryKey: ['plates'] });
    },
    onError: (e: Error) => toast(errorText(lang, e), { tone: 'error' }),
  });
  return (
    <section
      className="flex flex-col gap-3 rounded-[20px] border border-border bg-surface p-4 shadow-sm"
      aria-label={meal.label}
    >
      <div className="flex items-center gap-3">
        <Thumb url={meal.photo_url} className="size-16" />
        <div className="flex flex-col">
          <span className="text-sm text-muted">{dayMeal(meal, lang, t)}</span>
          <span className="text-xl font-semibold">{meal.label}</span>
        </div>
      </div>
      <div className="grid grid-cols-3 gap-2">
        {CHOICES.map((c) => (
          <Button
            key={c.value}
            size="lg"
            className={cn('h-20! min-w-0 flex-col gap-1 border-2 px-1! text-[15px]!', c.tone)}
            disabled={rate.isPending}
            onClick={() => rate.mutate(c.value)}
          >
            <c.icon className="size-7!" />
            {t(`rating.${c.value}`)}
          </Button>
        ))}
      </div>
      <Button
        variant="ghost"
        className="self-center"
        disabled={rate.isPending}
        onClick={() => rate.mutate('skipped')}
      >
        <CalendarX />
        {t('rate.skip')}
      </Button>
    </section>
  );
}

/** R-RATE-03: a meal that was not made. Nothing to say about it, but a slip of the finger is taken back. */
function SkippedCard({ meal, onUndone }: { meal: PendingMeal; onUndone: () => void }) {
  const t = useT();
  const lang = useLang();
  const qc = useQueryClient();
  const toast = useToast();
  const undo = useMutation({
    mutationFn: () => api.put(`/weeks/${meal.week_id}/slots/${meal.slot_id}/rating`, { rating: '' }),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ['ratings-pending'] });
      onUndone();
    },
    onError: (e: Error) => toast(errorText(lang, e), { tone: 'error' }),
  });
  return (
    <section className="flex items-center justify-between gap-2 rounded-[20px] border border-border bg-surface-sunken/40 p-4">
      <p className="text-sm">{t('rate.skipped', { dish: meal.label })}</p>
      <Button disabled={undo.isPending} onClick={() => undo.mutate()}>
        {t('common.undo')}
      </Button>
    </section>
  );
}

/** After the two taps: what to change next time (kept on the recipe), or a comment. Both optional. */
function CommentCard({ meal }: { meal: PendingMeal & { rating: Rating } }) {
  const t = useT();
  const lang = useLang();
  const [comment, setComment] = useState('');
  const label = t(meal.rating === 'improve' ? 'rate.toChange' : 'rate.comment');
  const qc = useQueryClient();
  const save = useMutation({
    mutationFn: () =>
      api.put(`/weeks/${meal.week_id}/slots/${meal.slot_id}/rating`, {
        rating: meal.rating,
        comment: comment.trim(),
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['recipes'] }),
  });
  return (
    <section className="flex flex-col gap-2 rounded-[20px] border border-border bg-surface-sunken/40 p-4">
      <p className="flex items-center gap-2 text-sm">
        <Check className="size-4 text-success" />
        <span>{t('rate.done', { dish: meal.label, rating: t(`rating.${meal.rating}`) })}</span>
      </p>
      {save.isSuccess ? (
        <p className="text-sm text-muted">{t('rate.commentSaved')}</p>
      ) : (
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (comment.trim()) save.mutate();
          }}
        >
          <Input
            aria-label={label}
            placeholder={label}
            value={comment}
            onChange={(e) => setComment(e.target.value)}
          />
          <Button type="submit" disabled={!comment.trim() || save.isPending}>
            {t('common.save')}
          </Button>
        </form>
      )}
      {save.error && <p className="text-sm text-danger">{errorText(lang, save.error)}</p>}
    </section>
  );
}
