import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate, useSearch } from '@tanstack/react-router';
import {
  BookOpen,
  CalendarPlus,
  CookingPot,
  Globe,
  Loader2,
  Plus,
  Search,
  Sparkles,
  Sprout,
  Trash2,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { EquipmentPicker } from '@/components/Equipment';
import { countryOptions, Flag } from '@/components/Flag';
import { fromRows, IngredientRows, toRows } from '@/components/IngredientRows';
import { PageHeader } from '@/components/PageHeader';
import { type PhotoChange, PhotoPicker, savePhoto, Thumb } from '@/components/RecipePhoto';
import { RecipeVersions } from '@/components/RecipeVersions';
import { Button } from '@/components/ui/button';
import { Badge, EmptyState } from '@/components/ui/card';
import { deleteAsk, useConfirm } from '@/components/ui/confirm';
import { Dialog } from '@/components/ui/dialog';
import { Checkbox, Field, GroupField, Input, Select, Textarea } from '@/components/ui/input';
import { SortableTable } from '@/components/ui/sortable-table';
import { useToast } from '@/components/ui/toast';
import { Tip } from '@/components/ui/tooltip';
import { errorText, useLang, useT } from '@/i18n';
import { api, type Component, EFFORTS, type Idea, PROTEINS, type Recipe, STARCHES } from '@/lib/api';
import { useChanged, useConfig } from '@/lib/hooks';
import { fetchPicture, shrink } from '@/lib/image';
import { useRowKeys } from '@/lib/rowKeys';
import { formatDate, formatQty } from '@/lib/utils';
import { DiscoveryList } from './Discoveries';

type Tab = 'recipes' | 'discoveries' | 'ideas' | 'components';

const splitList = (s: string) =>
  s
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean);

export function RecipesPage() {
  const t = useT();
  const search = useSearch({ strict: false }) as { tab?: Tab; open?: number };
  const [tab, setTab] = useState<Tab>(search.tab ?? 'recipes');
  useEffect(() => {
    // R-SEARCH-03: a search result chooses the tab.
    if (search.tab || search.open) setTab(search.tab ?? 'recipes');
  }, [search.tab, search.open]);
  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title={t('nav.recipes')}
        tabs={(['recipes', 'discoveries', 'ideas', 'components'] as const).map((key) => ({
          key,
          label: t(`recipes.tab.${key}`),
        }))}
        value={tab}
        onChange={setTab}
      />
      {tab === 'recipes' && <RecipeList openId={search.open} />}
      {tab === 'discoveries' && <DiscoveryList />}
      {tab === 'ideas' && <IdeaList />}
      {tab === 'components' && <ComponentList openId={search.open} />}
    </div>
  );
}

/** R-TIME-01: preparation + cooking, counting only what is known; null when both are unknown. */
/** A dated note starts with the day in Paris (JJ-MM-AAAA), like every date of the app. */
const todayParis = () =>
  new Intl.DateTimeFormat('fr-FR', {
    timeZone: 'Europe/Paris',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  })
    .format(new Date())
    .replaceAll('/', '-');

const totalMinutes = (r: Recipe) =>
  r.prep_minutes === null && r.cook_minutes === null ? null : (r.prep_minutes ?? 0) + (r.cook_minutes ?? 0);
const minutesText = (n: number | null | undefined) => (n === null || n === undefined ? '' : String(n));
const minutesValue = (s: string) => (s.trim() === '' ? null : Math.round(Number(s)));

const STATUS_TONE = { validated: 'success', to_test: 'primary', failed: 'danger' } as const;

/** R-SEARCH-03: opens the item a search result points to, then forgets it (a reload does not reopen it). */
function useOpenFromSearch<T>(
  openId: number | undefined,
  load: (id: number) => Promise<T>,
  open: (item: T) => void,
) {
  const navigate = useNavigate();
  useEffect(() => {
    if (openId === undefined) return;
    const forget = () =>
      navigate({ to: '/recettes', search: (s) => ({ ...s, open: undefined }), replace: true });
    load(openId)
      .then((item) => {
        open(item);
        forget();
      })
      .catch(forget); // deleted meanwhile: the list stays shown
  }, [openId, load, open, navigate]);
}

const loadRecipe = (id: number) => api.get<Recipe>(`/recipes/${id}`);

function RecipeList({ openId }: { openId?: number }) {
  const t = useT();
  const lang = useLang();
  const [q, setQ] = useState('');
  const [editing, setEditing] = useState<Recipe | 'new' | null>(null);
  const [importing, setImporting] = useState(false);
  const [suggested, setSuggested] = useState('');
  useOpenFromSearch(openId, loadRecipe, setEditing);
  const recipes = useQuery({
    queryKey: ['recipes', q],
    queryFn: () => api.get<Recipe[]>(`/recipes?q=${encodeURIComponent(q)}`),
  });
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative w-full max-w-sm">
          <Search
            aria-hidden="true"
            className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-subtle"
          />
          <Input
            aria-label={t('recipes.search')}
            placeholder={t('recipes.search')}
            className="pl-8"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        </div>
        <Button variant="ghost" className="ml-auto text-primary" onClick={() => setImporting(true)}>
          <Globe />
          {t('recipes.import')}
        </Button>
        <Button variant="primary" onClick={() => setEditing('new')}>
          <Plus />
          {t('recipes.new')}
        </Button>
      </div>
      <SortableTable<Recipe>
        rows={recipes.data ?? []}
        rowKey={(r) => r.id}
        onRowClick={setEditing}
        empty={
          <EmptyState
            icon={<BookOpen />}
            action={
              q.trim() && (
                <Button size="sm" onClick={() => setEditing('new')}>
                  <Plus />
                  {t('recipes.new')}
                </Button>
              )
            }
          >
            {q.trim() ? t('recipes.noResult', { q: q.trim() }) : t('recipes.emptyBase')}
          </EmptyState>
        }
        columns={[
          {
            key: 'name',
            label: t('recipes.name'),
            value: (r) => r.name,
            render: (r) => (
              <span className="flex min-w-0 items-center gap-2">
                <Thumb url={r.photo_url} className="size-8" />
                <Flag code={r.country} />
                <button
                  type="button"
                  className="truncate text-left font-medium group-hover/row:text-primary"
                  onClick={(e) => {
                    e.stopPropagation();
                    setEditing(r);
                  }}
                >
                  {r.name}
                </button>
                {r.original_name && (
                  <span className="hidden truncate text-xs text-muted lg:inline">{r.original_name}</span>
                )}
              </span>
            ),
          },
          {
            key: 'status',
            label: t('recipes.status'),
            value: (r) => r.status,
            className: 'w-32',
            render: (r) => <Badge tone={STATUS_TONE[r.status]}>{t(`status.${r.status}`)}</Badge>,
          },
          {
            key: 'tags',
            label: t('recipes.tags'),
            value: (r) => r.tags.join(', '),
            render: (r) => <span className="block truncate text-muted">{r.tags.join(', ')}</span>,
          },
          {
            key: 'equipment',
            label: t('recipes.equipment'),
            value: (r) => r.equipment.join(', '),
            className: 'w-40',
            render: (r) => <span className="block truncate text-muted">{r.equipment.join(', ')}</span>,
          },
          {
            key: 'time',
            label: t('recipes.time'),
            value: (r) => totalMinutes(r) ?? -1,
            className: 'w-24 text-right tabular',
            render: (r) =>
              totalMinutes(r) === null ? (
                <span className="text-subtle">—</span>
              ) : (
                <Tip
                  title={t('recipes.time')}
                  label={t('recipes.timeDetail', {
                    prep: r.prep_minutes ?? '?',
                    cook: r.cook_minutes ?? '?',
                  })}
                >
                  <span>{t('recipes.minutes', { n: totalMinutes(r) ?? 0 })}</span>
                </Tip>
              ),
          },
          {
            key: 'effort',
            label: t('recipes.effort'),
            value: (r) => (r.effort ? EFFORTS.indexOf(r.effort) : -1),
            className: 'w-24',
            render: (r) => (r.effort ? t(`effort.${r.effort}`) : <span className="text-subtle">—</span>),
          },
          {
            key: 'servings',
            label: t('recipes.servings'),
            value: (r) => r.base_servings,
            className: 'w-28 text-right tabular',
          },
          {
            key: 'updated',
            label: t('recipes.updated'),
            value: (r) => r.updated_at,
            className: 'w-32 tabular text-muted',
            render: (r) => formatDate(r.updated_at, lang),
          },
        ]}
      />
      {editing && (
        <RecipeEditor
          key={editing === 'new' ? 'new' : `${editing.id}-${editing.updated_at}`}
          recipe={editing === 'new' ? null : editing}
          suggestedPhoto={suggested}
          onReplaced={setEditing}
          onClose={() => {
            setEditing(null);
            setSuggested('');
          }}
        />
      )}
      {importing && (
        <ImportDialog
          onClose={() => setImporting(false)}
          onDone={(r) => {
            setImporting(false);
            setSuggested(r.image_url);
            setEditing(r);
          }}
        />
      )}
    </div>
  );
}

/** R-IMPORT-02: a recipe from a web page, rewritten by the AI; it opens for review once saved. */
function ImportDialog({
  onClose,
  onDone,
}: {
  onClose: () => void;
  onDone: (r: Recipe & { image_url: string }) => void;
}) {
  const t = useT();
  const lang = useLang();
  const qc = useQueryClient();
  const [url, setUrl] = useState('');
  const run = useMutation({
    mutationFn: () => api.post<Recipe & { image_url: string }>('/recipes/import', { url: url.trim() }),
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: ['recipes'] });
      onDone(r);
    },
  });
  return (
    <Dialog
      open
      onClose={onClose}
      onOutside={() => !run.isPending && onClose()}
      title={t('recipes.import')}
      className="w-[min(560px,calc(100vw-32px))]"
    >
      <form
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (url.trim()) run.mutate();
        }}
      >
        <Field label={t('recipes.importUrl')} hint={t('recipes.importHint')}>
          <Input
            type="url"
            required
            autoFocus
            placeholder="https://"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
          />
        </Field>
        {run.isPending && (
          <p className="flex items-center gap-2 text-sm text-muted">
            <Loader2 className="size-4 animate-spin" />
            {t('recipes.importing')}
          </p>
        )}
        {run.error && <p className="text-sm text-danger">{errorText(lang, run.error)}</p>}
        <Button type="submit" variant="primary" className="self-end" disabled={run.isPending || !url.trim()}>
          {t('recipes.importGo')}
        </Button>
      </form>
    </Dialog>
  );
}

function RecipeEditor({
  recipe,
  suggestedPhoto = '',
  onClose,
  onReplaced,
}: {
  recipe: Recipe | null;
  suggestedPhoto?: string;
  onClose: () => void;
  /** R-VERSION-01: a promoted version replaces the main recipe: the form opens again on it. */
  onReplaced?: (r: Recipe) => void;
}) {
  const navigate = useNavigate();
  const t = useT();
  const confirm = useConfirm();
  const lang = useLang();
  const qc = useQueryClient();
  const [name, setName] = useState(recipe?.name ?? '');
  const [servings, setServings] = useState(recipe?.base_servings ?? 4);
  const [status, setStatus] = useState<Recipe['status']>(recipe?.status ?? 'to_test');
  const [tags, setTags] = useState(recipe?.tags.join(', ') ?? '');
  const [equipment, setEquipment] = useState(recipe?.equipment ?? []);
  const catalog = useConfig().data?.equipment ?? [];
  const [ingredients, setIngredients] = useState(toRows(recipe?.ingredients ?? []));
  const [steps, setSteps] = useState(recipe?.steps.join('\n') ?? '');
  const [notes, setNotes] = useState(recipe?.notes ?? '');
  const [url, setUrl] = useState(recipe?.source_url ?? '');
  const [photo, setPhoto] = useState<PhotoChange>(null);
  // R-IMPORT-02: the picture of an imported page is offered as the photo, saved with the form.
  useEffect(() => {
    if (!suggestedPhoto) return;
    let gone = false;
    fetchPicture(suggestedPhoto)
      .then(shrink)
      .then((blob) => {
        if (!gone) setPhoto({ blob, preview: URL.createObjectURL(blob) });
      })
      .catch((e) => console.warn('page picture not taken (the photo buttons stay available)', e));
    return () => {
      gone = true;
    };
  }, [suggestedPhoto]);
  const [country, setCountry] = useState(recipe?.country ?? '');
  const [prep, setPrep] = useState(minutesText(recipe?.prep_minutes));
  const [cook, setCook] = useState(minutesText(recipe?.cook_minutes));
  const [effort, setEffort] = useState<Recipe['effort']>(recipe?.effort ?? '');
  const [originalName, setOriginalName] = useState(recipe?.original_name ?? '');
  const [starch, setStarch] = useState(recipe?.main_starch ?? '');
  const [protein, setProtein] = useState(recipe?.main_protein ?? '');
  const [error, setError] = useState('');
  const done = () => {
    qc.invalidateQueries({ queryKey: ['recipes'] });
    qc.invalidateQueries({ queryKey: ['week'] }); // R-RECIPE-01: a deleted recipe leaves the weeks
    onClose();
  };
  const pendingVersion = useRef<(() => Promise<unknown>) | null>(null);
  const persist = async () => {
    await pendingVersion.current?.(); // R-VERSION-02: the open version is saved with its recipe
    const body = {
      name,
      base_servings: servings,
      status,
      tags: splitList(tags),
      equipment,
      ingredients: fromRows(ingredients),
      steps: steps
        .split('\n')
        .map((s) => s.trim())
        .filter(Boolean),
      notes,
      source_url: url,
      country,
      prep_minutes: minutesValue(prep),
      cook_minutes: minutesValue(cook),
      effort,
      original_name: originalName.trim(),
      main_starch: starch,
      main_protein: protein,
    };
    const saved = await (recipe
      ? api.put<Recipe>(`/recipes/${recipe.id}`, body)
      : api.post<Recipe>('/recipes', body));
    // R-PHOTO-01: the photo is saved with the form, once the recipe exists.
    await savePhoto(saved.id, photo);
    return saved;
  };
  const save = useMutation({
    mutationFn: persist,
    onSuccess: done,
    onError: (e: Error) => setError(errorText(lang, e)),
  });
  const remove = useMutation({ mutationFn: () => api.del(`/recipes/${recipe?.id}`), onSuccess: done });
  // R-DIALOG-01: a click outside saves what was changed and closes; an invalid form stays open.
  const changed = useChanged([
    [name, servings, status, tags, equipment, ingredients, steps, notes, url],
    [country, prep, cook, effort, originalName, starch, protein],
  ]);
  const form = useRef<HTMLFormElement>(null);
  return (
    <Dialog
      open
      onClose={onClose}
      title={recipe ? recipe.name : t('recipes.new')}
      className="w-[min(820px,calc(100vw-32px))]"
      onOutside={() => {
        if (save.isPending) return;
        if (changed || photo || pendingVersion.current) form.current?.requestSubmit();
        else onClose();
      }}
    >
      <form
        ref={form}
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
      >
        <PhotoPicker name={name} current={recipe?.photo_url ?? ''} change={photo} onChange={setPhoto} />
        <div className="grid gap-4 sm:grid-cols-[1fr_120px_160px]">
          <Field label={t('recipes.name')}>
            <Input value={name} onChange={(e) => setName(e.target.value)} required />
          </Field>
          <Field label={t('recipes.servings')}>
            <Input
              type="number"
              min={1}
              value={servings}
              onChange={(e) => setServings(Number(e.target.value))}
            />
          </Field>
          <Field label={t('recipes.status')}>
            <Select value={status} onChange={(e) => setStatus(e.target.value as Recipe['status'])}>
              {(['validated', 'to_test', 'failed'] as const).map((s) => (
                <option key={s} value={s}>
                  {t(`status.${s}`)}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label={t('recipes.country')} hint={t('hint.country')}>
            <Select value={country} onChange={(e) => setCountry(e.target.value)}>
              <option value="">—</option>
              {countryOptions(lang).map((c) => (
                <option key={c.code} value={c.code}>
                  {c.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t('recipes.prepMinutes')} hint={t('hint.minutes')}>
            <Input type="number" min={0} max={1440} value={prep} onChange={(e) => setPrep(e.target.value)} />
          </Field>
          <Field label={t('recipes.cookMinutes')} hint={t('hint.minutes')}>
            <Input type="number" min={0} max={1440} value={cook} onChange={(e) => setCook(e.target.value)} />
          </Field>
          <Field label={t('recipes.effort')} hint={t('hint.effort')}>
            <Select value={effort} onChange={(e) => setEffort(e.target.value as Recipe['effort'])}>
              <option value="">—</option>
              {EFFORTS.map((x) => (
                <option key={x} value={x}>
                  {t(`effort.${x}`)}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t('recipes.originalName')} hint={t('hint.originalName')}>
            <Input value={originalName} onChange={(e) => setOriginalName(e.target.value)} />
          </Field>
          <MainFood
            label={t('recipes.mainStarch')}
            options={STARCHES}
            found={recipe && !recipe.main_starch ? recipe.starch : ''}
            value={starch}
            onChange={setStarch}
          />
          <MainFood
            label={t('recipes.mainProtein')}
            options={PROTEINS}
            found={recipe && !recipe.main_protein ? recipe.protein : ''}
            value={protein}
            onChange={setProtein}
          />
          <Field label={t('recipes.tagsHelp')} className="sm:col-span-3">
            <Input value={tags} onChange={(e) => setTags(e.target.value)} />
          </Field>
          <GroupField label={t('recipes.equipment')} className="sm:col-span-3">
            <EquipmentPicker catalog={catalog} value={equipment} onChange={setEquipment} />
          </GroupField>
        </div>
        <IngredientRows legend={t('recipes.ingredients')} value={ingredients} onChange={setIngredients} />
        <Field label={t('recipes.steps')}>
          <Textarea rows={6} value={steps} onChange={(e) => setSteps(e.target.value)} />
        </Field>
        <Field label={t('recipes.notes')}>
          <Textarea rows={4} value={notes} onChange={(e) => setNotes(e.target.value)} />
        </Field>
        <Button
          size="sm"
          variant="ghost"
          className="-mt-2 self-start text-primary"
          onClick={() => setNotes(`${todayParis()} : \n${notes}`)}
        >
          <CalendarPlus />
          {t('recipes.datedNote')}
        </Button>
        {recipe && onReplaced && (
          <RecipeVersions
            recipe={recipe}
            onPromoted={onReplaced}
            pending={pendingVersion}
            saveRecipe={async () => {
              if (!form.current?.reportValidity()) throw new Error('the recipe form is not valid');
              await persist();
              qc.invalidateQueries({ queryKey: ['recipes'] });
            }}
          />
        )}
        <Field label={t('recipes.source')}>
          <Input value={url} onChange={(e) => setUrl(e.target.value)} />
        </Field>
        {error && <p className="text-sm text-danger">{error}</p>}
        <div className="flex gap-2">
          {recipe && (
            <Button
              variant="danger"
              onClick={async () => {
                if (await confirm(deleteAsk(t, t('recipes.confirmDelete', { name: recipe.name }))))
                  remove.mutate();
              }}
            >
              {t('common.delete')}
            </Button>
          )}
          {recipe && (
            <Button onClick={() => navigate({ to: '/cuisine', search: { recipe: recipe.id } })}>
              <CookingPot />
              {t('cook.open')}
            </Button>
          )}
          <Button className="ml-auto" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" variant="primary" disabled={save.isPending}>
            {t('common.save')}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

/** R-FOOD-01: read in the ingredients, or set by hand. */
function MainFood({
  label,
  options,
  found,
  value,
  onChange,
}: {
  label: string;
  options: string[];
  found: string;
  value: string;
  onChange: (v: string) => void;
}) {
  const t = useT();
  return (
    <Field label={label} hint={t('hint.mainFood')}>
      <Select value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">{found ? t('food.autoIs', { food: t(`food.${found}`) }) : t('food.auto')}</option>
        <option value="none">{t('food.none')}</option>
        {options.map((o) => (
          <option key={o} value={o}>
            {t(`food.${o}`)}
          </option>
        ))}
      </Select>
    </Field>
  );
}

function IdeaList() {
  const t = useT();
  const confirm = useConfirm();
  const lang = useLang();
  const qc = useQueryClient();
  const ideas = useQuery({ queryKey: ['ideas'], queryFn: () => api.get<Idea[]>('/ideas') });
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['ideas'] });
    qc.invalidateQueries({ queryKey: ['recipes'] });
  };
  const add = useMutation({
    mutationFn: () => api.post('/ideas', { name }),
    onSuccess: () => {
      setName('');
      refresh();
    },
  });
  const remove = useMutation({ mutationFn: (id: number) => api.del(`/ideas/${id}`), onSuccess: refresh });
  const toRecipe = useMutation({
    mutationFn: (id: number) => api.post(`/ideas/${id}/recipe`),
    onSuccess: refresh,
    onError: (e: Error) => setError(errorText(lang, e)),
  });
  return (
    <div className="flex flex-col gap-3">
      <form
        className="flex max-w-xl items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (name.trim()) add.mutate();
        }}
      >
        <Field label={t('ideas.new')} className="flex-1">
          <Input value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Button type="submit">{t('common.add')}</Button>
      </form>
      <p className="text-xs text-muted">{t('ideas.help')}</p>
      {error && <p className="text-sm text-danger">{error}</p>}
      <SortableTable<Idea>
        rows={ideas.data ?? []}
        rowKey={(r) => r.id}
        columns={[
          { key: 'name', label: t('recipes.name'), value: (r) => r.name },
          {
            key: 'state',
            label: t('recipes.status'),
            value: (r) => (r.recipe_id ? 1 : 0),
            className: 'w-40',
            render: (r) =>
              r.recipe_id ? (
                <Badge tone="success">{t('ideas.done')}</Badge>
              ) : (
                <Badge>{t('ideas.open')}</Badge>
              ),
          },
          {
            key: 'actions',
            label: '',
            value: () => null,
            className: 'w-64',
            render: (r) => (
              <div className="flex justify-end gap-1">
                {!r.recipe_id && (
                  <Button
                    size="sm"
                    variant="primary"
                    disabled={toRecipe.isPending}
                    onClick={() => toRecipe.mutate(r.id)}
                  >
                    <Sparkles />
                    {toRecipe.isPending && toRecipe.variables === r.id
                      ? t('ideas.writing')
                      : t('ideas.toRecipe')}
                  </Button>
                )}
                <Button
                  size="sm"
                  variant="ghost"
                  aria-label={t('common.delete')}
                  onClick={async () => {
                    if (await confirm(deleteAsk(t, t('ideas.confirmDelete', { name: r.name }))))
                      remove.mutate(r.id);
                  }}
                >
                  <Trash2 />
                </Button>
              </div>
            ),
          },
        ]}
      />
    </div>
  );
}

const loadComponent = async (id: number) => {
  const all = await api.get<Component[]>('/components');
  const found = all.find((c) => c.id === id);
  if (!found) throw new Error('component not found');
  return found;
};

function ComponentList({ openId }: { openId?: number }) {
  const t = useT();
  const qc = useQueryClient();
  const comps = useQuery({ queryKey: ['components'], queryFn: () => api.get<Component[]>('/components') });
  const [editing, setEditing] = useState<Component | 'new' | null>(null);
  useOpenFromSearch(openId, loadComponent, setEditing);
  const lang = useLang();
  const toast = useToast();
  const confirm = useConfirm();
  // R-COMP-01: the same change on every ticked component.
  const [ticked, setTicked] = useState<ReadonlySet<string | number>>(new Set());
  const bulk = useMutation({
    mutationFn: (category: Component['category'] | null) =>
      api.post<{ changed: number }>('/components/bulk', {
        ids: [...ticked],
        action: category ? 'category' : 'delete',
        category,
      }),
    onSuccess: ({ changed }, category) => {
      toast(t(category ? 'components.bulkMoved' : 'components.bulkDeleted', { n: changed }));
      setTicked(new Set());
      qc.invalidateQueries({ queryKey: ['components'] });
    },
    onError: (e: Error) => toast(errorText(lang, e), { tone: 'error' }),
  });
  // R-PLATE-02: everyday basics, only the missing ones.
  const starter = useMutation({
    mutationFn: () => api.post<{ added: number }>('/components/starter'),
    onSuccess: ({ added }) => {
      toast(added ? t('components.starterAdded', { n: added }) : t('components.starterNone'));
      qc.invalidateQueries({ queryKey: ['components'] });
    },
    onError: (e: Error) => toast(errorText(lang, e), { tone: 'error' }),
  });
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        {ticked.size === 0 ? (
          <p className="mr-auto text-sm text-muted">{t('components.help')}</p>
        ) : (
          <fieldset className="mr-auto flex flex-wrap items-center gap-2" aria-label={t('components.bulk')}>
            <span className="text-sm font-medium tabular">
              {t('components.selected', { n: ticked.size })}
            </span>
            <Select
              wrapperClassName="w-64"
              aria-label={t('components.bulkCategory')}
              value=""
              disabled={bulk.isPending}
              onChange={(e) => e.target.value && bulk.mutate(e.target.value as Component['category'])}
            >
              <option value="">{t('components.bulkCategory')}</option>
              {(['protein', 'starch', 'vegetable', 'sauce'] as const).map((c) => (
                <option key={c} value={c}>
                  {t(`category.${c}`)}
                </option>
              ))}
            </Select>
            <Button
              variant="danger"
              disabled={bulk.isPending}
              onClick={async () => {
                if (await confirm(deleteAsk(t, t('components.bulkConfirm', { n: ticked.size }))))
                  bulk.mutate(null);
              }}
            >
              <Trash2 />
              {t('common.delete')}
            </Button>
            <Button variant="ghost" onClick={() => setTicked(new Set())}>
              {t('components.unselect')}
            </Button>
          </fieldset>
        )}
        <Button disabled={starter.isPending} onClick={() => starter.mutate()}>
          <Sprout />
          {t('components.starter')}
        </Button>
        <Button variant="primary" onClick={() => setEditing('new')}>
          <Plus />
          {t('components.new')}
        </Button>
      </div>
      <SortableTable<Component>
        rows={comps.data ?? []}
        rowKey={(r) => r.id}
        selection={{ ticked, onChange: setTicked, label: (r) => r.name }}
        initialSort="category"
        columns={[
          {
            key: 'category',
            label: t('components.category'),
            value: (r) => ['protein', 'starch', 'vegetable', 'sauce'].indexOf(r.category),
            className: 'w-36',
            render: (r) => t(`category.${r.category}`),
          },
          {
            key: 'name',
            label: t('recipes.name'),
            value: (r) => r.name,
            render: (r) => (
              <button
                type="button"
                className="text-left font-medium hover:text-primary"
                onClick={() => setEditing(r)}
              >
                {r.name}
              </button>
            ),
          },
          {
            key: 'minutes',
            label: t('components.minutes'),
            value: (r) => r.minutes,
            className: 'w-32',
            render: (r) => r.minutes ?? '',
          },
          { key: 'tags', label: t('recipes.tags'), value: (r) => r.tags.join(', ') },
          { key: 'equipment', label: t('recipes.equipment'), value: (r) => r.equipment.join(', ') },
        ]}
      />
      {editing && (
        <ComponentEditor
          component={editing === 'new' ? null : editing}
          onClose={() => {
            setEditing(null);
            setTicked(new Set()); // the component may have been deleted
            qc.invalidateQueries({ queryKey: ['components'] });
          }}
        />
      )}
    </div>
  );
}

function ComponentEditor({ component, onClose }: { component: Component | null; onClose: () => void }) {
  const t = useT();
  const confirm = useConfirm();
  const [name, setName] = useState(component?.name ?? '');
  const [category, setCategory] = useState<Component['category']>(component?.category ?? 'protein');
  const [preparation, setPreparation] = useState(component?.preparation ?? '');
  const [tags, setTags] = useState(component?.tags.join(', ') ?? '');
  const [equipment, setEquipment] = useState(component?.equipment ?? []);
  const [minutes, setMinutes] = useState(minutesText(component?.minutes));
  const [yearRound, setYearRound] = useState(component?.year_round ?? false);
  const catalog = useConfig().data?.equipment ?? [];
  const [ingredients, setIngredients] = useState(
    (component?.ingredients ?? []).map((i) => ({ ...i, q: formatQty(i.quantity_per_person) })),
  );
  const rows = useRowKeys(ingredients.length);
  const save = useMutation({
    mutationFn: () => {
      const body = {
        name,
        category,
        preparation,
        tags: splitList(tags),
        equipment,
        minutes: minutesValue(minutes),
        year_round: yearRound,
        ingredients: ingredients
          .filter((i) => i.name.trim())
          .map((i) => ({
            name: i.name.trim(),
            quantity_per_person: i.q.trim() === '' ? null : Number(i.q.replace(',', '.')),
            unit: i.unit,
            detail: (i.detail ?? '').trim(),
          })),
      };
      return component ? api.put(`/components/${component.id}`, body) : api.post('/components', body);
    },
    onSuccess: onClose,
  });
  const remove = useMutation({
    mutationFn: () => api.del(`/components/${component?.id}`),
    onSuccess: onClose,
  });
  const form = useRef<HTMLFormElement>(null);
  const changed = useChanged([name, category, preparation, tags, equipment, minutes, yearRound, ingredients]); // R-DIALOG-01
  return (
    <Dialog
      open
      onClose={onClose}
      title={component ? component.name : t('components.new')}
      onOutside={() => {
        if (save.isPending) return;
        if (changed) form.current?.requestSubmit();
        else onClose();
      }}
    >
      <form
        ref={form}
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
      >
        <div className="grid gap-4 sm:grid-cols-[1fr_200px]">
          <Field label={t('recipes.name')}>
            <Input value={name} onChange={(e) => setName(e.target.value)} required />
          </Field>
          <Field label={t('components.category')}>
            <Select value={category} onChange={(e) => setCategory(e.target.value as Component['category'])}>
              {(['protein', 'starch', 'vegetable', 'sauce'] as const).map((c) => (
                <option key={c} value={c}>
                  {t(`category.${c}`)}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t('recipes.tagsHelp')}>
            <Input value={tags} onChange={(e) => setTags(e.target.value)} />
          </Field>
          <Field label={t('components.minutes')} hint={t('hint.minutes')}>
            <Input
              type="number"
              min={0}
              max={1440}
              value={minutes}
              onChange={(e) => setMinutes(e.target.value)}
            />
          </Field>
          <label className="flex items-center gap-2 text-sm sm:col-span-2">
            <Checkbox checked={yearRound} onChange={(e) => setYearRound(e.target.checked)} />
            {t('components.yearRound')}
          </label>
          <GroupField label={t('recipes.equipment')} className="sm:col-span-2">
            <EquipmentPicker catalog={catalog} value={equipment} onChange={setEquipment} />
          </GroupField>
        </div>
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1 text-sm font-medium text-muted">
            {t('components.ingredientsPerPerson')}
          </legend>
          {ingredients.map((ing, n) => (
            <div
              key={rows.keys[n]}
              className="grid grid-cols-[minmax(0,1fr)_minmax(0,0.8fr)_72px_88px_auto] items-center gap-2"
            >
              <Input
                aria-label={t('recipes.ingredient')}
                value={ing.name}
                onChange={(e) =>
                  setIngredients(ingredients.map((x, i) => (i === n ? { ...x, name: e.target.value } : x)))
                }
              />
              <Input
                aria-label={t('recipes.ingredientDetail')}
                value={ing.detail ?? ''}
                onChange={(e) =>
                  setIngredients(ingredients.map((x, i) => (i === n ? { ...x, detail: e.target.value } : x)))
                }
              />
              <Input
                aria-label={t('shopping.quantity')}
                inputMode="decimal"
                value={ing.q}
                onChange={(e) =>
                  setIngredients(ingredients.map((x, i) => (i === n ? { ...x, q: e.target.value } : x)))
                }
              />
              <Input
                aria-label={t('shopping.unit')}
                value={ing.unit}
                onChange={(e) =>
                  setIngredients(ingredients.map((x, i) => (i === n ? { ...x, unit: e.target.value } : x)))
                }
              />
              <Button
                size="icon-sm"
                variant="danger-ghost"
                aria-label={t('common.delete')}
                onClick={() => {
                  rows.remove(n);
                  setIngredients(ingredients.filter((_, i) => i !== n));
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
            onClick={() =>
              setIngredients([
                ...ingredients,
                { name: '', quantity_per_person: null, unit: '', detail: '', q: '' },
              ])
            }
          >
            <Plus />
            {t('recipes.addIngredient')}
          </Button>
        </fieldset>
        <Field label={t('components.preparation')}>
          <Textarea rows={4} value={preparation} onChange={(e) => setPreparation(e.target.value)} />
        </Field>
        <div className="flex gap-2">
          {component && (
            <Button
              variant="danger"
              onClick={async () => {
                if (await confirm(deleteAsk(t, t('recipes.confirmDelete', { name: component.name }))))
                  remove.mutate();
              }}
            >
              {t('common.delete')}
            </Button>
          )}
          <Button className="ml-auto" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" variant="primary">
            {t('common.save')}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
