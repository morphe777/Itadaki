import { useQuery } from '@tanstack/react-query';
import { Plus, X } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Field, Select } from '@/components/ui/input';
import { useLang, useT } from '@/i18n';
import { api, type Component } from '@/lib/api';

type Single = 'protein' | 'starch' | 'sauce';
const VEGETABLES_MAX = 4; // as in the API, which refuses more

/** R-PLATE-01: a plate composed by hand: at most one protein, one starch, one sauce, and several vegetables. */
export function PlateDialog({
  current,
  busy,
  onSave,
  onClose,
  children,
  touched = false,
}: {
  /** Components of the plate to change; empty for a new one. */
  current: number[];
  busy: boolean;
  onSave: (ids: number[]) => void;
  onClose: () => void;
  /** R-PLATE-04: what a known plate has more (photo, rating). touched: changed there, so there is something to save. */
  children?: ReactNode;
  touched?: boolean;
}) {
  const t = useT();
  const lang = useLang();
  const comps = useQuery({ queryKey: ['components'], queryFn: () => api.get<Component[]>('/components') });
  // The lists are in alphabetical order, accents apart (É with E).
  const all = [...(comps.data ?? [])].sort((a, b) => a.name.localeCompare(b.name, lang));
  const [picked, setPicked] = useState<Partial<Record<Single, string>>>({});
  const [vegetables, setVegetables] = useState<string[] | null>(null); // null: those of the plate, untouched
  const byId = (id: string) => all.find((x) => String(x.id) === id);
  const value = (c: Single) =>
    picked[c] ?? String(all.find((x) => x.category === c && current.includes(x.id))?.id ?? '');
  const placed = current.map(String).filter((id) => byId(id)?.category === 'vegetable');
  const rows = vegetables ?? (placed.length ? placed : ['']);
  const chosen = [value('protein'), value('starch'), ...rows, value('sauce')]
    .map(byId)
    .filter((x): x is Component => !!x);
  // R-DIALOG-01: the components differ from those of the plate.
  const changed = chosen.length !== current.length || chosen.some((c) => !current.includes(c.id));
  const times = chosen.map((c) => c.minutes).filter((m): m is number => m !== null);
  const single = (c: Single) => (
    <Field label={t(`category.${c}`)}>
      <Select value={value(c)} onChange={(e) => setPicked({ ...picked, [c]: e.target.value })}>
        <option value="">—</option>
        {all
          .filter((x) => x.category === c)
          .map((x) => (
            <option key={x.id} value={x.id}>
              {x.name}
            </option>
          ))}
      </Select>
    </Field>
  );
  return (
    <Dialog
      open
      onClose={onClose}
      title={t(current.length ? 'plate.edit' : 'plate.compose')}
      onOutside={() => {
        if (busy) return;
        if ((changed || touched) && chosen.length) onSave(chosen.map((c) => c.id));
        else onClose();
      }}
    >
      <form
        className="flex flex-col gap-4"
        data-testid="plate-dialog"
        onSubmit={(e) => {
          e.preventDefault();
          if (chosen.length) onSave(chosen.map((c) => c.id));
        }}
      >
        <p className="text-sm text-muted">
          {comps.isSuccess && all.length === 0 ? t('plate.none') : t('plate.help')}
        </p>
        {children}
        <div className="grid gap-4 sm:grid-cols-2">
          {single('protein')}
          {single('starch')}
          {rows.map((id, i) => (
            <div
              // biome-ignore lint/suspicious/noArrayIndexKey: a line has no other identity than its place
              key={i}
              className="flex items-end gap-2"
            >
              <Field
                className="flex-1"
                label={i ? t('plate.vegetableN', { n: i + 1 }) : t('category.vegetable')}
              >
                <Select
                  value={id}
                  onChange={(e) => setVegetables(rows.map((x, j) => (j === i ? e.target.value : x)))}
                >
                  <option value="">—</option>
                  {all
                    .filter((x) => x.category === 'vegetable')
                    .filter((x) => String(x.id) === id || !rows.includes(String(x.id)))
                    .map((x) => (
                      <option key={x.id} value={x.id}>
                        {x.name}
                      </option>
                    ))}
                </Select>
              </Field>
              {rows.length > 1 && (
                <Button
                  size="icon"
                  variant="danger-ghost"
                  aria-label={t('plate.removeVegetable', { n: i + 1 })}
                  onClick={() => setVegetables(rows.filter((_, j) => j !== i))}
                >
                  <X />
                </Button>
              )}
            </div>
          ))}
          {rows.length < VEGETABLES_MAX && (
            <Button
              variant="ghost"
              className="self-end justify-self-start text-primary"
              onClick={() => setVegetables([...rows, ''])}
            >
              <Plus />
              {t('plate.addVegetable')}
            </Button>
          )}
          <div className="sm:col-start-1">{single('sauce')}</div>
        </div>
        <div className="flex items-center gap-2">
          {times.length > 0 && (
            <span className="text-sm text-muted">{t('plate.minutes', { n: Math.max(...times) })}</span>
          )}
          <Button className="ml-auto" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" variant="primary" disabled={busy || chosen.length === 0}>
            {t(current.length ? 'common.save' : 'plate.place')}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
