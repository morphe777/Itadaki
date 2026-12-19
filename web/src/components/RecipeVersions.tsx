import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronRight, Crown, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { fromRows, IngredientRows, toRows } from '@/components/IngredientRows';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/card';
import { deleteAsk, useConfirm } from '@/components/ui/confirm';
import { Field, Input, Select, Textarea } from '@/components/ui/input';
import { errorText, useLang, useT } from '@/i18n';
import { api, type Rating, type Recipe, type RecipeVersion } from '@/lib/api';
import { formatDate } from '@/lib/utils';

export const RATING_TONE = { failed: 'danger', good: 'success', again: 'primary' } as const;

/** R-RATE-01: the three levels, as a badge. */
export function RatingBadge({ rating }: { rating: Rating }) {
  const t = useT();
  if (!rating) return null;
  return <Badge tone={RATING_TONE[rating]}>{t(`rating.${rating}`)}</Badge>;
}

/** R-VERSION-01: dated variants of a recipe, compared with the main one, promoted in one click. */
export function RecipeVersions({ recipe, onPromoted }: { recipe: Recipe; onPromoted: (r: Recipe) => void }) {
  const t = useT();
  const lang = useLang();
  const qc = useQueryClient();
  const key = ['versions', recipe.id];
  const versions = useQuery({
    queryKey: key,
    queryFn: () => api.get<RecipeVersion[]>(`/recipes/${recipe.id}/versions`),
  });
  const [open, setOpen] = useState<number | null>(null);
  const create = useMutation({
    mutationFn: () => api.post<RecipeVersion>(`/recipes/${recipe.id}/versions`, {}),
    onSuccess: (v) => {
      qc.invalidateQueries({ queryKey: key });
      setOpen(v.id);
    },
  });
  return (
    <section className="flex flex-col gap-2" aria-label={t('versions.title')}>
      <div className="flex items-center gap-2">
        <h3 className="text-sm font-medium text-muted">{t('versions.title')}</h3>
        <Button size="sm" variant="ghost" className="ml-auto text-primary" onClick={() => create.mutate()}>
          <Plus />
          {t('versions.new')}
        </Button>
      </div>
      {create.error && <p className="text-sm text-danger">{errorText(lang, create.error)}</p>}
      {(versions.data ?? []).map((v) => (
        <div key={v.id} className="rounded-lg border border-border">
          <button
            type="button"
            className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm"
            aria-expanded={open === v.id}
            onClick={() => setOpen(open === v.id ? null : v.id)}
          >
            <ChevronRight
              className={`size-4 text-muted transition-transform ${open === v.id ? 'rotate-90' : ''}`}
            />
            <span className="font-medium">{t('versions.number', { n: v.number })}</span>
            <span className="text-muted">{formatDate(v.created_at, lang)}</span>
            <RatingBadge rating={v.rating} />
            <span className="min-w-0 flex-1 truncate text-muted">{v.comment}</span>
            <span className="shrink-0 text-xs text-muted" data-testid="version-changes">
              {v.changes.length ? `${v.changes.length} ≠` : t('versions.same')}
            </span>
          </button>
          {open === v.id && (
            <VersionEditor
              recipe={recipe}
              version={v}
              onSaved={() => qc.invalidateQueries({ queryKey: key })}
              onGone={(r) => {
                setOpen(null);
                qc.invalidateQueries({ queryKey: key });
                if (r) onPromoted(r);
              }}
            />
          )}
        </div>
      ))}
    </section>
  );
}

function VersionEditor({
  recipe,
  version,
  onSaved,
  onGone,
}: {
  recipe: Recipe;
  version: RecipeVersion;
  onSaved: () => void;
  onGone: (promoted: Recipe | null) => void;
}) {
  const t = useT();
  const confirm = useConfirm();
  const lang = useLang();
  const qc = useQueryClient();
  const [rows, setRows] = useState(toRows(version.ingredients));
  const [steps, setSteps] = useState(version.steps.join('\n'));
  const [servings, setServings] = useState(version.base_servings);
  const [rating, setRating] = useState<Rating>(version.rating);
  const [comment, setComment] = useState(version.comment);
  const url = `/recipes/${recipe.id}/versions/${version.id}`;
  const body = () => ({
    base_servings: servings,
    ingredients: fromRows(rows),
    steps: steps
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean),
    rating,
    comment,
  });
  const save = useMutation({ mutationFn: () => api.put<RecipeVersion>(url, body()), onSuccess: onSaved });
  const promote = useMutation({
    mutationFn: async () => {
      await api.put(url, body());
      return api.post<Recipe>(`${url}/promote`, {});
    },
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: ['recipes'] });
      onGone(r);
    },
  });
  const remove = useMutation({ mutationFn: () => api.del(url), onSuccess: () => onGone(null) });
  const error = save.error ?? promote.error ?? remove.error;
  return (
    <div className="flex flex-col gap-3 border-t border-border p-3">
      {version.changes.length > 0 && (
        <ul className="flex flex-col gap-0.5 text-sm" aria-label={t('versions.title')}>
          {version.changes.map((c) => (
            <li key={`${c.change}-${c.name}`}>
              <span className="font-medium">{c.name}</span>{' '}
              {c.change === 'changed' && (
                <span className="text-muted">
                  {c.main || '—'} → {c.version || '—'}
                </span>
              )}
              {c.change === 'added' && (
                <span className="text-success">
                  + {t('versions.added')} {c.version}
                </span>
              )}
              {c.change === 'removed' && <span className="text-danger">− {t('versions.removed')}</span>}
            </li>
          ))}
        </ul>
      )}
      <div className="grid gap-3 sm:grid-cols-[120px_160px_1fr]">
        <Field label={t('versions.servings')}>
          <Input
            type="number"
            min={1}
            value={servings}
            onChange={(e) => setServings(Number(e.target.value))}
          />
        </Field>
        <Field label={t('rating.label')}>
          <Select value={rating} onChange={(e) => setRating(e.target.value as Rating)}>
            <option value="">{t('rating.none')}</option>
            {(['failed', 'good', 'again'] as const).map((r) => (
              <option key={r} value={r}>
                {t(`rating.${r}`)}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t('versions.comment')}>
          <Input value={comment} onChange={(e) => setComment(e.target.value)} />
        </Field>
      </div>
      <IngredientRows legend={t('recipes.ingredients')} value={rows} onChange={setRows} />
      <Field label={t('recipes.steps')}>
        <Textarea rows={4} value={steps} onChange={(e) => setSteps(e.target.value)} />
      </Field>
      {error && <p className="text-sm text-danger">{errorText(lang, error)}</p>}
      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          variant="danger-ghost"
          onClick={async () => {
            if (await confirm(deleteAsk(t, t('versions.confirmDelete', { n: version.number }))))
              remove.mutate();
          }}
        >
          <Trash2 />
          {t('common.delete')}
        </Button>
        <Button
          size="sm"
          className="ml-auto"
          onClick={async () => {
            const yes = await confirm({
              title: t('versions.promote'),
              text: t('versions.confirmPromote', { n: version.number }),
              confirm: t('versions.promote'),
            });
            if (yes) promote.mutate();
          }}
        >
          <Crown />
          {t('versions.promote')}
        </Button>
        <Button size="sm" variant="primary" disabled={save.isPending} onClick={() => save.mutate()}>
          {t('common.save')}
        </Button>
      </div>
    </div>
  );
}
