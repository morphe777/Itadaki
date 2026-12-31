import { Info, type LucideIcon } from 'lucide-react';
import { useState } from 'react';
import { Dialog } from '@/components/ui/dialog';
import { Tip } from '@/components/ui/tooltip';
import { useT } from '@/i18n';
import { cn } from '@/lib/utils';
import { RichText } from './ui/rich-text';

/** How a page works: its steps in order, then its buttons or its notions, then what is worth knowing. The words are in
 * the translations, under the name of the page: « how.week.title », « how.week.choose », « how.week.chooseText »… */
export interface Guide {
  page: string;
  steps: [string, LucideIcon][];
  /** Colour of the icon: the one of its button; without it, the neutral one. */
  notions: [string, LucideIcon, string?][];
}

export function HowTo({ guide: { page, steps, notions }, onClose }: { guide: Guide; onClose: () => void }) {
  const t = useT();
  const say = (key: string) => t(`how.${page}.${key}`);
  return (
    <Dialog open onClose={onClose} title={say('title')} className="w-[min(880px,calc(100vw-32px))]">
      <div className="flex flex-col gap-6 text-sm">
        <ol
          className={cn(
            'grid gap-3 sm:grid-cols-2',
            steps.length === 3 ? 'lg:grid-cols-3' : 'lg:grid-cols-4',
          )}
        >
          {steps.map(([key, Icon], i) => (
            <li key={key} className="flex flex-col gap-1.5 rounded-xl border border-border bg-surface p-4">
              <span className="flex items-center gap-2 text-primary">
                <Icon className="size-5" aria-hidden="true" />
                <span className="font-display text-lg font-bold tabular">{i + 1}</span>
              </span>
              <h3 className="font-semibold">{say(key)}</h3>
              <p className="text-muted">{say(`${key}Text`)}</p>
            </li>
          ))}
        </ol>
        <section className="flex flex-col gap-3">
          <h3 className="text-base font-semibold">{say('notions')}</h3>
          <dl className="flex flex-col divide-y divide-border rounded-xl border border-border bg-surface">
            {notions.map(([key, Icon, color = 'bg-surface-sunken text-muted']) => (
              <div key={key} className="grid gap-x-4 gap-y-1 px-4 py-3 sm:grid-cols-[180px_minmax(0,1fr)]">
                <dt className="flex items-center gap-2.5 self-start font-semibold">
                  <span
                    className={cn(
                      'inline-flex size-7 shrink-0 items-center justify-center rounded-lg [&_svg]:size-3.5',
                      color,
                    )}
                  >
                    <Icon aria-hidden="true" />
                  </span>
                  {say(key)}
                </dt>
                <dd className="text-muted sm:pt-1">{say(`${key}Text`)}</dd>
              </div>
            ))}
          </dl>
        </section>
        <div className="rounded-xl bg-primary-softer px-4 py-3 text-muted">
          <RichText text={say('note')} />
        </div>
      </div>
    </Dialog>
  );
}

/** The round « i » beside the tabs of a page. */
export function HelpButton({ guide }: { guide: Guide }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const label = t(`how.${guide.page}.title`);
  return (
    <>
      <Tip title={label}>
        <button
          type="button"
          aria-label={label}
          className="inline-flex size-9 shrink-0 items-center justify-center rounded-full border border-border bg-surface text-primary hover:bg-primary-softer pointer-coarse:size-[44px]"
          onClick={() => setOpen(true)}
        >
          <Info className="size-4.5" aria-hidden="true" />
        </button>
      </Tip>
      {open && <HowTo guide={guide} onClose={() => setOpen(false)} />}
    </>
  );
}
