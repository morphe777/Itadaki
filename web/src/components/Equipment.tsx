import { Link } from '@tanstack/react-router';
import { Check, ChevronDown, TriangleAlert } from 'lucide-react';
import { Checkbox } from '@/components/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Tip } from '@/components/ui/tooltip';
import { useT } from '@/i18n';
import { cn } from '@/lib/utils';
import { equipmentKey, tidyWord, WordListEditor } from './WordListEditor';

/** R-EQUIP-02: the equipment list of Administration. */
export function EquipmentListEditor(props: { items: string[]; onChange: (items: string[]) => void }) {
  const t = useT();
  return <WordListEditor {...props} label={t('equipment.new')} tidy={tidyWord} />;
}

interface Props {
  catalog: string[];
  value: string[];
  onChange: (value: string[]) => void;
}

function useEquipment({ catalog, value, onChange }: Props) {
  const has = (name: string) => value.some((v) => equipmentKey(v) === equipmentKey(name));
  const extra = value.filter((v) => !catalog.some((c) => equipmentKey(c) === equipmentKey(v)));
  const toggle = (name: string) =>
    onChange(has(name) ? value.filter((v) => equipmentKey(v) !== equipmentKey(name)) : [...value, name]);
  return { has, extra, toggle };
}

/** R-EQUIP-01 on the recipe card: what is ticked, three at most, and the whole list one click away. */
export function EquipmentMenu({ container, ...props }: Props & { container: HTMLElement | null }) {
  const t = useT();
  const { catalog, value } = props;
  const { has, extra, toggle } = useEquipment(props);
  const line = (name: string, missing = false) => (
    <label
      key={name}
      className={cn(
        'flex min-h-9 min-w-0 items-center gap-2.5 rounded-lg px-2.5 text-sm hover:bg-primary-softer pointer-coarse:min-h-[44px]',
        missing && 'text-danger',
      )}
    >
      <Checkbox checked={has(name)} onChange={() => toggle(name)} />
      <span className="min-w-0 break-words">{name}</span>
    </label>
  );
  return (
    <div className="flex min-w-0 items-center gap-2">
      {value.slice(0, 3).map((name) => (
        <span
          key={name}
          data-testid="equipment"
          className={cn(
            'inline-flex h-[26px] min-w-0 items-center rounded-full px-2.5 text-sm font-medium',
            extra.includes(name) ? 'bg-danger-soft text-danger' : 'bg-success-soft text-success',
          )}
        >
          <span className="truncate">{name}</span>
        </span>
      ))}
      {value.length > 3 && (
        <span className="shrink-0 rounded-full bg-success-soft px-2.5 text-sm leading-[26px] font-medium text-success tabular">
          +{value.length - 3}
        </span>
      )}
      <Popover modal>
        <PopoverTrigger asChild>
          <button
            type="button"
            aria-label={t('card.chooseEquipment')}
            className="inline-flex h-[28px] shrink-0 items-center gap-1.5 px-1.5 text-sm font-medium text-primary hover:underline pointer-coarse:h-[44px]"
          >
            {t('card.choose')}
            <ChevronDown className="size-3.5" aria-hidden="true" />
          </button>
        </PopoverTrigger>
        <PopoverContent
          container={container}
          aria-label={t('recipes.equipment')}
          className="w-[min(420px,calc(100vw-32px))] rounded-[14px] p-2"
        >
          {catalog.length === 0 && extra.length === 0 ? (
            <Empty />
          ) : (
            <div className="grid max-h-[320px] grid-cols-2 overflow-y-auto">
              {catalog.map((c) => line(c))}
              {extra.map((e) => line(e, true))}
            </div>
          )}
          {extra.length > 0 && <p className="px-2.5 pt-2 text-xs text-danger">{t('card.notInList')}</p>}
        </PopoverContent>
      </Popover>
    </div>
  );
}

function Empty() {
  const t = useT();
  return (
    <p className="text-sm text-subtle">
      {t('equipment.emptyList')}{' '}
      <Link to="/administration" hash="constraints" className="text-primary underline">
        {t('nav.admin')}
      </Link>
    </p>
  );
}

/** R-EQUIP-01: the equipment a recipe or a component needs, ticked in the Administration list. An item missing
 * from the list (older data) stays shown, marked, until it is unticked. */
export function EquipmentPicker(props: Props) {
  const t = useT();
  const { catalog } = props;
  const { has, extra, toggle } = useEquipment(props);
  if (catalog.length === 0 && extra.length === 0) return <Empty />;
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
