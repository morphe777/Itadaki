import { Minus, Plus, Undo2 } from 'lucide-react';
import { useT } from '@/i18n';
import { cn } from '@/lib/utils';

/** R-COOK-02: the people a dish is cooked for, from 1 to 20. Another number than planned: one touch goes back to it.
 * Nothing is written: neither the menu, nor the recipe, nor the shopping list. */
export function People({
  value,
  planned,
  onChange,
  testid = 'cook-guests',
}: {
  value: number;
  planned: number;
  onChange: (n: number) => void;
  testid?: string;
}) {
  const t = useT();
  const round =
    'flex size-[48px] shrink-0 items-center justify-center rounded-full border text-primary active:bg-primary-soft disabled:opacity-45';
  const plain = 'border-border-strong bg-surface-raised';
  return (
    <div className="flex items-center gap-2.5">
      {value !== planned && (
        <button
          type="button"
          aria-label={t('cook.back')}
          className={cn(round, 'border-transparent bg-primary-soft')}
          onClick={() => onChange(planned)}
        >
          <Undo2 className="size-[22px]" aria-hidden="true" />
        </button>
      )}
      <button
        type="button"
        aria-label={t('cook.fewer')}
        disabled={value <= 1}
        className={cn(round, plain)}
        onClick={() => onChange(value - 1)}
      >
        <Minus className="size-[22px]" aria-hidden="true" />
      </button>
      <b
        aria-live="polite"
        className="min-w-[36px] text-center text-[28px] font-bold tabular"
        data-testid={testid}
      >
        {value}
      </b>
      <button
        type="button"
        aria-label={t('cook.more')}
        disabled={value >= 20}
        className={cn(round, plain)}
        onClick={() => onChange(value + 1)}
      >
        <Plus className="size-[22px]" aria-hidden="true" />
      </button>
    </div>
  );
}
