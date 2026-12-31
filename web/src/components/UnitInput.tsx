import { useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { useT } from '@/i18n';
import { api } from '@/lib/api';
import { matching, rightUnit } from '@/lib/units';
import { Input } from './ui/input';
import { useSuggest } from './ui/suggest';

const NONE: string[] = [];

/** R-UNIT-01: a unit of the closed list, chosen or completed while typing. Anything else is refused by the field, which
 * names the right spelling when it knows it. */
export function UnitInput({
  value,
  onChange,
  className,
}: {
  value: string;
  onChange: (unit: string) => void;
  className?: string;
}) {
  const t = useT();
  const units =
    useQuery({ queryKey: ['units'], queryFn: () => api.get<string[]>('/units'), staleTime: Infinity }).data ??
    NONE;
  const input = useRef<HTMLInputElement>(null);
  const [typing, setTyping] = useState(false);
  // The whole list on a click; once typing, only what fits, and nothing when the unit is already complete.
  const fitting = typing ? matching(value, units) : units;
  const options = fitting.length === 1 && fitting[0] === value ? NONE : fitting;
  const suggest = useSuggest(options, onChange, true);
  const wrong = units.length > 0 && value.trim() !== '' && !units.includes(value.trim());
  const right = wrong ? rightUnit(value, units) : '';
  const message = !wrong
    ? ''
    : right
      ? t('units.wrongUse', { unit: value, right })
      : t('units.wrong', { unit: value });
  // The form is not sent while a unit is wrong.
  useEffect(() => input.current?.setCustomValidity(message), [message]);
  const shown = !typing && message;
  return (
    <div className="relative min-w-0">
      <Input
        {...suggest.input}
        ref={input}
        aria-label={t('shopping.unit')}
        className={className}
        aria-invalid={!!shown || undefined}
        value={value}
        onChange={(e) => {
          setTyping(true);
          onChange(e.target.value);
          suggest.typed(e.target.value);
        }}
        onKeyDown={suggest.onKeyDown}
        onBlur={(e) => {
          setTyping(false);
          suggest.close();
          if (e.target.value !== value.trim()) onChange(value.trim());
        }}
      />
      {suggest.list}
      {shown && (
        <p
          role="alert"
          className="absolute top-full right-0 z-20 mt-0.5 w-max max-w-80 rounded-md border border-danger-border bg-surface-raised px-2 py-1 text-xs text-danger shadow-md"
        >
          {right ? (
            <button type="button" className="underline" onClick={() => onChange(right)}>
              {message}
            </button>
          ) : (
            message
          )}
        </p>
      )}
    </div>
  );
}
