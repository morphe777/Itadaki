import { useQuery } from '@tanstack/react-query';
import { Link, useCanGoBack, useNavigate, useRouter, useSearch } from '@tanstack/react-router';
import { CalendarPlus, ChevronRight, Timer, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { AddToWeekItems } from '@/components/AddToWeek';
import { Thumb } from '@/components/RecipePhoto';
import { durationText, type ReadStep, Runs, type StepLine } from '@/components/Steps';
import { useNow, useShowStep } from '@/components/Timers';
import { EmptyState } from '@/components/ui/card';
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { PageTitle } from '@/components/ui/heading';
import { useLang, useT } from '@/i18n';
import { api, type Slot } from '@/lib/api';
import { useDisplay } from '@/lib/display';
import { useCurrentWeek } from '@/lib/hooks';
import { clock, type Dish, sameDish, secondsLeft, startTimer, stopTimer, useTimers } from '@/lib/timers';
import { cn } from '@/lib/utils';
import { KitchenWeek } from './pocket/KitchenWeek';
import { NoneLeft } from './pocket/Out';
import { People } from './pocket/People';
import { useWeek } from './Week';
import { dayMeal } from './week/shared';

/** R-COOK-01: what the server gives for the kitchen. Quantities are already for the guests, and written as they are
 * shown (R-COOK-02). */
export interface Kitchen {
  title: string;
  photo_url: string;
  guests: number;
  /** Those of the menu, leftovers included, or of the recipe out of a week. */
  planned: number;
  /** R-LEFT-01: those of the people above who eat the leftovers; absent for a recipe out of a week. */
  leftovers?: number;
  base_servings: number | null;
  /** A composed plate: one section per component. */
  grouped: boolean;
  sections: {
    title: string;
    ingredients: { name: string; detail: string; quantity: number | null; unit: string; amount: string }[];
    steps: (ReadStep & { text: string })[];
  }[];
}

/** step: from 1. guests: when another number than planned is cooked for. */
export type KitchenSearch = Dish & { step?: number };

/** Kitchen mode: the meals of the week, then one dish at a time, with big buttons (hands may be dirty). */
export function KitchenPage() {
  const search = useSearch({ strict: false }) as KitchenSearch;
  const display = useDisplay();
  if (search.recipe) return <KitchenView source={`/recipes/${search.recipe}/kitchen`} search={search} />;
  if (search.week && search.slot)
    return <KitchenView source={`/weeks/${search.week}/slots/${search.slot}/kitchen`} search={search} />;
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

/** R-COOK-01: one dish, one step at a time. The number of people and the step are in the address: a page reloaded, or
 * a timer, comes back to them. */
function KitchenView({ source, search }: { source: string; search: KitchenSearch }) {
  const t = useT();
  const display = useDisplay();
  const router = useRouter();
  const canGoBack = useCanGoBack();
  const navigate = useNavigate();
  const { guests, recipe } = search;
  const k = useQuery({
    queryKey: ['kitchen', source, guests ?? null],
    queryFn: () => api.get<Kitchen>(guests ? `${source}?guests=${guests}` : source),
    placeholderData: (before, query) => (query?.queryKey[1] === source ? before : undefined),
  });
  const stay = (next: Partial<KitchenSearch>) =>
    navigate({ to: '/cuisine', search: { ...search, ...next }, replace: true });
  const scroller = useRef<HTMLDivElement>(null);
  const step = (search.step ?? 1) - 1;
  // biome-ignore lint/correctness/useExhaustiveDependencies: each step starts at its top
  useEffect(() => {
    scroller.current?.scrollTo(0, 0);
  }, [step]);
  if (!k.data) return <p className="p-6 text-muted">{k.error ? t('net.notKept') : t('common.loading')}</p>;
  const { sections, planned, grouped } = k.data;
  const steps = sections.flatMap((s, section) => s.steps.map((st) => ({ ...st, section })));
  const at = Math.min(Math.max(0, step), Math.max(0, steps.length - 1));
  const current = steps[at];
  const people = guests ?? planned;
  const setPeople = (n: number) => stay({ guests: n === planned ? undefined : n });
  const partOf = (s: (typeof steps)[number]) => (grouped ? sections[s.section].title : s.part);
  const close = () =>
    // R-VIEW-01: several pages lead here: back to the one it comes from.
    canGoBack ? router.history.back() : navigate({ to: recipe ? '/recettes' : '/cuisine', search: {} });
  return (
    <div
      className={cn(
        'flex flex-col overflow-hidden bg-background',
        display === 'full' ? 'h-[calc(100dvh-57px)] pointer-coarse:h-[calc(100dvh-65px)]' : 'h-dvh',
      )}
      data-testid="kitchen"
    >
      <header
        className={cn(
          'flex shrink-0 items-center gap-4 bg-espresso px-7 pb-3 text-espresso-foreground max-sm:gap-3 max-sm:px-4',
          display === 'full' ? 'border-t border-bar-border pt-3' : 'pt-[calc(12px+env(safe-area-inset-top))]',
        )}
      >
        {k.data.photo_url && <Thumb url={k.data.photo_url} className="size-[48px] rounded-xl" />}
        <h1 className="min-w-0 flex-1 text-[22px] leading-[1.2] font-bold break-words max-sm:text-[18px]">
          {k.data.title}
        </h1>
        {recipe && display === 'phone' && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                aria-label={t('week.addShort')}
                className="flex size-[48px] shrink-0 items-center justify-center rounded-full bg-white/14"
              >
                <CalendarPlus className="size-[22px]" aria-hidden="true" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <AddToWeekItems dish={{ name: k.data.title, recipe_id: recipe }} />
            </DropdownMenuContent>
          </DropdownMenu>
        )}
        <button
          type="button"
          aria-label={t('cook.leave')}
          className="flex size-[48px] shrink-0 items-center justify-center rounded-full bg-white/14"
          onClick={close}
        >
          <X className="size-[22px]" aria-hidden="true" />
        </button>
      </header>
      <div className="grid min-h-0 flex-1 grid-cols-[460px_minmax(0,1fr)] gap-5 px-7 pt-5 pb-[calc(24px+env(safe-area-inset-bottom))] stacked:grid-cols-1 stacked:grid-rows-[minmax(0,1.15fr)_minmax(0,1fr)] max-sm:gap-3 max-sm:px-3 max-sm:pt-3 max-sm:pb-[calc(12px+env(safe-area-inset-bottom))]">
        <section
          aria-label={t('card.ingredients')}
          className="flex min-h-0 flex-col rounded-[20px] border border-border bg-surface stacked:order-2"
        >
          <div className="flex items-center gap-2.5 border-b border-border py-3 pr-3.5 pl-5">
            <div className="flex-1 leading-[1.3]">
              <p className="text-[17px] font-semibold">{t('cook.guests')}</p>
              <p className="text-[14px] text-muted" data-testid="cook-planned">
                {t(recipe ? 'cook.inRecipe' : 'cook.onMenu', { n: planned })}
                {!!k.data.leftovers && `, ${t('cook.leftovers', { n: k.data.leftovers })}`}
              </p>
            </div>
            <People value={people} planned={planned} onChange={setPeople} />
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto p-2">
            {sections.map((s, section) => (
              <div key={s.title}>
                {grouped && <h2 className="px-3 pt-3 pb-1 text-[16px] font-bold text-primary">{s.title}</h2>}
                <ul aria-label={grouped ? s.title : t('recipes.ingredients')}>
                  {s.ingredients.map((i, n) => {
                    const on = current?.section === section && (grouped || current.uses.includes(n));
                    return (
                      <li
                        key={`${i.name}-${i.detail}-${i.unit}`}
                        data-used={on || undefined}
                        className={cn(
                          'grid min-h-[46px] grid-cols-[92px_minmax(0,1fr)_44px] items-center gap-3 rounded-xl py-px pr-1 pl-2.5 text-[17px] leading-[1.3]',
                          on && 'bg-primary-soft',
                        )}
                      >
                        <b className="text-right whitespace-nowrap tabular">{i.amount}</b>
                        <span className="min-w-0 break-words">
                          <span className={on ? 'font-bold' : 'font-medium'}>{i.name}</span>
                          {i.detail && <span className="text-[15px] text-muted">, {i.detail}</span>}
                        </span>
                        <NoneLeft name={i.name} short />
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))}
          </div>
        </section>

        <section
          aria-label={t('cook.current')}
          className="flex min-h-0 flex-col rounded-[20px] border border-border bg-surface px-7 pt-[22px] pb-6 max-sm:px-4 max-sm:pt-4 max-sm:pb-4"
        >
          {current ? (
            <>
              <div className="flex shrink-0 gap-1.5" aria-hidden="true">
                {steps.map((s, n) => {
                  const key = `${n}-${s.text}`;
                  return (
                    <span
                      key={key}
                      className={cn('h-[6px] flex-1 rounded-[3px]', n <= at ? 'bg-vivid' : 'bg-border')}
                    />
                  );
                })}
              </div>
              <div
                ref={scroller}
                className="flex min-h-0 flex-1 flex-col items-start gap-5 overflow-y-auto pt-5 max-sm:gap-3 max-sm:pt-3"
              >
                <p className="text-[17px] text-muted" data-testid="cook-step">
                  {partOf(current) && <b className="text-primary">{partOf(current)}, </b>}
                  {t(partOf(current) ? 'cook.stepOf' : 'cook.step', { n: at + 1, total: steps.length })}
                </p>
                <StepText lines={current.lines} />
                <Launch
                  steps={steps}
                  at={at}
                  dish={{ week: search.week, slot: search.slot, recipe, guests }}
                  title={k.data.title}
                  part={partOf(current)}
                  grouped={grouped}
                />
              </div>
              <Running at={at} dish={search} onStep={(n) => stay({ step: n + 1 })} />
              <div className="flex shrink-0 gap-3 pt-4">
                <button
                  type="button"
                  className={cn(NAV, 'border border-border-strong bg-surface-raised')}
                  disabled={at === 0}
                  onClick={() => stay({ step: at })}
                >
                  {t('cook.previous')}
                </button>
                <button
                  type="button"
                  className={cn(NAV, 'bg-primary text-primary-foreground active:bg-primary-active')}
                  disabled={at >= steps.length - 1}
                  onClick={() => stay({ step: at + 2 })}
                >
                  {t('cook.next')}
                </button>
              </div>
            </>
          ) : (
            <>
              <p className="flex-1 text-[19px] text-muted">{t('cook.noSteps')}</p>
              <Running at={-1} dish={search} onStep={(n) => stay({ step: n + 1 })} />
            </>
          )}
        </section>
      </div>
    </div>
  );
}
const NAV = 'h-[68px] flex-1 rounded-[34px] text-[19px] font-semibold disabled:opacity-45 max-sm:h-[56px]';

function StepText({ lines }: { lines: StepLine[] }) {
  const t = useT();
  return lines.map((l, n) => {
    const key = `${n}-${l.kind}`;
    if (l.kind === 'tip')
      return (
        <p
          key={key}
          className="rounded-[14px] bg-surface-sunken px-[18px] py-[13px] text-[19px] leading-[1.4] max-sm:text-[17px]"
        >
          <b>{t('steps.tip')}</b>
          <Runs runs={l.runs} />
        </p>
      );
    return (
      <p
        key={key}
        className={cn(
          'max-w-full break-words',
          l.kind === 'text'
            ? 'text-[34px]/[1.4] max-sm:text-[24px]/[1.4]'
            : 'text-[26px]/[1.4] max-sm:text-[20px]/[1.4]',
        )}
      >
        {l.kind === 'bullet' && '• '}
        <Runs runs={l.runs} />
      </p>
    );
  });
}

/** One button per duration of the step, gone once its timer is started. */
function Launch({
  steps,
  at,
  dish,
  title,
  part,
  grouped,
}: {
  steps: Kitchen['sections'][number]['steps'];
  at: number;
  dish: Dish;
  title: string;
  part: string;
  grouped: boolean;
}) {
  const t = useT();
  const going = useTimers().filter((x) => sameDish(x.dish, dish) && x.step === at);
  const { timers, lines } = steps[at];
  const left = timers.map((x, rank) => ({ ...x, rank })).filter((x) => !going.some((g) => g.rank === x.rank));
  if (!left.length) return null;
  const place = t(part ? 'cook.stepShort' : 'cook.stepShortAlone', { n: at + 1 });
  const whole = t(part ? 'cook.stepOf' : 'cook.step', { n: at + 1, total: steps.length });
  return (
    <div className="flex max-w-full flex-wrap gap-3">
      {left.map((x) => (
        <button
          key={x.rank}
          type="button"
          className="inline-flex min-h-[64px] max-w-full items-center gap-3 rounded-[32px] border-2 border-primary bg-surface-raised py-2 pr-6 pl-[18px]"
          onClick={() =>
            startTimer({
              dish,
              title,
              step: at,
              rank: x.rank,
              // R-COOK-04: of a plate, the timer is the one of its component.
              name: grouped ? part : x.name,
              detail: grouped ? x.name : [part, place].filter(Boolean).join(', '),
              where: [part, whole].filter(Boolean).join(', '),
              lines,
              minutes: x.minutes,
            })
          }
        >
          <Timer className="size-[22px] shrink-0" aria-hidden="true" />
          <span className="min-w-0 text-left leading-[1.25]">
            <b className="block text-[19px] text-primary">
              {t('cook.launch', { time: durationText(x.minutes) })}
            </b>
            <span className="block truncate text-[16px]">
              {grouped ? `${part}, ${x.name.charAt(0).toLowerCase()}${x.name.slice(1)}` : x.name}
            </span>
          </span>
        </button>
      ))}
    </div>
  );
}

/** The timers going on, those of another dish included, whatever the step; the first to end at the top. */
function Running({ at, dish, onStep }: { at: number; dish: Dish; onStep: (step: number) => void }) {
  const t = useT();
  const show = useShowStep();
  const timers = useTimers();
  const now = useNow(timers);
  const [asked, setAsked] = useState('');
  const running = timers.filter((x) => secondsLeft(x, now) > 0);
  if (!running.length) return null;
  return (
    <ul
      aria-label={t('cook.timers')}
      className="mt-3.5 flex max-h-[200px] shrink-0 flex-col gap-2 overflow-y-auto max-sm:max-h-[128px]"
    >
      {running.map((x) => {
        const here = sameDish(x.dish, dish);
        const left = clock(secondsLeft(x, now));
        const sure = asked === x.id;
        return (
          <li
            key={x.id}
            data-testid="timer"
            className={cn(
              'flex h-[60px] shrink-0 items-center gap-2 rounded-2xl border-2 bg-primary-soft pr-2 pl-[18px]',
              here && x.step === at ? 'border-primary' : 'border-transparent',
            )}
          >
            <button
              type="button"
              aria-label={t('timer.show', { name: x.name, left })}
              className="flex h-full min-w-0 flex-1 items-center gap-4 text-left"
              onClick={() => (here ? onStep(x.step) : show(x))}
            >
              <b className="min-w-[88px] text-[28px] text-primary tabular max-sm:min-w-[72px] max-sm:text-[22px]">
                {left}
              </b>
              <span className="min-w-0 leading-[1.25]">
                <b className="block truncate text-[17px] font-semibold">{x.name}</b>
                <span className="block truncate text-[14px] text-muted">
                  {here ? x.detail : `${x.title}, ${x.detail}`}
                </span>
              </span>
            </button>
            <button
              type="button"
              aria-label={t(sure ? 'timer.confirmStop' : 'timer.askStop', { name: x.name })}
              className={cn(
                'flex h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-full text-[16px] font-semibold',
                sure ? 'bg-primary px-4 text-primary-foreground' : 'text-muted',
              )}
              onClick={() => (sure ? stopTimer(x.id) : setAsked(x.id))}
              onBlur={() => setAsked('')}
            >
              {sure ? t('timer.sure') : <X className="size-6" aria-hidden="true" />}
            </button>
          </li>
        );
      })}
    </ul>
  );
}
