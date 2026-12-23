import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronRight, Crown, Loader2, Plus, Sparkles, Trash2 } from 'lucide-react';
import { type RefObject, useEffect, useState } from 'react';
import { fromRow, fromRows, IngredientRows, toRows } from '@/components/IngredientRows';
import { StepRows } from '@/components/StepRows';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/card';
import { deleteAsk, useConfirm } from '@/components/ui/confirm';
import { Field, Input, Select, Textarea } from '@/components/ui/input';
import { Tip } from '@/components/ui/tooltip';
import { errorText, useLang, useT } from '@/i18n';
import { api, type Rating, type Recipe, type RecipeVersion, type VersionCompare } from '@/lib/api';
import { useDebounced } from '@/lib/hooks';
import { cn, formatDate } from '@/lib/utils';

export const RATING_TONE = { failed: 'danger', improve: 'primary', again: 'success' } as const;

/** R-RATE-01: the three levels, as a badge. */
export function RatingBadge({ rating }: { rating: Rating }) {
  const t = useT();
  if (!rating) return null;
  return <Badge tone={RATING_TONE[rating]}>{t(`rating.${rating}`)}</Badge>;
}

const CHANGE_TEXT = { added: 'text-success', changed: 'text-primary', removed: 'text-danger' } as const;

/** R-VERSION-02: what a version changes, readable without opening it. */
function Summary({ version }: { version: RecipeVersion }) {
  const t = useT();
  const parts = [
    ...version.changes.map((c) => ({
      key: `${c.change}-${c.name}`,
      change: c.change,
      text:
        c.change === 'changed'
          ? `${c.name} ${c.main || '—'} → ${c.version || '—'}`
          : `${c.change === 'added' ? '+' : '−'} ${c.name} ${c.version}`.trim(),
    })),
    ...version.step_changes.map((s) => ({
      key: `step-${s.change}-${s.number}`,
      change: s.change,
      text: t(`versions.step.${s.change}`, { n: s.number }),
    })),
  ];
  return (
    <span className="flex flex-wrap gap-x-3 text-xs" data-testid="version-changes">
      {parts.length === 0 && <span className="text-muted">{t('versions.same')}</span>}
      {parts.map((p) => (
        <span key={p.key} className={CHANGE_TEXT[p.change]}>
          {p.text}
        </span>
      ))}
    </span>
  );
}

/** R-VERSION-01: dated variants of a recipe, compared with the main one, promoted in one click. */
export function RecipeVersions({
  recipe,
  onPromoted,
  saveRecipe,
  pending,
}: {
  recipe: Recipe;
  onPromoted: (r: Recipe) => void;
  /** Saves the form of the recipe first: a version copies what is on screen. */
  saveRecipe: () => Promise<unknown>;
  /** Set while the open version has unsaved changes: the form saves them with the recipe. */
  pending: RefObject<(() => Promise<unknown>) | null>;
}) {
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
    mutationFn: async () => {
      await saveRecipe();
      return api.post<RecipeVersion>(`/recipes/${recipe.id}/versions`, {});
    },
    onSuccess: (v) => {
      qc.invalidateQueries({ queryKey: key });
      setOpen(v.id);
    },
  });
  // R-REVIEW-01: the AI reads the recipe as it is on screen. Something wrong: its correction is a new version, opened;
  // the main recipe does not change.
  const [said, setSaid] = useState('');
  const review = useMutation({
    onMutate: () => setSaid(''),
    mutationFn: async () => {
      await saveRecipe();
      const r = await api.post<{ remarks: string[]; version: Partial<RecipeVersion> | null }>(
        `/recipes/${recipe.id}/review`,
      );
      if (!r.version) return { remarks: r.remarks, created: null };
      const comment = [t('versions.byAi'), ...r.remarks.map((x) => `- ${x}`)].join('\n').slice(0, 4000);
      const created = await api.post<RecipeVersion>(`/recipes/${recipe.id}/versions`, {
        ...r.version,
        comment,
      });
      return { remarks: r.remarks, created };
    },
    onSuccess: ({ remarks, created }) => {
      // Said here: a toast would be behind the window.
      setSaid(
        created
          ? t('versions.reviewed', { n: created.number })
          : remarks.join(' ') || t('versions.reviewedOk'),
      );
      if (!created) return;
      qc.invalidateQueries({ queryKey: key });
      setOpen(created.id);
    },
  });
  // Closing a version, or opening another one, saves what was typed, like the window of the recipe.
  const toggle = useMutation({
    mutationFn: async (_: number) => pending.current?.(),
    onSuccess: (_, id) => {
      qc.invalidateQueries({ queryKey: key });
      setOpen((o) => (o === id ? null : id));
    },
  });
  const failed = create.error ?? review.error ?? toggle.error;
  return (
    <section className="flex flex-col gap-2" aria-label={t('versions.title')}>
      <div className="flex items-center gap-2">
        <h3 className="text-sm font-medium text-muted">{t('versions.title')}</h3>
        <Tip title={t('versions.review')} label={t('tip.reviewRecipe')}>
          <span className="ml-auto">
            <Button
              size="sm"
              variant="ghost"
              className="text-primary"
              disabled={review.isPending || create.isPending}
              onClick={() => review.mutate()}
            >
              {review.isPending ? <Loader2 className="motion-safe:animate-spin" /> : <Sparkles />}
              {t(review.isPending ? 'versions.reviewing' : 'versions.review')}
            </Button>
          </span>
        </Tip>
        <Button
          size="sm"
          variant="ghost"
          className="text-primary"
          disabled={create.isPending || review.isPending}
          onClick={() => create.mutate()}
        >
          <Plus />
          {t('versions.new')}
        </Button>
      </div>
      {said && (
        <p className="text-sm text-success" role="status">
          {said}
        </p>
      )}
      {failed && <p className="text-sm text-danger">{errorText(lang, failed)}</p>}
      {(versions.data ?? []).map((v) => (
        <div key={v.id} className="rounded-lg border border-border">
          <button
            type="button"
            className="flex w-full flex-col gap-1 px-3 py-2 text-left text-sm"
            aria-expanded={open === v.id}
            onClick={() => toggle.mutate(v.id)}
          >
            <span className="flex w-full items-center gap-2">
              <ChevronRight
                className={`size-4 text-muted transition-transform ${open === v.id ? 'rotate-90' : ''}`}
              />
              <span className="font-medium">{t('versions.number', { n: v.number })}</span>
              <span className="text-muted">{formatDate(v.created_at, lang)}</span>
              <RatingBadge rating={v.rating} />
              <span className="min-w-0 flex-1 truncate text-muted">{v.comment}</span>
            </span>
            <Summary version={v} />
          </button>
          {open === v.id && (
            <VersionEditor
              recipe={recipe}
              version={v}
              pending={pending}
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
  pending,
  onSaved,
  onGone,
}: {
  recipe: Recipe;
  version: RecipeVersion;
  pending: RefObject<(() => Promise<unknown>) | null>;
  onSaved: () => void;
  onGone: (promoted: Recipe | null) => void;
}) {
  const t = useT();
  const confirm = useConfirm();
  const lang = useLang();
  const qc = useQueryClient();
  const [rows, setRows] = useState(toRows(version.ingredients));
  const [steps, setSteps] = useState(version.steps);
  const [servings, setServings] = useState(version.base_servings);
  const [rating, setRating] = useState<Rating>(version.rating);
  const [comment, setComment] = useState(version.comment);
  const long = version.comment.includes('\n'); // the remarks of the AI, one per line
  const url = `/recipes/${recipe.id}/versions/${version.id}`;
  const body = () => ({
    base_servings: servings,
    ingredients: fromRows(rows),
    steps: steps.map((s) => s.trim()).filter(Boolean),
    rating,
    comment,
  });
  const typed = JSON.stringify(body());
  const [saved, setSaved] = useState(typed);
  const persist = async () => {
    await api.put<RecipeVersion>(url, JSON.parse(typed));
    setSaved(typed);
    qc.invalidateQueries({ queryKey: ['versions', recipe.id] });
  };
  const save = useMutation({ mutationFn: persist, onSuccess: onSaved });
  useEffect(() => {
    pending.current = typed === saved ? null : persist;
    return () => {
      pending.current = null;
    };
  });
  // The differences follow the typing: the server compares, nothing is saved.
  const draft = useDebounced(JSON.stringify({ ingredients: rows.map(fromRow), steps }), 250);
  const compare = useQuery({
    queryKey: ['version-compare', recipe.id, version.id, draft],
    queryFn: () => api.post<VersionCompare>(`/recipes/${recipe.id}/versions/compare`, JSON.parse(draft)),
    placeholderData: keepPreviousData,
    staleTime: 0, // the main recipe may have changed since
  }).data;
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
      <div className="grid gap-3 sm:grid-cols-[120px_160px_1fr]">
        <Field
          label={
            compare && compare.base_servings !== servings
              ? `${t('versions.servings')} (${compare.base_servings} → ${servings})`
              : t('versions.servings')
          }
        >
          <Input
            type="number"
            min={1}
            className={cn(
              compare && compare.base_servings !== servings && 'border-primary-border bg-primary-soft/60',
            )}
            value={servings}
            onChange={(e) => setServings(Number(e.target.value))}
          />
        </Field>
        <Field label={t('rating.label')}>
          <Select value={rating} onChange={(e) => setRating(e.target.value as Rating)}>
            <option value="">{t('rating.none')}</option>
            {(['failed', 'improve', 'again'] as const).map((r) => (
              <option key={r} value={r}>
                {t(`rating.${r}`)}
              </option>
            ))}
          </Select>
        </Field>
        {long ? (
          <Field label={t('versions.comment')} className="sm:col-span-3">
            <Textarea
              rows={Math.min(8, comment.split('\n').length + 1)}
              maxLength={4000}
              value={comment}
              onChange={(e) => setComment(e.target.value)}
            />
          </Field>
        ) : (
          <Field label={t('versions.comment')}>
            <Input value={comment} onChange={(e) => setComment(e.target.value)} />
          </Field>
        )}
      </div>
      <IngredientRows legend={t('recipes.ingredients')} value={rows} onChange={setRows} compare={compare} />
      <StepRows value={steps} onChange={setSteps} compare={compare} />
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
