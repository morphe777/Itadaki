import {
  CalendarRange,
  Check,
  type LucideIcon,
  MousePointerClick,
  RefreshCw,
  ShoppingBasket,
  Sparkles,
  Undo2,
  X,
} from 'lucide-react';
import { Dialog } from '@/components/ui/dialog';
import { useT } from '@/i18n';
import { cn } from '@/lib/utils';

const STEPS: [string, LucideIcon][] = [
  ['typical', CalendarRange],
  ['generate', Sparkles],
  ['choose', MousePointerClick],
  ['shop', ShoppingBasket],
];

const ACTIONS: [string, LucideIcon, string][] = [
  ['select', Check, 'bg-primary text-primary-foreground'],
  ['other', RefreshCw, 'bg-surface-sunken text-muted'],
  ['reject', X, 'bg-danger-soft text-danger'],
  ['undo', Undo2, 'bg-surface-sunken text-muted'],
];

/** How a week is made, and what each button of a proposal really does (what « Rejeter » changes, how to undo it). */
export function HowItWorks({ onClose }: { onClose: () => void }) {
  const t = useT();
  return (
    <Dialog open onClose={onClose} title={t('how.title')} className="w-[min(880px,calc(100vw-32px))]">
      <div className="flex flex-col gap-6 text-sm">
        <ol className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {STEPS.map(([key, Icon], i) => (
            <li key={key} className="flex flex-col gap-1.5 rounded-xl border border-border bg-surface p-4">
              <span className="flex items-center gap-2 text-primary">
                <Icon className="size-5" aria-hidden="true" />
                <span className="font-display text-lg font-bold tabular">{i + 1}</span>
              </span>
              <h3 className="font-semibold">{t(`how.${key}`)}</h3>
              <p className="text-muted">{t(`how.${key}Text`)}</p>
            </li>
          ))}
        </ol>
        <section className="flex flex-col gap-3">
          <h3 className="text-base font-semibold">{t('how.actions')}</h3>
          <dl className="flex flex-col divide-y divide-border rounded-xl border border-border bg-surface">
            {ACTIONS.map(([key, Icon, color]) => (
              <div key={key} className="grid gap-x-4 gap-y-1 px-4 py-3 sm:grid-cols-[150px_minmax(0,1fr)]">
                <dt className="flex items-center gap-2.5 self-start font-semibold">
                  <span
                    className={cn(
                      'inline-flex size-7 shrink-0 items-center justify-center rounded-lg [&_svg]:size-3.5',
                      color,
                    )}
                  >
                    <Icon aria-hidden="true" />
                  </span>
                  {t(`how.${key}`)}
                </dt>
                <dd className="text-muted sm:pt-1">{t(`how.${key}Text`)}</dd>
              </div>
            ))}
          </dl>
        </section>
        <p className="rounded-xl bg-primary-softer px-4 py-3 text-muted">{t('how.drag')}</p>
      </div>
    </Dialog>
  );
}
