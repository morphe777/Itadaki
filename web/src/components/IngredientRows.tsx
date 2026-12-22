import { Plus, Trash2, Undo2 } from 'lucide-react';
import { UnitInput } from '@/components/UnitInput';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useT } from '@/i18n';
import type { Ingredient, VersionCompare } from '@/lib/api';
import { useRowKeys } from '@/lib/rowKeys';
import { cn, formatQty } from '@/lib/utils';

/** An ingredient being edited: the quantity is kept as typed (« 0,5 »). */
export type IngredientRow = { name: string; detail: string; unit: string; q: string };

/** The columns, the same for the titles and for every line. */
const COLUMNS =
  'grid grid-cols-[minmax(0,1fr)_minmax(0,0.8fr)_72px_96px_32px] items-center gap-2 pointer-coarse:grid-cols-[minmax(0,1fr)_minmax(0,0.8fr)_60px_88px_44px]';

export const toRows = (list: Ingredient[]): IngredientRow[] =>
  list.map((i) => ({ name: i.name, detail: i.detail ?? '', unit: i.unit, q: formatQty(i.quantity) }));

export const fromRow = (i: IngredientRow): Ingredient => ({
  name: i.name.trim(),
  quantity: i.q.trim() === '' ? null : Number(i.q.replace(',', '.')),
  unit: i.unit,
  detail: i.detail.trim(),
});

export const fromRows = (rows: IngredientRow[]): Ingredient[] =>
  rows.filter((i) => i.name.trim()).map(fromRow);

/** R-VERSION-02: colour of a line that differs from the main recipe; its text always says it too. */
export const CHANGE_BOX = {
  added: 'rounded-lg border border-success-border bg-success-soft/60 p-1.5',
  changed: 'rounded-lg border border-primary-border bg-primary-soft/60 p-1.5',
  removed: 'rounded-lg border border-danger-border bg-danger-soft/60 p-1.5 text-danger',
} as const;

/** R-ING-01: name (what is bought), detail (how it is cut), quantity, unit. */
export function IngredientRows({
  legend,
  value,
  onChange,
  compare,
}: {
  legend: string;
  value: IngredientRow[];
  onChange: (rows: IngredientRow[]) => void;
  /** R-VERSION-02: what differs from the main recipe, coloured. */
  compare?: VersionCompare;
}) {
  const t = useT();
  const rows = useRowKeys(value.length);
  const diff = compare?.ingredients.length === value.length ? compare.ingredients : undefined;
  const set = (n: number, patch: Partial<IngredientRow>) =>
    onChange(value.map((x, i) => (i === n ? { ...x, ...patch } : x)));
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="mb-1 text-sm font-medium text-muted">{legend}</legend>
      {value.length > 0 && (
        // For the eyes only: each field already says its name.
        <div
          aria-hidden="true"
          data-testid="ingredient-columns"
          className={cn(COLUMNS, 'text-xs text-muted')}
        >
          <span>{t('recipes.ingredient')}</span>
          <span className="truncate">{t('recipes.ingredientDetail')}</span>
          <span>{t('shopping.quantity')}</span>
          <span>{t('shopping.unit')}</span>
        </div>
      )}
      {value.map((ing, n) => {
        const d = diff?.[n];
        return (
          <div
            key={rows.keys[n]}
            data-change={d?.change || undefined}
            className={cn('flex flex-col gap-1', d?.change && CHANGE_BOX[d.change])}
          >
            <div className={COLUMNS}>
              <Input
                aria-label={t('recipes.ingredient')}
                value={ing.name}
                onChange={(e) => set(n, { name: e.target.value })}
              />
              <Input
                aria-label={t('recipes.ingredientDetail')}
                value={ing.detail}
                onChange={(e) => set(n, { detail: e.target.value })}
              />
              <Input
                aria-label={t('shopping.quantity')}
                inputMode="decimal"
                value={ing.q}
                onChange={(e) => set(n, { q: e.target.value })}
              />
              <UnitInput value={ing.unit} onChange={(unit) => set(n, { unit })} />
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
            {d?.change === 'added' && (
              <p className="text-xs font-medium text-success">+ {t('versions.added')}</p>
            )}
            {d?.change === 'changed' && (
              <p className="text-xs font-medium text-primary">
                {d.main || '—'} → {d.version || '—'}
              </p>
            )}
          </div>
        );
      })}
      {compare?.ingredients_removed.map((i) => (
        <div
          key={`${i.name}-${i.unit}-${i.quantity}`}
          data-change="removed"
          className={cn('flex items-center gap-2 text-sm', CHANGE_BOX.removed)}
        >
          <span>−</span>
          <del className="min-w-0 flex-1 break-words">
            {[i.name, i.detail, `${formatQty(i.quantity)} ${i.unit}`.trim()].filter(Boolean).join(', ')}
          </del>
          <Button size="sm" onClick={() => onChange([...value, ...toRows([i])])}>
            <Undo2 />
            {t('versions.restore')}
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
