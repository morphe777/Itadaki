import { Loader2, Plus, X } from 'lucide-react';
import { useRef, useState } from 'react';
import { useT } from '@/i18n';
import { correctSpelling, keepSpelling } from '@/lib/spelling';
import { cn } from '@/lib/utils';
import { Button } from './ui/button';
import { useSuggest } from './ui/suggest';

const NONE: string[] = [];

/** Same key as the server (R-EQUIP-02): case, accents and extra spaces ignored. */
export const equipmentKey = (name: string) =>
  name.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().split(/\s+/).filter(Boolean).join(' ');

/** R-EQUIP-06, R-TAG-01: « four À PIZZA » → « Four à pizza », like the server. */
export const tidyWord = (name: string) => name.charAt(0).toUpperCase() + name.slice(1).toLowerCase();

/** A list of words shown as tags inside the field: add (Enter or « + »), remove (×). No duplicate. The field only
 * grows when its line is full. onPending: the text typed but not added yet. spelling: R-DISC-11, the word is added at
 * once, then corrected; the correction is said and can be undone. suggestions: words offered while typing.
 * keepTyped: a word typed is added when the field is left, or by a comma. */
export function WordListEditor({
  items,
  onChange,
  label,
  tidy = (name) => name,
  onPending,
  spelling = false,
  suggestions = NONE,
  keepTyped = false,
  plain = false,
  id,
  'aria-describedby': describedBy,
}: {
  items: string[];
  onChange: (items: string[]) => void;
  label: string;
  tidy?: (name: string) => string;
  onPending?: (text: string) => void;
  spelling?: boolean;
  suggestions?: string[];
  keepTyped?: boolean;
  /** The recipe card: no frame, the field comes with « + » (its text is `plain`). */
  plain?: false | string;
  id?: string;
  'aria-describedby'?: string;
}) {
  const t = useT();
  const [value, setValue] = useState('');
  const [error, setError] = useState('');
  const [adding, setAdding] = useState(false);
  const [checking, setChecking] = useState<string[]>([]);
  const [fixed, setFixed] = useState<{ from: string; to: string } | null>(null);
  const input = useRef<HTMLInputElement>(null);
  // The correction comes later: it applies to the list as it is then.
  const latest = useRef({ items, onChange });
  latest.current = { items, onChange };
  const replace = (from: string, to: string) => {
    const { items: now, onChange: change } = latest.current;
    if (!now.includes(from)) return false;
    const twin = now.some((i) => i !== from && equipmentKey(i) === equipmentKey(to));
    change(twin ? now.filter((i) => i !== from) : now.map((i) => (i === from ? to : i)));
    return true;
  };
  const add = async (text = value) => {
    const name = tidy(text.split(/\s+/).filter(Boolean).join(' '));
    if (!name) return;
    if (items.some((i) => equipmentKey(i) === equipmentKey(name))) {
      setError(t('equipment.duplicate', { name }));
      return;
    }
    onChange([...items, name]);
    setValue('');
    onPending?.('');
    setError('');
    setFixed(null);
    if (!spelling) return;
    setChecking((c) => [...c, name]);
    const right = await correctSpelling(name);
    setChecking((c) => c.filter((x) => x !== name));
    if (right !== name && replace(name, right)) setFixed({ from: name, to: right });
  };
  const typed = equipmentKey(value);
  const suggest = useSuggest(
    typed
      ? suggestions
          .filter(
            (s) => equipmentKey(s).includes(typed) && !items.some((i) => equipmentKey(i) === equipmentKey(s)),
          )
          .sort(
            (a, b) => Number(equipmentKey(b).startsWith(typed)) - Number(equipmentKey(a).startsWith(typed)),
          )
          .slice(0, 8)
      : NONE,
    add,
    false,
  );
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-start gap-2">
        {/* biome-ignore lint/a11y/useKeyWithClickEvents: a click beside the tags goes to the input, reached by Tab */}
        {/* biome-ignore lint/a11y/noStaticElementInteractions: same */}
        <div
          className={
            plain === false
              ? 'relative flex min-h-9 min-w-0 flex-1 cursor-text flex-wrap items-center gap-1 rounded-lg border border-border-strong bg-surface px-1.5 py-1 shadow-xs transition-colors focus-within:border-primary focus-within:ring-3 focus-within:ring-ring hover:border-border-hover pointer-coarse:min-h-11'
              : 'relative flex min-w-0 flex-1 flex-wrap items-center gap-2'
          }
          onClick={(e) => e.target === e.currentTarget && input.current?.focus()}
        >
          {items.map((item) => (
            <span
              key={item}
              className={cn(
                'inline-flex max-w-full items-center gap-0.5 rounded-full bg-surface-sunken pr-0.5 pl-2.5 text-sm pointer-coarse:h-9',
                plain === false
                  ? 'h-6.5 border border-border-strong'
                  : 'h-[28px] pr-1 font-medium text-band-foreground',
              )}
            >
              <span className="truncate">{item}</span>
              {checking.includes(item) && (
                <Loader2
                  className="size-3 text-muted motion-safe:animate-spin"
                  aria-label={t('disc.spellChecking')}
                />
              )}
              <button
                type="button"
                aria-label={t('equipment.remove', { name: item })}
                className="inline-flex size-5 shrink-0 items-center justify-center rounded-full text-subtle hover:bg-danger-soft hover:text-danger pointer-coarse:size-8"
                onClick={() => onChange(items.filter((i) => i !== item))}
              >
                <X className="size-3.5" />
              </button>
            </span>
          ))}
          {plain !== false && !adding && (
            <Button
              size="sm"
              variant="ghost"
              className="h-[28px] px-1.5 text-primary pointer-coarse:h-[44px]"
              onClick={() => {
                setAdding(true);
                requestAnimationFrame(() => input.current?.focus());
              }}
            >
              <Plus />
              {plain}
            </Button>
          )}
          <input
            hidden={plain !== false && !adding}
            {...(suggestions.length > 0 && suggest.input)}
            ref={input}
            id={id}
            aria-describedby={describedBy}
            aria-label={label}
            placeholder={items.length === 0 ? label : undefined}
            maxLength={60}
            className={cn(
              'h-6.5 min-w-24 bg-transparent text-foreground outline-none! placeholder:text-subtle pointer-coarse:h-9',
              plain === false
                ? 'flex-1 border-0! px-1 shadow-none!'
                : 'w-40 rounded-lg border border-primary px-2 pointer-coarse:h-[44px]',
            )}
            value={value}
            onChange={(e) => {
              setValue(e.target.value);
              onPending?.(e.target.value);
              setError('');
              suggest.typed(e.target.value);
            }}
            onBlur={() => {
              suggest.close();
              if (keepTyped) add();
              setAdding(false);
            }}
            onKeyDown={(e) => {
              if (suggest.onKeyDown(e)) return;
              if (e.key === 'Enter' || (keepTyped && e.key === ',')) {
                e.preventDefault();
                add();
              }
            }}
          />
          {suggest.list}
        </div>
        {plain === false && (
          <Button disabled={!value.trim()} onClick={() => add()}>
            <Plus />
            {t('common.add')}
          </Button>
        )}
      </div>
      {error && <p className="text-xs text-danger">{error}</p>}
      {fixed && (
        <p className="text-xs text-muted" role="status">
          {t('disc.spellFixed', fixed)}{' '}
          <button
            type="button"
            className="text-primary underline"
            onClick={() => {
              keepSpelling(fixed.from);
              replace(fixed.to, fixed.from);
              setFixed(null);
            }}
          >
            {t('common.undo')}
          </button>
        </p>
      )}
    </div>
  );
}
