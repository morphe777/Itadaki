import { type KeyboardEvent, useId, useState } from 'react';
import { cn } from '@/lib/utils';

/** The list under a field one types in: arrows to move, Enter or Tab to take, Escape to close, or a click.
 * first: the first line is ready to be taken as soon as something is typed. */
export function useSuggest(options: string[], onPick: (option: string) => void, first: boolean) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState(-1);
  const shown = open && options.length > 0;
  const active = shown ? Math.min(at, options.length - 1) : -1;
  const close = () => {
    setOpen(false);
    setAt(-1);
  };
  const pick = (option: string) => {
    onPick(option);
    close();
  };
  return {
    close,
    /** To call when the text changes. */
    typed: (text: string) => {
      setOpen(true);
      setAt(first && text.trim() ? 0 : -1);
    },
    /** true: the key was for the list. */
    onKeyDown: (e: KeyboardEvent): boolean => {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        if (!shown) setOpen(true);
        const step = e.key === 'ArrowDown' ? 1 : -1;
        setAt(shown ? (active + step + options.length) % options.length : 0);
        return true;
      }
      if (!shown) return false;
      if (e.key === 'Escape') {
        e.preventDefault(); // the window behind stays open
        e.stopPropagation();
        close();
        return true;
      }
      if ((e.key === 'Enter' || e.key === 'Tab') && active >= 0) {
        if (e.key === 'Enter') e.preventDefault(); // Tab also goes on to the next field
        pick(options[active]);
        return true;
      }
      return false;
    },
    input: {
      role: 'combobox',
      autoComplete: 'off',
      'aria-expanded': shown,
      'aria-controls': shown ? id : undefined,
      'aria-autocomplete': 'list' as const,
      'aria-activedescendant': active >= 0 ? `${id}-${active}` : undefined,
      onClick: () => setOpen(true),
    },
    list: shown && (
      <div
        id={id}
        role="listbox"
        className="absolute top-full left-0 z-30 mt-1 max-h-56 w-max min-w-full overflow-y-auto rounded-lg border border-border bg-surface-raised p-1 shadow-lg"
      >
        {options.map((o, n) => (
          <div
            key={o}
            id={`${id}-${n}`}
            role="option"
            tabIndex={-1}
            aria-selected={n === active}
            ref={(el) => {
              if (n === active) el?.scrollIntoView({ block: 'nearest' });
            }}
            className={cn(
              'cursor-pointer rounded-md px-2.5 py-1 text-sm pointer-coarse:py-2.5',
              n === active ? 'bg-primary-soft text-primary' : 'hover:bg-primary-softer',
            )}
            onPointerDown={(e) => e.preventDefault()} // the field keeps the focus
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => pick(o)}
            onKeyDown={() => undefined} // the keys are read by the field
          >
            {o}
          </div>
        ))}
      </div>
    ),
  };
}
