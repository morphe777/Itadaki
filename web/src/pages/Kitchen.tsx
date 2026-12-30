import { useQuery } from '@tanstack/react-query';
import { Link, useCanGoBack, useNavigate, useRouter, useSearch } from '@tanstack/react-router';
import { ArrowLeft, CalendarPlus, ChevronLeft, ChevronRight, Minus, Plus, Timer, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AddToWeekItems } from '@/components/AddToWeek';
import { Thumb } from '@/components/RecipePhoto';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/card';
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { PageTitle } from '@/components/ui/heading';
import { useLang, useT } from '@/i18n';
import { api, type Slot } from '@/lib/api';
import { useDisplay } from '@/lib/display';
import { useCurrentWeek } from '@/lib/hooks';
import { cn, formatQty } from '@/lib/utils';
import { KitchenWeek } from './pocket/KitchenWeek';
import { NoneLeft } from './pocket/Out';
import { useWeek } from './Week';
import { dayMeal } from './week/shared';

/** R-COOK-01: what the server gives for the kitchen. Quantities are already for the guests. */
export interface Kitchen {
  title: string;
  photo_url: string;
  guests: number;
  /** R-LEFT-01: those of the guests above who eat the leftovers; absent for a recipe out of a week. */
  leftovers?: number;
  base_servings: number | null;
  sections: {
    title: string;
    ingredients: { name: string; detail: string; quantity: number | null; unit: string }[];
    steps: { text: string; timers: number[] }[];
  }[];
}

export type KitchenSearch = { week?: number; slot?: number; recipe?: number };

/** Kitchen mode: the meals of the week, then one dish at a time, with big buttons (hands may be dirty). */
export function KitchenPage() {
  const search = useSearch({ strict: false }) as KitchenSearch;
  const display = useDisplay();
  if (search.recipe)
    return <KitchenView source={`/recipes/${search.recipe}/kitchen`} recipe={search.recipe} />;
  if (search.week && search.slot)
    return <KitchenView source={`/weeks/${search.week}/slots/${search.slot}/kitchen`} />;
  return display === 'full' ? <MealList /> : <KitchenWeek />;
}

function MealList() {
  const t = useT();
  const lang = useLang();
  const week = useWeek(useCurrentWeek().data?.going_on); // R-WEEK-12: what is eaten, not what is planned
  const w = week.data;
  const label = (s: Slot) => {
    const p = w?.proposals.find((x) => x.id === s.proposal_id);
    return p?.label ?? (s.fixed_recipe_id ? s.fixed : '');
  };
  const meals = (w?.slots ?? []).filter((s) => s.covered && !s.off_track && label(s));
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-4">
      <PageTitle>{t('cook.title')}</PageTitle>
      {w && meals.length === 0 && <EmptyState>{t('cook.none')}</EmptyState>}
      <ul className="flex flex-col gap-3">
        {meals.map((s) => (
          <li key={s.id}>
            <Link
              to="/cuisine"
              search={{ week: w?.id, slot: s.id }}
              className="flex min-h-20 items-center gap-4 rounded-[20px] border border-border bg-surface p-3 text-left shadow-sm hover:border-primary"
            >
              <Thumb url={s.photo_url} className="size-16" />
              <span className="flex flex-col">
                <span className="text-sm text-muted">{dayMeal(s, lang, t)}</span>
                <span className="text-xl font-semibold">{label(s)}</span>
              </span>
              <ChevronRight className="ml-auto size-6 text-muted" />
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** R-COOK-01: the screen stays on while cooking (when the browser allows it). */
function useWakeLock() {
  useEffect(() => {
    let lock: WakeLockSentinel | null = null;
    const take = () => {
      if (document.visibilityState !== 'visible' || !('wakeLock' in navigator)) return;
      navigator.wakeLock
        .request('screen')
        .then((l) => {
          lock = l;
        })
        .catch((e) => console.warn('screen wake lock refused', e));
    };
    take();
    document.addEventListener('visibilitychange', take);
    return () => {
      document.removeEventListener('visibilitychange', take);
      lock?.release().catch((e) => console.warn('screen wake lock release', e));
    };
  }, []);
}

type Running = { id: number; label: string; ends: number };

function beep() {
  navigator.vibrate?.([400, 200, 400]);
  const ctx = new AudioContext();
  const osc = ctx.createOscillator();
  osc.frequency.value = 880;
  osc.connect(ctx.destination);
  osc.start();
  osc.stop(ctx.currentTime + 0.8);
}

function KitchenView({ source, recipe }: { source: string; recipe?: number }) {
  const t = useT();
  const display = useDisplay();
  const router = useRouter();
  const canGoBack = useCanGoBack();
  const navigate = useNavigate();
  useWakeLock();
  const [guests, setGuests] = useState<number | null>(null);
  const k = useQuery({
    queryKey: ['kitchen', source, guests],
    queryFn: () => api.get<Kitchen>(guests ? `${source}?guests=${guests}` : source),
    placeholderData: (prev) => prev,
  });
  const steps = (k.data?.sections ?? []).flatMap((s) => s.steps.map((st) => ({ ...st, section: s.title })));
  const [step, setStep] = useState(0);
  const [timers, setTimers] = useState<Running[]>([]);
  const [now, setNow] = useState(Date.now());
  const done = useRef(new Set<number>());
  useEffect(() => {
    if (!timers.length) return;
    const id = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(id);
  }, [timers.length]);
  useEffect(() => {
    for (const r of timers) {
      if (r.ends <= now && !done.current.has(r.id)) {
        done.current.add(r.id);
        beep();
      }
    }
  }, [now, timers]);
  const start = useCallback((minutes: number, label: string) => {
    const id = Date.now();
    setTimers((list) => [...list, { id, label, ends: id + minutes * 60_000 }]);
    setNow(id);
  }, []);
  if (!k.data) return null;
  const shownGuests = guests ?? k.data.guests;
  const current = steps[step];
  const multi = k.data.sections.length > 1;
  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-4" data-testid="kitchen">
      <div className="flex items-center gap-3">
        <Button
          size="lg"
          aria-label={t('common.back')}
          onClick={() =>
            // R-VIEW-01: several pages of a phone lead here: back to the one it comes from.
            display !== 'full' && canGoBack
              ? router.history.back()
              : navigate({ to: recipe && display !== 'full' ? '/recettes' : '/cuisine', search: {} })
          }
        >
          <ArrowLeft />
        </Button>
        <Thumb url={k.data.photo_url} className="size-14" />
        <PageTitle
          className={cn('min-w-0 flex-1 break-words', display !== 'full' && 'pr-14 max-sm:text-[24px]')}
        >
          {k.data.title}
        </PageTitle>
      </div>

      {timers.length > 0 && (
        <ul className="flex flex-wrap gap-2" aria-label={t('cook.timers')}>
          {timers.map((r) => {
            const left = Math.max(0, Math.round((r.ends - now) / 1000));
            return (
              <li
                key={r.id}
                className={cn(
                  'flex items-center gap-2 rounded-full border px-4 py-2 text-lg tabular',
                  left === 0
                    ? 'animate-pulse border-danger bg-danger/10 text-danger'
                    : 'border-border bg-surface',
                )}
              >
                <Timer className="size-5" />
                <span>{r.label}</span>
                <span className="font-semibold" data-testid="timer-left">
                  {Math.floor(left / 60)}:{String(left % 60).padStart(2, '0')}
                </span>
                <Button
                  size="icon-sm"
                  variant="ghost"
                  aria-label={t('common.close')}
                  onClick={() => setTimers((l) => l.filter((x) => x.id !== r.id))}
                >
                  <X />
                </Button>
              </li>
            );
          })}
        </ul>
      )}

      <div className="grid gap-4 md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        <section className="flex flex-col gap-3 rounded-[20px] border border-border bg-surface p-4">
          <div className="flex items-center gap-3">
            <span className="text-lg font-medium">{t('cook.guests')}</span>
            <Button
              size="lg"
              aria-label={t('cook.fewer')}
              disabled={shownGuests <= 1}
              onClick={() => setGuests(shownGuests - 1)}
            >
              <Minus />
            </Button>
            <span className="w-8 text-center text-2xl font-semibold tabular" data-testid="cook-guests">
              {shownGuests}
            </span>
            <Button size="lg" aria-label={t('cook.more')} onClick={() => setGuests(shownGuests + 1)}>
              <Plus />
            </Button>
          </div>
          {recipe && display === 'phone' && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button className="self-start">
                  <CalendarPlus />
                  {t('week.addShort')}
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start">
                <AddToWeekItems dish={{ name: k.data.title, recipe_id: recipe }} />
              </DropdownMenuContent>
            </DropdownMenu>
          )}
          {guests === null && !!k.data.leftovers && (
            <p className="text-muted">{t('cook.leftovers', { n: k.data.leftovers })}</p>
          )}
          {k.data.sections.map((s) => (
            <div key={s.title} className="flex flex-col gap-1">
              {multi && <h3 className="font-semibold">{s.title}</h3>}
              <ul className="flex flex-col gap-1 text-lg" aria-label={t('recipes.ingredients')}>
                {s.ingredients.map((i) => (
                  <li
                    key={`${i.name}-${i.detail}`}
                    className={cn('flex gap-2', display === 'kitchen' && 'min-h-12 items-center')}
                  >
                    <span className="w-24 shrink-0 text-right font-semibold tabular">
                      {i.quantity === null ? '' : `${formatQty(i.quantity)} ${i.unit}`}
                    </span>
                    <span>
                      {i.name}
                      {i.detail && <span className="text-muted">, {i.detail}</span>}
                    </span>
                    {display === 'kitchen' && (
                      <span className="ml-auto">
                        <NoneLeft name={i.name} short />
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </section>

        <section
          className="flex min-h-80 flex-col gap-4 rounded-[20px] border border-border bg-surface p-5"
          aria-label={t('recipes.steps')}
        >
          {current ? (
            <>
              <p className="text-sm text-muted" data-testid="cook-step">
                {t('cook.step', { n: step + 1, total: steps.length })}
                {multi && ` · ${current.section}`}
              </p>
              <p className="flex-1 text-2xl leading-relaxed">{current.text}</p>
              {current.timers.length > 0 && (
                <div className="flex flex-wrap gap-2">
                  {current.timers.map((m) => (
                    <Button key={m} size="lg" onClick={() => start(m, t('cook.minutes', { n: m }))}>
                      <Timer />
                      {t('cook.startTimer', { n: m })}
                    </Button>
                  ))}
                </div>
              )}
              <div className="flex gap-3">
                <Button
                  size="lg"
                  className="h-16 flex-1 text-lg"
                  disabled={step === 0}
                  onClick={() => setStep(step - 1)}
                >
                  <ChevronLeft />
                  {t('cook.previous')}
                </Button>
                <Button
                  size="lg"
                  variant="primary"
                  className="h-16 flex-1 text-lg"
                  disabled={step >= steps.length - 1}
                  onClick={() => setStep(step + 1)}
                >
                  {t('cook.next')}
                  <ChevronRight />
                </Button>
              </div>
            </>
          ) : (
            <p className="text-lg text-muted">{t('cook.noSteps')}</p>
          )}
        </section>
      </div>
    </div>
  );
}
