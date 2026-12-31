import { Tip } from '@/components/ui/tooltip';
import { useLang, useT } from '@/i18n';
import { cn } from '@/lib/utils';

export interface Bar {
  key: string;
  label: string;
  title: string;
  value: number;
  /** Said under the amount: a month that goes on, how far from the average. */
  note?: string;
}

/** One measure, week after week. The bar chosen is in full colour, the average is a dashed line. Each bar is a button
 * whose name says all: that is what a screen reader reads. */
export function Chart({
  bars,
  average,
  chosen,
  onChoose,
  say,
  label,
}: {
  bars: Bar[];
  average: number | null;
  chosen: string;
  onChoose: (key: string) => void;
  say: (value: number) => string;
  label: string;
}) {
  const t = useT();
  const lang = useLang();
  const most = Math.max(...bars.map((b) => b.value), average ?? 0) * 1.08; // room for the amount above its bar
  const step = niceStep(most / 5);
  const top = step * Math.ceil(most / step);
  const ticks = [...Array(Math.round(top / step) + 1).keys()].map((n) => n * step).reverse();
  const every = Math.ceil(bars.length / 14);
  return (
    <div
      className="grid min-h-44 flex-1 grid-cols-[auto_minmax(0,1fr)] grid-rows-[minmax(0,1fr)_auto] gap-x-2.5"
      data-testid="spend-columns"
    >
      <div aria-hidden="true" className="flex flex-col justify-between text-right text-xs text-muted tabular">
        {ticks.map((n) => (
          <span key={n} className="-my-2">
            {n.toLocaleString(lang, { maximumFractionDigits: 2 })} €
          </span>
        ))}
      </div>
      <div className="relative">
        <div aria-hidden="true" className="absolute inset-0 flex flex-col justify-between">
          {ticks.map((n) => (
            <span key={n} className="h-px bg-border" />
          ))}
        </div>
        <ul aria-label={label} className="absolute inset-0 flex">
          {bars.map((b) => {
            const on = b.key === chosen;
            return (
              <li key={b.key} className="h-full min-w-0 flex-1">
                <Tip title={say(b.value)} label={[b.title, b.note].filter(Boolean).join('\n')}>
                  <button
                    type="button"
                    aria-pressed={on}
                    aria-label={[`${b.title} : ${say(b.value)}`, b.note].filter(Boolean).join(', ')}
                    className="group relative flex size-full items-end justify-center rounded-sm px-[12%]"
                    onClick={() => onChoose(b.key)}
                  >
                    <span
                      className={cn(
                        'relative w-full max-w-12 rounded-t-[5px]',
                        on
                          ? 'bg-(--color-primary)'
                          : 'bg-(--color-primary)/65 group-hover:bg-(--color-primary)/80',
                      )}
                      style={{ height: `${(b.value / top) * 100}%` }}
                    />
                    {on && (
                      <span
                        aria-hidden="true"
                        className="absolute left-1/2 z-10 -translate-x-1/2 rounded-sm bg-surface px-1 text-sm font-semibold whitespace-nowrap tabular"
                        style={{ bottom: `calc(${(b.value / top) * 100}% + 3px)` }}
                      >
                        {say(b.value)}
                      </span>
                    )}
                  </button>
                </Tip>
              </li>
            );
          })}
        </ul>
        {average !== null && (
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 border-t-2 border-dashed border-foreground"
            style={{ bottom: `${(average / top) * 100}%` }}
          />
        )}
      </div>
      <span />
      <div aria-hidden="true" className="flex pt-1.5 text-xs text-muted tabular">
        {bars.map((b, n) => (
          <span
            key={b.key}
            className={cn(
              'flex min-w-0 flex-1 justify-center whitespace-nowrap',
              // Counted from the last one, the one looked at. The others are in the tooltip.
              (bars.length - 1 - n) % every !== 0 && 'invisible',
              bars.length > 6 && (bars.length - 1 - n) % (every * 2) !== 0 && 'max-sm:invisible',
            )}
          >
            {b.label}
          </span>
        ))}
      </div>
      {bars.length === 0 && <p className="text-sm text-muted">{t('spend.noneInPeriod')}</p>}
    </div>
  );
}

/** 1, 2, 5, 10, 20, 50…: the first one that is large enough. */
function niceStep(least: number): number {
  const power = 10 ** Math.floor(Math.log10(least || 1));
  return power * ([1, 2, 5].find((n) => n * power >= least) ?? 10);
}
