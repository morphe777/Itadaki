import { cn } from '@/lib/utils';

/** Two or three choices side by side, large enough for a thumb. */
export function Segments<K extends string>({
  label,
  options,
  value,
  onChange,
  className,
}: {
  label: string;
  options: { key: K; label: string }[];
  value: K;
  onChange: (key: K) => void;
  className?: string;
}) {
  return (
    <div
      role="tablist"
      aria-label={label}
      className={cn('flex gap-1 rounded-[14px] bg-surface-sunken p-1', className)}
    >
      {options.map((o) => (
        <button
          key={o.key}
          type="button"
          role="tab"
          aria-selected={value === o.key}
          className={cn(
            'min-h-[44px] min-w-0 flex-1 rounded-[11px] px-2 text-[15px] leading-5',
            value === o.key ? 'bg-surface-raised font-bold shadow-sm' : 'text-muted',
          )}
          onClick={() => onChange(o.key)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
