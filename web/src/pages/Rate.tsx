import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Ban, Check, Heart, type LucideIcon, Pencil, Utensils } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { PageHeader } from '@/components/PageHeader';
import { Thumb } from '@/components/RecipePhoto';
import { Segments } from '@/components/Segments';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { PageTitle } from '@/components/ui/heading';
import { Input } from '@/components/ui/input';
import { useToast } from '@/components/ui/toast';
import { errorText, useLang, useT } from '@/i18n';
import { api, type Meal, type Rating } from '@/lib/api';
import { useDisplay } from '@/lib/display';
import { cn } from '@/lib/utils';
import { dayMeal } from './week/shared';

type Answer = Exclude<Rating, ''> | 'skipped';
/** R-RATE-04: a meal of the last 7 days, rated or not. */
export interface EatenMeal {
  week_id: number;
  slot_id: number;
  day: string;
  meal: Meal;
  label: string;
  /** The recipe, or the components of the plate. */
  parts: string[];
  kind: 'recipe' | 'plate';
  photo_url: string;
  rating: Answer | '';
  /** What to change next time. */
  comment: string;
}

const CHOICES: { value: Answer; icon: LucideIcon; tone: string }[] = [
  {
    value: 'again',
    icon: Heart,
    tone: '[&_svg]:text-success hover:border-success-border hover:bg-success-soft focus-visible:bg-success-soft',
  },
  {
    value: 'improve',
    icon: Pencil,
    tone: '[&_svg]:text-primary hover:border-primary-border hover:bg-primary-soft focus-visible:bg-primary-soft',
  },
  {
    value: 'failed',
    icon: Ban,
    tone: '[&_svg]:text-danger hover:border-danger-border hover:bg-danger-soft focus-visible:bg-danger-soft',
  },
];
const PILL: Record<Answer, string> = {
  again: 'bg-success-soft text-success',
  improve: 'bg-primary-soft text-primary',
  failed: 'bg-danger-soft text-danger',
  skipped: 'bg-surface-sunken text-muted',
};
const RATINGS = ['ratings'];

export const usePendingRatings = () =>
  useQuery({ queryKey: [...RATINGS, 'pending'], queryFn: () => api.get<EatenMeal[]>('/ratings/pending') });

const TABS = ['todo', 'done'] as const;
type Tab = (typeof TABS)[number];

/** R-RATE-01: tap 1 opens this page (from the morning notification), tap 2 rates the meal. */
export function RatePage() {
  const t = useT();
  const full = useDisplay() === 'full'; // else touched with a finger: large tabs whatever the width
  const [tab, setTab] = useState<Tab>('todo');
  const meals = useQuery({
    queryKey: [...RATINGS, 'all'],
    queryFn: () => api.get<EatenMeal[]>('/ratings'),
  }).data;
  // Rated since this tab was opened: they stay where they are, nothing moves under the finger.
  const [here, setHere] = useState<ReadonlySet<number>>(new Set());
  const change = (to: Tab) => {
    setHere(new Set());
    setTab(to);
  };
  const left = meals?.filter((m) => !m.rating).length ?? 0;
  const rows = meals?.filter((m) => (tab === 'done' ? m.rating : !m.rating || here.has(m.slot_id))) ?? [];
  const tabs = TABS.map((key) => ({ key, label: t(`rate.tab.${key}`) }));
  return (
    <div className="mx-auto flex w-full max-w-[1040px] flex-col gap-4">
      <div className="flex flex-col gap-1.5">
        <div className={full ? 'max-[699px]:hidden' : 'hidden'}>
          <PageHeader title={t('rate.title')} tabs={tabs} value={tab} onChange={change} />
        </div>
        <PageTitle className={full ? 'min-[700px]:hidden' : 'pr-14'}>{t('rate.title')}</PageTitle>
        <p className="min-h-6 text-base text-muted" aria-live="polite" data-testid="rate-left">
          {!meals ? null : tab === 'done' ? (
            t('rate.doneHint')
          ) : left ? (
            t(left > 1 ? 'rate.lefts' : 'rate.left', { n: left })
          ) : rows.length ? (
            <span className="inline-flex items-center gap-2 font-semibold text-success">
              <Check className="size-4" aria-hidden="true" />
              {t('rate.thanks')}
            </span>
          ) : (
            t('rate.useful')
          )}
        </p>
      </div>
      <Segments
        className={full ? 'min-[700px]:hidden' : ''}
        label={t('rate.title')}
        options={tabs}
        value={tab}
        onChange={change}
      />
      {!meals ? (
        <p className="text-muted">{t('common.loading')}</p>
      ) : rows.length ? (
        <Card className="overflow-hidden p-0">
          <ul className="divide-y divide-border">
            {rows.map((m) => (
              <MealRow
                key={`${tab}-${m.slot_id}`}
                meal={m}
                small={tab === 'done'}
                onRated={() => setHere((s) => new Set(s).add(m.slot_id))}
              />
            ))}
          </ul>
        </Card>
      ) : tab === 'todo' ? (
        <Card className="flex flex-col items-center gap-2 px-6 py-10 text-center">
          <span className="mb-2 flex size-14 items-center justify-center rounded-full bg-success-soft text-success">
            <Check className="size-7" aria-hidden="true" />
          </span>
          <h2 className="text-xl font-semibold">{t('rate.allDone')}</h2>
          <p className="text-muted">{t('rate.tomorrow')}</p>
        </Card>
      ) : (
        <Card className="py-8 text-center text-muted">{t('rate.noneDone')}</Card>
      )}
    </div>
  );
}

/** « Cordon Bleu, pâtes et haricots verts » */
function useDishName() {
  const lang = useLang();
  return (parts: string[]) =>
    new Intl.ListFormat(lang === 'en' ? 'en-GB' : 'fr', { type: 'conjunction' }).format(
      // Not « BBQ », which is not a word with a capital.
      parts.map((p, n) => (n && !/^\p{Lu}{2}/u.test(p) ? p.charAt(0).toLowerCase() + p.slice(1) : p)),
    );
}

function MealRow({ meal, small, onRated }: { meal: EatenMeal; small: boolean; onRated: () => void }) {
  const t = useT();
  const lang = useLang();
  const toast = useToast();
  const qc = useQueryClient();
  const name = useDishName()(meal.parts);
  const [changing, setChanging] = useState(false);
  const [asked, setAsked] = useState(false); // « to improve » has just been answered: what to change?
  const row = useRef<HTMLLIElement>(null);
  const focus = useRef<string | null>(null);
  // The button just used is gone: from the keyboard, the next one is where it was.
  useEffect(() => {
    if (focus.current) row.current?.querySelector<HTMLElement>(focus.current)?.focus({ preventScroll: true });
    focus.current = null;
  });
  const save = useMutation({
    mutationFn: (x: { rating: Answer; comment: string }) =>
      api.put(`/weeks/${meal.week_id}/slots/${meal.slot_id}/rating`, x),
    onSuccess: (_, x) => {
      const answered = (all?: EatenMeal[]) =>
        all?.map((m) => (m.slot_id === meal.slot_id ? { ...m, ...x } : m));
      onRated();
      qc.setQueryData<EatenMeal[]>([...RATINGS, 'all'], answered);
      qc.setQueryData<EatenMeal[]>([...RATINGS, 'pending'], (all) =>
        all?.filter((m) => m.slot_id !== meal.slot_id),
      );
      for (const key of [RATINGS, ['recipes'], ['plates']]) qc.invalidateQueries({ queryKey: key });
    },
    onError: (e: Error) => toast(errorText(lang, e), { tone: 'error' }),
  });
  const answer = (rating: Answer) => {
    focus.current = '[data-change]';
    const comment = rating === 'improve' && meal.kind === 'recipe' ? meal.comment : '';
    save.mutate(
      { rating, comment },
      {
        onSuccess: () => {
          focus.current = '[data-change]';
          setChanging(false);
          setAsked(rating === 'improve' && meal.kind === 'recipe');
        },
      },
    );
  };
  const choosing = !meal.rating || changing;
  return (
    <li
      ref={row}
      aria-label={name}
      className={cn('flex flex-col gap-3 px-4 min-[700px]:px-5', small ? 'py-2.5' : 'py-4')}
    >
      <div className="flex gap-x-5 gap-y-3 max-[699px]:flex-col min-[700px]:items-center">
        <div className="flex min-w-0 flex-1 items-center gap-3.5">
          <Thumb
            url={meal.photo_url}
            icon={Utensils}
            className={cn(
              'text-muted',
              small ? 'size-10 rounded-lg' : 'size-16 rounded-xl max-[699px]:size-14',
            )}
          />
          <div className="min-w-0">
            <p className={cn('text-muted', small ? 'text-xs' : 'text-sm')}>{dayMeal(meal, lang, t)}</p>
            <h2 className={cn('font-semibold', small ? 'text-base' : 'text-lg')}>{name}</h2>
            {small && !asked && meal.rating === 'improve' && meal.comment && (
              <p className="text-xs text-muted">{t('rate.nextTime', { text: meal.comment })}</p>
            )}
          </div>
        </div>
        {choosing ? (
          <fieldset
            aria-label={t('rate.answer', { dish: name })}
            className="flex items-center gap-2 max-[699px]:grid max-[699px]:grid-cols-3"
            disabled={save.isPending}
          >
            {CHOICES.map((c) => (
              <Button
                key={c.value}
                aria-pressed={changing ? meal.rating === c.value : undefined}
                className={cn(
                  'h-[44px]! rounded-full px-4 text-[15px]! max-[699px]:h-[68px]! max-[699px]:flex-col max-[699px]:gap-1 max-[699px]:rounded-xl max-[699px]:px-1!',
                  c.tone,
                )}
                onClick={() => answer(c.value)}
              >
                <c.icon aria-hidden="true" />
                {t(`rating.${c.value}`)}
              </Button>
            ))}
            <Button
              variant="ghost"
              aria-pressed={changing ? meal.rating === 'skipped' : undefined}
              className="h-[44px]! max-[699px]:col-span-3"
              onClick={() => answer('skipped')}
            >
              {t('rate.skip')}
            </Button>
          </fieldset>
        ) : (
          meal.rating && (
            <div className="flex items-center gap-x-3 min-[700px]:w-[46%]">
              <span
                className={cn(
                  'shrink-0 rounded-full px-3 py-1 text-sm font-semibold whitespace-nowrap',
                  PILL[meal.rating],
                )}
              >
                {meal.rating === 'skipped' ? t('rate.skip') : t(`rating.${meal.rating}`)}
              </span>
              {!small && (
                <span className="text-sm text-muted">{t(`rate.effect.${meal.rating}.${meal.kind}`)}</span>
              )}
              <Button
                data-change
                variant="ghost"
                aria-label={t('rate.changeOf', { dish: name })}
                className="ml-auto h-[44px]! font-semibold text-primary!"
                onClick={() => {
                  focus.current = 'fieldset button';
                  setAsked(false);
                  setChanging(true);
                }}
              >
                {t('rate.change')}
              </Button>
            </div>
          )
        )}
      </div>
      {asked && !choosing && meal.rating === 'improve' && (
        <ToChange
          comment={meal.comment}
          saving={save.isPending}
          onSave={(comment) =>
            save.mutate(
              { rating: 'improve', comment },
              {
                onSuccess: () => {
                  toast(t('admin.saved'));
                  if (small) setAsked(false);
                },
              },
            )
          }
        />
      )}
    </li>
  );
}

/** Kept on the recipe: « To change next time » (R-RATE-01). */
function ToChange({
  comment,
  saving,
  onSave,
}: {
  comment: string;
  saving: boolean;
  onSave: (comment: string) => void;
}) {
  const t = useT();
  const [text, setText] = useState(comment);
  return (
    <form
      className="flex gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        onSave(text.trim());
      }}
    >
      <Input
        className="h-[44px] min-w-0 flex-1"
        aria-label={t('rate.toChange')}
        placeholder={t('rate.toChange')}
        value={text}
        maxLength={2000}
        onChange={(e) => setText(e.target.value)}
      />
      <Button
        type="submit"
        variant="primary"
        className="h-[44px]!"
        disabled={saving || text.trim() === comment}
      >
        {t('common.save')}
      </Button>
    </form>
  );
}
