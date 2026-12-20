import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Field, Select } from '@/components/ui/input';
import { useT } from '@/i18n';
import { api, type Component } from '@/lib/api';

const CATEGORIES = ['protein', 'starch', 'vegetable', 'sauce'] as const;

/** R-PLATE-01: a plate composed by hand: at most one component per category. */
export function PlateDialog({
  current,
  busy,
  onSave,
  onClose,
}: {
  /** Components of the plate to change; empty for a new one. */
  current: number[];
  busy: boolean;
  onSave: (ids: number[]) => void;
  onClose: () => void;
}) {
  const t = useT();
  const comps = useQuery({ queryKey: ['components'], queryFn: () => api.get<Component[]>('/components') });
  const all = comps.data ?? [];
  const [picked, setPicked] = useState<Partial<Record<Component['category'], string>>>({});
  const value = (c: Component['category']) =>
    picked[c] ?? String(all.find((x) => x.category === c && current.includes(x.id))?.id ?? '');
  const chosen = CATEGORIES.map((c) => all.find((x) => String(x.id) === value(c))).filter(
    (x): x is Component => !!x,
  );
  // R-DIALOG-01: the components differ from those of the plate.
  const changed = chosen.length !== current.length || chosen.some((c) => !current.includes(c.id));
  const times = chosen.map((c) => c.minutes).filter((m): m is number => m !== null);
  return (
    <Dialog
      open
      onClose={onClose}
      title={t(current.length ? 'plate.edit' : 'plate.compose')}
      onOutside={() => {
        if (busy) return;
        if (changed && chosen.length) onSave(chosen.map((c) => c.id));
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
        {CATEGORIES.map((c) => (
          <Field key={c} label={t(`category.${c}`)}>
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
        ))}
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
