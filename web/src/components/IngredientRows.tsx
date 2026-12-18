import { Plus, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useT } from '@/i18n';
import type { Ingredient } from '@/lib/api';
import { useRowKeys } from '@/lib/rowKeys';
import { formatQty } from '@/lib/utils';

/** An ingredient being edited: the quantity is kept as typed (« 0,5 »). */
export type IngredientRow = { name: string; detail: string; unit: string; q: string };

export const toRows = (list: Ingredient[]): IngredientRow[] =>
  list.map((i) => ({ name: i.name, detail: i.detail ?? '', unit: i.unit, q: formatQty(i.quantity) }));

export const fromRows = (rows: IngredientRow[]): Ingredient[] =>
  rows
    .filter((i) => i.name.trim())
    .map((i) => ({
      name: i.name.trim(),
      quantity: i.q.trim() === '' ? null : Number(i.q.replace(',', '.')),
      unit: i.unit,
      detail: i.detail.trim(),
    }));

/** R-ING-01: name (what is bought), detail (how it is cut), quantity, unit. */
export function IngredientRows({
  legend,
  value,
  onChange,
}: {
  legend: string;
  value: IngredientRow[];
  onChange: (rows: IngredientRow[]) => void;
}) {
  const t = useT();
  const rows = useRowKeys(value.length);
  const set = (n: number, patch: Partial<IngredientRow>) =>
    onChange(value.map((x, i) => (i === n ? { ...x, ...patch } : x)));
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="mb-1 text-sm font-medium text-muted">{legend}</legend>
      {value.map((ing, n) => (
        <div
          key={rows.keys[n]}
          className="grid grid-cols-[minmax(0,1fr)_minmax(0,0.8fr)_72px_88px_auto] items-center gap-2"
        >
          <Input
            aria-label={t('recipes.ingredient')}
            value={ing.name}
            onChange={(e) => set(n, { name: e.target.value })}
          />
          <Input
            aria-label={t('recipes.ingredientDetail')}
            placeholder={t('recipes.ingredientDetailPlaceholder')}
            value={ing.detail}
            onChange={(e) => set(n, { detail: e.target.value })}
          />
          <Input
            aria-label={t('shopping.quantity')}
            inputMode="decimal"
            value={ing.q}
            onChange={(e) => set(n, { q: e.target.value })}
          />
          <Input
            aria-label={t('shopping.unit')}
            value={ing.unit}
            onChange={(e) => set(n, { unit: e.target.value })}
          />
          <Button
            size="icon-sm"
            variant="danger-ghost"
            aria-label={t('common.delete')}
            onClick={() => {
              rows.remove(n);
              onChange(value.filter((_, i) => i !== n));
            }}
          >
            <Trash2 />
          </Button>
        </div>
      ))}
      <Button
        size="sm"
        variant="ghost"
        className="self-start text-primary"
        onClick={() => onChange([...value, { name: '', detail: '', unit: '', q: '' }])}
      >
        <Plus />
        {t('recipes.addIngredient')}
      </Button>
    </fieldset>
  );
}
