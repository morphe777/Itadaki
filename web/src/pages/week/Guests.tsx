import { Minus, Plus, RotateCcw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useT } from '@/i18n';
import type { Slot } from '@/lib/api';

/** R-WEEK-05: the number of guests follows Administration (people present) until it is set by hand. */
export function GuestsEditor({ slot, onChange }: { slot: Slot; onChange: (guests: number | null) => void }) {
  const t = useT();
  const title = slot.guests_auto ? t('week.guestsAuto') : t('week.guestsManual');
  return (
    <div className="flex flex-col gap-2" data-testid="guests-editor">
      <p className="text-xs text-muted">
        {slot.guests === 0 && slot.guests_auto ? t('week.guestsNobody') : title}
      </p>
      <div className="flex items-center gap-1">
        <Button
          size="icon-sm"
          aria-label={t('week.guestsLess')}
          disabled={slot.guests <= 0}
          onClick={() => onChange(slot.guests - 1)}
        >
          <Minus />
        </Button>
        <span className="w-8 text-center text-sm font-semibold tabular" data-testid="guests">
          {slot.guests}
        </span>
        <Button size="icon-sm" aria-label={t('week.guestsMore')} onClick={() => onChange(slot.guests + 1)}>
          <Plus />
        </Button>
      </div>
      {!slot.guests_auto && (
        <Button variant="ghost" size="sm" className="justify-start" onClick={() => onChange(null)}>
          <RotateCcw />
          {t('week.guestsReset')}
        </Button>
      )}
    </div>
  );
}
