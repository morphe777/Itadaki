import { Plus, Trash2, Undo2 } from 'lucide-react';
import { type ReactNode, useRef } from 'react';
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

const PLAIN_COLUMNS =
  'group/row grid min-h-[34px] grid-cols-[138px_minmax(0,1fr)_54px_72px_28px] items-center border-b border-border max-[1099px]:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_60px_88px_44px] pointer-coarse:min-h-[46px] pointer-coarse:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_64px_76px_44px]';
/** A field that looks like text until it is pointed at or typed in. */
export const PLAIN =
  'h-[30px] border-transparent bg-transparent px-[7px] shadow-none placeholder:text-transparent hover:border-border group-hover/row:placeholder:text-subtle focus:bg-surface focus:placeholder:text-subtle pointer-coarse:h-[44px] pointer-coarse:px-1.5 pointer-coarse:placeholder:text-subtle';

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
  plain = false,
}: {
  legend: ReactNode;
  value: IngredientRow[];
  onChange: (rows: IngredientRow[]) => void;
  /** R-VERSION-02: what differs from the main recipe, coloured. */
  compare?: VersionCompare;
  /** The recipe card: a list to read, whose fields show under the mouse or the keyboard. */
  plain?: boolean;
}) {
  const t = useT();
  const rows = useRowKeys(value.length);
  const box = useRef<HTMLFieldSetElement>(null);
  const diff = compare?.ingredients.length === value.length ? compare.ingredients : undefined;
  const set = (n: number, patch: Partial<IngredientRow>) =>
    onChange(value.map((x, i) => (i === n ? { ...x, ...patch } : x)));
  return (
    <fieldset ref={box} className={cn('flex min-w-0 flex-col', !plain && 'gap-2')}>
      <legend
        className={cn(
          plain ? 'flex h-8 items-center gap-1.5 text-lg font-bold' : 'mb-1 text-sm font-medium text-muted',
        )}
      >
        {legend}
      </legend>
      {plain && <div className="mt-1.5 border-t border-border" />}
      {value.length > 0 && !plain && (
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
            <div className={plain ? PLAIN_COLUMNS : COLUMNS}>
              <Input
                aria-label={t('recipes.ingredient')}
                className={cn(plain && [PLAIN, '-ml-[7px] w-[calc(100%+7px)] font-semibold'])}
                placeholder={plain ? t('recipes.ingredient') : undefined}
                value={ing.name}
                onChange={(e) => set(n, { name: e.target.value })}
              />
              <Input
                aria-label={t('recipes.ingredientDetail')}
                className={cn(plain && [PLAIN, 'text-muted'])}
                placeholder={plain ? t('card.detail') : undefined}
                value={ing.detail}
                onChange={(e) => set(n, { detail: e.target.value })}
              />
              <Input
                aria-label={t('shopping.quantity')}
                inputMode="decimal"
                className={cn(plain && [PLAIN, 'text-right font-semibold tabular'])}
                placeholder={plain ? t('card.quantity') : undefined}
                value={ing.q}
                onChange={(e) => set(n, { q: e.target.value })}
              />
              <UnitInput
                value={ing.unit}
                className={cn(plain && PLAIN)}
                onChange={(unit) => set(n, { unit })}
              />
              <Button
                size="icon-sm"
                variant="danger-ghost"
                className={cn(
                  plain &&
                    'opacity-0 group-hover/row:opacity-100 focus-visible:opacity-100 pointer-coarse:size-[44px] pointer-coarse:opacity-100',
                )}
                aria-label={plain ? t('card.removeIngredient', { name: ing.name }) : t('common.delete')}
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
        className={cn('self-start text-primary', plain && 'h-[34px] px-0 pointer-coarse:h-[44px]')}
        onClick={() => {
          onChange([...value, { name: '', detail: '', unit: '', q: '' }]);
          if (plain)
            requestAnimationFrame(() =>
              box.current
                ?.querySelectorAll<HTMLInputElement>(`input[aria-label="${t('recipes.ingredient')}"]`)
                [value.length]?.focus(),
            );
        }}
      >
        <Plus />
        {t('recipes.addIngredient')}
      </Button>
    </fieldset>
  );
}
