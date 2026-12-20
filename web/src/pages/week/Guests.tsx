import { Minus, Plus, RotateCcw, Users } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Popover, PopoverAnchor, PopoverContent } from '@/components/ui/popover';
import { Tip } from '@/components/ui/tooltip';
import { useT } from '@/i18n';
import type { Slot, Week } from '@/lib/api';
import { weekGuests } from './stats';

/** − n +, saved at once; « back to automatic » when the number was set by hand. */
function Stepper({
  value,
  auto = true,
  help,
  testId,
  labels = ['week.guestsLess', 'week.guestsMore'],
  onChange,
}: {
  value: number;
  /** false: « back to automatic » is offered. */
  auto?: boolean;
  help: string;
  testId: string;
  labels?: [string, string];
  onChange: (guests: number | null) => void;
}) {
  const t = useT();
  return (
    <div className="flex flex-col gap-2" data-testid={testId}>
      <p className="text-xs text-muted">{help}</p>
      <div className="flex items-center gap-1">
        <Button
          size="icon-sm"
          aria-label={t(labels[0])}
          disabled={value <= 0}
          onClick={() => onChange(value - 1)}
        >
          <Minus />
        </Button>
        <span className="w-8 text-center text-sm font-semibold tabular" data-testid="guests">
          {value}
        </span>
        <Button size="icon-sm" aria-label={t(labels[1])} onClick={() => onChange(value + 1)}>
          <Plus />
        </Button>
      </div>
      {!auto && (
        <Button variant="ghost" size="sm" className="justify-start" onClick={() => onChange(null)}>
          <RotateCcw />
          {t('week.guestsReset')}
        </Button>
      )}
    </div>
  );
}

/** R-WEEK-05: the number of guests follows Administration (people present) until it is set by hand. */
export function GuestsEditor({
  slot,
  onChange,
  onLeftovers,
}: {
  slot: Slot;
  onChange: (guests: number | null) => void;
  onLeftovers: (leftovers: number) => void;
}) {
  const t = useT();
  const title = slot.guests_auto ? t('week.guestsAuto') : t('week.guestsManual');
  return (
    <div className="flex flex-col gap-3">
      <h2 className="-mb-2 text-sm font-semibold">{t('week.guests')}</h2>
      <Stepper
        testId="guests-editor"
        value={slot.guests}
        auto={slot.guests_auto}
        help={slot.guests === 0 && slot.guests_auto ? t('week.guestsNobody') : title}
        onChange={onChange}
      />
      {/* R-LEFT-01 */}
      <h2 className="-mb-2 border-t border-border pt-3 text-sm font-semibold">{t('week.leftovers')}</h2>
      <Stepper
        testId="leftovers-editor"
        value={slot.leftovers}
        help={t('week.leftoversHelp')}
        labels={['week.leftoversLess', 'week.leftoversMore']}
        onChange={(n) => onLeftovers(n ?? 0)}
      />
    </div>
  );
}

/** R-WEEK-09: the same number of guests on every meal of the week, in one go. */
export function WeekGuests({ week, onChange }: { week: Week; onChange: (guests: number | null) => void }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const { value, varies, auto } = weekGuests(week.slots);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverAnchor asChild>
        <span>
          <Tip title={t('week.guestsWeek')} label={t('tip.guestsWeek')}>
            <Button
              size="icon"
              aria-label={t('week.guestsWeek')}
              aria-expanded={open}
              onClick={() => setOpen(true)}
            >
              <Users />
            </Button>
          </Tip>
        </span>
      </PopoverAnchor>
      <PopoverContent className="w-72">
        <h2 className="mb-1 text-sm font-semibold">{t('week.guestsWeek')}</h2>
        <Stepper
          testId="week-guests"
          value={value}
          auto={auto}
          help={t(varies ? 'week.guestsWeekVaries' : 'week.guestsWeekHelp')}
          onChange={onChange}
        />
      </PopoverContent>
    </Popover>
  );
}
