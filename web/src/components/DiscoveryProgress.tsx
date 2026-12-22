import { Check, Loader2, X } from 'lucide-react';
import { StepBar } from '@/components/StepBar';
import { Button } from '@/components/ui/button';
import { Tip } from '@/components/ui/tooltip';
import { useT } from '@/i18n';
import type { DiscoveryState } from '@/lib/api';
import { duration, useElapsed } from '@/pages/week/shared';

/** The first two prepare a batch of dishes, the others are done again for each dish. */
const STEPS = ['keywords', 'titles', 'search', 'write', 'check', 'photo'] as const;
const TRIES = 3; // dishes tried at most for each recipe wanted, as in the engine

/** R-DISC-12: the search going on: recipes found, step, dish being worked on, last dishes tried. Same look as the
 * follow-up of the menu engine. */
export function DiscoveryProgress({
  run,
  cancelling,
  onCancel,
}: {
  run: NonNullable<DiscoveryState['run']>;
  cancelling: boolean;
  onCancel: () => void;
}) {
  const t = useT();
  const elapsed = useElapsed(run.started_at);
  const index = Math.max(0, STEPS.indexOf((run.step || 'keywords') as (typeof STEPS)[number]));
  const last = run.log.slice(-4).reverse();
  return (
    <section
      aria-label={t('disc.running')}
      className="flex flex-col gap-4 rounded-[20px] border border-espresso-border bg-espresso p-5 text-espresso-foreground"
      data-testid="discovery-progress"
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
        <Loader2 className="size-4 text-vivid-soft motion-safe:animate-spin" aria-hidden="true" />
        <span className="flex items-baseline gap-1.5" role="status">
          <span className="font-display text-[34px] leading-none font-bold text-espresso-success tabular">
            {run.added}
          </span>
          <span className="text-base font-semibold tabular">
            {t('disc.counter', { total: run.requested })}
          </span>
        </span>
        <span className="text-xs opacity-80 tabular">{t('disc.elapsed', { time: duration(elapsed) })}</span>
        <Button
          size="sm"
          className="ml-auto border-white/25 bg-transparent text-inherit hover:bg-white/10"
          disabled={cancelling}
          onClick={onCancel}
        >
          <X />
          {cancelling ? t('wk.cancelling') : t('wk.cancel')}
        </Button>
      </div>
      <StepBar
        className="sm:grid-cols-6"
        index={index}
        steps={STEPS.map((key) => ({ key, label: t(`disc.short.${key}`) }))}
      />
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
        {index < 2 || !run.current ? (
          t(`disc.step.${STEPS[index]}`)
        ) : (
          <>
            <span className="font-semibold">{run.current}</span>
            {run.current_words.map((w) => (
              <span key={w} className="rounded-full bg-white/15 px-2 py-0.5 text-xs">
                {w}
              </span>
            ))}
            <span className="text-xs opacity-80 tabular">
              {t('disc.dishNumber', { n: run.tried + 1, max: run.requested * TRIES })}
            </span>
          </>
        )}
      </div>
      {last.length > 0 && (
        <ul
          className="flex flex-col gap-1 border-t border-white/15 pt-3 text-xs"
          aria-label={t('disc.lastDishes')}
        >
          {last.map((l) => {
            const kept = l.result !== 'discarded';
            return (
              <li key={l.title} className="flex items-center gap-2">
                {kept ? (
                  <Check className="size-3.5 shrink-0 text-espresso-success" aria-hidden="true" />
                ) : (
                  <X className="size-3.5 shrink-0 text-espresso-danger" aria-hidden="true" />
                )}
                <span className="min-w-0 truncate font-medium">{l.name ?? l.title}</span>
                <Tip title={l.name ?? l.title} label={l.reason || t(`disc.result.${l.result}`)}>
                  <span className="min-w-0 truncate opacity-75">
                    {l.reason || t(`disc.result.${l.result}`)}
                  </span>
                </Tip>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
