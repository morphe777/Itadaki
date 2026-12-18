import { Link } from '@tanstack/react-router';
import { Check, Plus, TriangleAlert, X } from 'lucide-react';
import { useState } from 'react';
import { useT } from '@/i18n';
import { cn } from '@/lib/utils';
import { Button } from './ui/button';
import { Input } from './ui/input';

/** Same key as the server (R-EQUIP-02): case, accents and extra spaces ignored. */
export const equipmentKey = (name: string) =>
  name.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().split(/\s+/).filter(Boolean).join(' ');

/** R-EQUIP-02: the equipment list of Administration: add (Enter or « + »), remove (×). No duplicate. */
export function EquipmentListEditor({
  items,
  onChange,
}: {
  items: string[];
  onChange: (items: string[]) => void;
}) {
  const t = useT();
  const [value, setValue] = useState('');
  const [error, setError] = useState('');
  const add = () => {
    const name = value.split(/\s+/).filter(Boolean).join(' ');
    if (!name) return;
    if (items.some((i) => equipmentKey(i) === equipmentKey(name))) {
      setError(t('equipment.duplicate', { name }));
      return;
    }
    onChange([...items, name]);
    setValue('');
    setError('');
  };
  return (
    <div className="flex flex-col gap-2">
      {items.length > 0 && (
        <ul className="flex flex-wrap gap-1.5">
          {items.map((item) => (
            <li
              key={item}
              className="inline-flex h-7 items-center gap-1 rounded-full border border-border-strong bg-surface-raised pr-1 pl-3 text-sm"
            >
              {item}
              <button
                type="button"
                aria-label={t('equipment.remove', { name: item })}
                className="inline-flex size-5 items-center justify-center rounded-full text-subtle hover:bg-danger-soft hover:text-danger"
                onClick={() => onChange(items.filter((i) => i !== item))}
              >
                <X className="size-3.5" />
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="flex gap-2">
        <Input
          aria-label={t('equipment.new')}
          placeholder={t('equipment.new')}
          value={value}
          onChange={(e) => {
            setValue(e.target.value);
            setError('');
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              add();
            }
          }}
        />
        <Button disabled={!value.trim()} onClick={add}>
          <Plus />
          {t('common.add')}
        </Button>
      </div>
      {error && <p className="text-xs text-danger">{error}</p>}
    </div>
  );
}

/** R-EQUIP-01: the equipment a recipe or a component needs, ticked in the Administration list. An item missing
 * from the list (older data) stays shown, marked, until it is unticked. */
export function EquipmentPicker({
  catalog,
  value,
  onChange,
}: {
  catalog: string[];
  value: string[];
  onChange: (value: string[]) => void;
}) {
  const t = useT();
  const has = (name: string) => value.some((v) => equipmentKey(v) === equipmentKey(name));
  const extra = value.filter((v) => !catalog.some((c) => equipmentKey(c) === equipmentKey(v)));
  const toggle = (name: string) =>
    onChange(has(name) ? value.filter((v) => equipmentKey(v) !== equipmentKey(name)) : [...value, name]);
  if (catalog.length === 0 && extra.length === 0)
    return (
      <p className="text-sm text-subtle">
        {t('equipment.emptyList')}{' '}
        <Link to="/administration" hash="constraints" className="text-primary underline">
          {t('nav.admin')}
        </Link>
      </p>
    );
  const chip = (name: string, missing = false) => {
    const on = has(name);
    return (
      <button
        key={name}
        type="button"
        aria-pressed={on}
        title={missing ? t('equipment.missing') : undefined}
        onClick={() => toggle(name)}
        className={cn(
          'inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-sm transition-colors pointer-coarse:h-10',
          on
            ? missing
              ? 'border-danger-border bg-danger-soft text-danger'
              : 'border-success-border bg-success-soft text-success'
            : 'border-border-strong bg-surface-raised text-muted hover:border-border-hover hover:text-foreground',
        )}
      >
        {missing ? <TriangleAlert className="size-3.5" /> : on && <Check className="size-3.5" />}
        {name}
      </button>
    );
  };
  return (
    <div className="flex flex-wrap gap-1.5">
      {catalog.map((c) => chip(c))}
      {extra.map((e) => chip(e, true))}
    </div>
  );
}
