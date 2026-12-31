import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Crown, Layers, Plus, Trash2 } from 'lucide-react';
import { type RefObject, useEffect, useRef, useState } from 'react';
import { fromRow, fromRows, IngredientRows, toRows } from '@/components/IngredientRows';
import { StepRows } from '@/components/StepRows';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/card';
import { deleteAsk, useConfirm } from '@/components/ui/confirm';
import { Dialog } from '@/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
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

const keyOf = (recipe: number) => ['versions', recipe];

/** R-VERSION-01, R-REVIEW-01: the versions of a recipe, a new one, and the recipe read again by the AI.
 * saveRecipe: the form first, both work on what is on screen. */
export function useVersions(recipe: Recipe | null, saveRecipe: () => Promise<unknown>) {
  const t = useT();
  const lang = useLang();
  const qc = useQueryClient();
  const id = recipe?.id ?? 0;
  const list = useQuery({
    queryKey: keyOf(id),
    queryFn: () => api.get<RecipeVersion[]>(`/recipes/${id}/versions`),
    enabled: !!recipe,
  });
  const versions = list.data ?? [];
  const [opened, setOpened] = useState<number | null>(null);
  const refresh = () => qc.invalidateQueries({ queryKey: keyOf(id) });
  const create = useMutation({
    mutationFn: async () => {
      await saveRecipe();
      return api.post<RecipeVersion>(`/recipes/${id}/versions`, {});
    },
    onSuccess: async (v) => {
      await refresh();
      setOpened(v.id);
    },
  });
  // R-REVIEW-01: something wrong: its correction is a new version, to be opened (R-VERSION-03); the main recipe does
  // not change.
  const review = useMutation({
    mutationFn: async () => {
      await saveRecipe();
      const r = await api.post<{ remarks: string[]; version: Partial<RecipeVersion> | null }>(
        `/recipes/${id}/review`,
      );
      if (!r.version) return { remarks: r.remarks, created: null };
      const comment = [t('versions.byAi'), ...r.remarks.map((x) => `- ${x}`)].join('\n').slice(0, 4000);
      const created = await api.post<RecipeVersion>(`/recipes/${id}/versions`, {
        ...r.version,
        comment,
        unread: true,
      });
      return { remarks: r.remarks, created };
    },
    onSuccess: refresh,
  });
  const open = (v: RecipeVersion) => {
    setOpened(v.id);
    if (v.unread) api.put(`/recipes/${id}/versions/${v.id}`, { unread: false }).then(refresh, refresh);
  };
  const failed = create.error ?? review.error;
  const done = review.data;
  return {
    versions,
    unread: versions.filter((v) => v.unread).length,
    opened: versions.find((v) => v.id === opened) ?? null,
    open,
    close: () => setOpened(null),
    refresh,
    create,
    review,
    failed: failed ? errorText(lang, failed) : '',
    /** Said on the card: a toast would be behind the window. */
    said:
      done && !review.isPending
        ? done.created
          ? t('versions.reviewed', { n: done.created.number })
          : done.remarks.join(' ') || t('versions.reviewedOk')
        : '',
  };
}
type Versions = ReturnType<typeof useVersions>;

/** The round button of the card, with the number of proposals not opened yet, and its menu. */
export function VersionsMenu({
  recipe,
  versions: v,
  container,
}: {
  recipe: Recipe;
  versions: Versions;
  container: HTMLElement | null;
}) {
  const t = useT();
  const lang = useLang();
  const about = (x: RecipeVersion) => {
    const first = t('versions.byAi');
    const remarks = x.comment.split('\n').filter((l) => l.startsWith('- ')).length;
    return x.comment.startsWith(first) ? t('versions.remarks', { n: remarks }) : x.comment;
  };
  return (
    <DropdownMenu>
      <Tip title={t('versions.title')} label={t('versions.help')}>
        <DropdownMenuTrigger asChild>
          <Button
            size="icon"
            className="relative rounded-full bg-surface text-primary"
            aria-label={v.unread ? t('versions.unread', { n: v.unread }) : t('versions.title')}
          >
            <Layers />
            {v.unread > 0 && (
              <span
                data-testid="versions-unread"
                className="absolute -top-1 -right-1 h-[18px] min-w-[18px] rounded-full bg-primary px-1 text-2xs leading-[18px] font-semibold text-primary-foreground tabular"
              >
                {v.unread}
              </span>
            )}
          </Button>
        </DropdownMenuTrigger>
      </Tip>
      <DropdownMenuContent
        align="end"
        container={container}
        className="max-h-[min(480px,70vh)] w-[min(340px,calc(100vw-32px))] overflow-y-auto rounded-[14px] p-2"
      >
        <div className="flex items-center gap-2 rounded-lg bg-surface-sunken px-2.5 py-2">
          <span className="min-w-0 flex-1">
            <b className="block font-semibold">{t('versions.main')}</b>
            <span className="text-xs text-muted">
              {t('versions.changedOn', { date: formatDate(recipe.updated_at, lang) })}
            </span>
          </span>
          <Check className="size-4 text-success" aria-hidden="true" />
        </div>
        {v.versions.map((x) => (
          <DropdownMenuItem key={x.id} className="py-2" onSelect={() => v.open(x)}>
            <span className="min-w-0 flex-1">
              <span className="flex items-center gap-1.5">
                <b className="font-semibold">{t('versions.number', { n: x.number })}</b>
                <RatingBadge rating={x.rating} />
                {x.unread && (
                  <span
                    className="size-2 rounded-full bg-primary"
                    role="img"
                    aria-label={t('versions.new1')}
                  />
                )}
              </span>
              <span className="block truncate text-xs text-muted">
                {[formatDate(x.created_at, lang), about(x)].filter(Boolean).join(', ')}
              </span>
            </span>
            <span className="text-sm font-medium text-primary">{t('versions.compare')}</span>
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem
          className="font-medium text-primary [&_svg]:text-primary"
          disabled={v.create.isPending || v.review.isPending}
          onSelect={() => v.create.mutate()}
        >
          <Plus />
          {t('versions.new')}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** A version against the main recipe, in its own window. R-DIALOG-01: a click outside saves what was typed. */
export function VersionWindow({
  recipe,
  versions: v,
  onPromoted,
}: {
  recipe: Recipe;
  versions: Versions;
  onPromoted: (r: Recipe) => void;
}) {
  const t = useT();
  const lang = useLang();
  const pending = useRef<(() => Promise<unknown>) | null>(null);
  const leave = useMutation({
    mutationFn: async () => pending.current?.(),
    onSuccess: () => {
      v.refresh();
      v.close();
    },
  });
  const x = v.opened;
  if (!x) return null;
  return (
    <Dialog
      open
      onClose={v.close}
      title={`${recipe.name}, ${t('versions.number', { n: x.number })}`}
      className="w-[min(820px,calc(100vw-32px))]"
      onOutside={() => !leave.isPending && leave.mutate()}
    >
      <div className="mb-3 flex flex-wrap items-center gap-2 text-sm text-muted">
        {formatDate(x.created_at, lang)}
        <Summary version={x} />
      </div>
      {leave.error && <p className="mb-2 text-sm text-danger">{errorText(lang, leave.error)}</p>}
      <VersionEditor
        key={x.id}
        recipe={recipe}
        version={x}
        pending={pending}
        onSaved={v.refresh}
        onGone={(r) => {
          v.close();
          v.refresh();
          if (r) onPromoted(r);
        }}
      />
    </Dialog>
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
    <div className="flex flex-col gap-3">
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
