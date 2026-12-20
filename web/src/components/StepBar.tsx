import { Check } from 'lucide-react';
import { cn } from '@/lib/utils';

/** The steps of an engine on the brown card, with their names: done, going on, to come. */
export function StepBar({
  steps,
  index,
  className,
}: {
  steps: { key: string; label: string }[];
  index: number;
  className?: string;
}) {
  return (
    <ol className={cn('grid grid-cols-3 gap-x-2 gap-y-3', className)}>
      {steps.map((step, i) => (
        <li
          key={step.key}
          aria-current={i === index ? 'step' : undefined}
          className={cn('flex flex-col gap-1.5 text-xs whitespace-nowrap', i > index && 'opacity-60')}
        >
          <span
            className={cn(
              'h-1.5 rounded-full',
              i < index ? 'bg-[#e9772e]' : i === index ? 'bg-[#ffb37a]' : 'bg-white/20',
            )}
          />
          <span className={cn('flex items-center gap-1', i === index && 'font-semibold text-[#ffb37a]')}>
            {i < index && <Check className="size-3" aria-hidden="true" />}
            {step.label}
          </span>
        </li>
      ))}
    </ol>
  );
}
