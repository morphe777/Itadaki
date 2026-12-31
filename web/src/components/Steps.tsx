import { Fragment } from 'react';
import { useT } from '@/i18n';
import { cn } from '@/lib/utils';

/** R-STEPS-02: a piece of a line; minutes: a duration, which gets a timer in the kitchen. */
export interface Run {
  text: string;
  mark: '' | 'bold' | 'italic';
  minutes?: number;
}
export interface StepLine {
  kind: 'text' | 'bullet' | 'tip';
  runs: Run[];
}
/** A step as the server reads it (domain/kitchen.py), the same for the card and for the kitchen. */
export interface ReadStep {
  /** Of the part that starts here, else empty. */
  title: string;
  /** The part it belongs to. */
  part: string;
  lines: StepLine[];
  timers: { minutes: number; name: string }[];
  /** R-COOK-03: the places, in the list, of the ingredients it uses. */
  uses: number[];
}

/** A line of a step: bold, italic, durations as pills. What was typed is always a text, never HTML. */
export function Runs({ runs }: { runs: Run[] }) {
  return runs.map((r, n) => {
    const key = `${n}-${r.text}`;
    if (r.minutes)
      return (
        <span
          key={key}
          data-duration=""
          className="rounded-[10px] bg-primary-soft px-[8px] py-px font-semibold whitespace-nowrap text-primary"
        >
          {r.text}
        </span>
      );
    if (r.mark === 'bold') return <b key={key}>{r.text}</b>;
    if (r.mark === 'italic') return <em key={key}>{r.text}</em>;
    return <Fragment key={key}>{r.text}</Fragment>;
  });
}

/** « 45 min », « 1 h 10 » */
export const durationText = (minutes: number) => {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (!h) return `${m}\u00a0min`;
  return m ? `${h}\u00a0h\u00a0${String(m).padStart(2, '0')}` : `${h}\u00a0h`;
};

/** The steps of the card, as the kitchen will show them. */
export function StepsPreview({ steps, className }: { steps: ReadStep[]; className?: string }) {
  const t = useT();
  return (
    <ol className={cn('border-t border-border', className)}>
      {steps.map((s, n) => {
        const key = `${n}-${s.lines.length}`;
        return (
          <li key={key}>
            {s.title && <p className="pt-[9px] pb-px font-bold text-primary">{s.title}</p>}
            <div className="flex gap-3 py-1">
              <span className="flex size-[22px] shrink-0 items-center justify-center rounded-full bg-surface-sunken text-xs font-bold text-band-foreground tabular">
                {n + 1}
              </span>
              <div className="min-w-0 flex-1 break-words">
                {s.lines.map((l, i) => {
                  const at = `${i}-${l.kind}`;
                  if (l.kind === 'text')
                    return (
                      <p key={at}>
                        <Runs runs={l.runs} />
                      </p>
                    );
                  return (
                    <p key={at} className="text-sm text-muted">
                      {l.kind === 'tip' ? t('steps.tip') : '• '}
                      <Runs runs={l.runs} />
                    </p>
                  );
                })}
              </div>
            </div>
          </li>
        );
      })}
    </ol>
  );
}
