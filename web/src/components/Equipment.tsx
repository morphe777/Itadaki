import { Link } from '@tanstack/react-router';
import { Check, TriangleAlert } from 'lucide-react';
import { Tip } from '@/components/ui/tooltip';
import { useT } from '@/i18n';
import { cn } from '@/lib/utils';
import { equipmentKey, WordListEditor } from './WordListEditor';

/** R-EQUIP-06: « four À PIZZA » → « Four à pizza », like the server. */
const tidy = (name: string) => name.charAt(0).toUpperCase() + name.slice(1).toLowerCase();

/** R-EQUIP-02: the equipment list of Administration. */
export function EquipmentListEditor(props: { items: string[]; onChange: (items: string[]) => void }) {
  const t = useT();
  return <WordListEditor {...props} label={t('equipment.new')} tidy={tidy} />;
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
    const button = (
      <button
        key={name}
        type="button"
        aria-pressed={on}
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
    if (!missing) return button;
    return (
      <Tip key={name} title={t('equipment.missingChip')} label={t('equipment.missing')}>
        {button}
      </Tip>
    );
  };
  return (
    <div className="flex flex-wrap gap-1.5">
      {catalog.map((c) => chip(c))}
      {extra.map((e) => chip(e, true))}
    </div>
  );
}
