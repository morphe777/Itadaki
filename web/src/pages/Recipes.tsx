import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate, useSearch } from '@tanstack/react-router';
import {
  BookOpen,
  ChefHat,
  Globe,
  Heart,
  Lightbulb,
  Loader2,
  Plus,
  Puzzle,
  Sparkles,
  Sprout,
  Trash2,
  UtensilsCrossed,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { EquipmentPicker } from '@/components/Equipment';
import type { Guide } from '@/components/HowTo';
import { fromRows, IngredientRows, toRows } from '@/components/IngredientRows';
import { PageHeader } from '@/components/PageHeader';
import { Thumb } from '@/components/RecipePhoto';
import { TagsInput } from '@/components/TagsInput';
import { Button } from '@/components/ui/button';
import { Badge, EmptyState } from '@/components/ui/card';
import { deleteAsk, useConfirm } from '@/components/ui/confirm';
import { Dialog } from '@/components/ui/dialog';
import { Checkbox, Field, GroupField, Input, Select, Textarea } from '@/components/ui/input';
import { SortableTable } from '@/components/ui/sortable-table';
import { useToast } from '@/components/ui/toast';
import { Tip } from '@/components/ui/tooltip';
import { errorText, useLang, useT } from '@/i18n';
import { api, type Component, type Idea, type Recipe } from '@/lib/api';
import { useChanged, useConfig } from '@/lib/hooks';
import { found } from '@/lib/utils';
import { DiscoveryList } from './Discoveries';
import { DishList, recipeDish, useRecipes } from './recipes/DishList';
import { PlateList } from './recipes/PlateList';
import { minutesText, minutesValue, RecipeEditor } from './recipes/RecipeEditor';
import { useDeleteRecipe } from './recipes/useDeleteRecipe';

const TABS = ['recipes', 'discoveries', 'plates', 'components', 'ideas'] as const;
type Tab = (typeof TABS)[number];
const GUIDE: Guide = {
  page: 'recipes',
  steps: [
    ['add', Plus],
    ['cook', ChefHat],
    ['rate', Heart],
  ],
  notions: [
    ['recipes', BookOpen],
    ['discoveries', Globe],
    ['plates', UtensilsCrossed],
    ['components', Puzzle],
    ['ideas', Lightbulb],
  ],
};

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
        help={GUIDE}
        tabs={TABS.map((key) => ({
          key,
          label: t(`recipes.tab.${key}`),
        }))}
        value={tab}
        onChange={setTab}
      />
      {tab === 'recipes' && <RecipeList openId={search.open} onTab={setTab} />}
      {tab === 'discoveries' && <DiscoveryList />}
      {tab === 'plates' && <PlateList />}
      {tab === 'ideas' && <IdeaList />}
      {tab === 'components' && <ComponentList openId={search.open} />}
    </div>
  );
}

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
      navigate({ to: '/recettes', search: ({ tab }) => ({ tab: tab as Tab | undefined }), replace: true });
    load(openId)
      .then((item) => {
        open(item);
        forget();
      })
      .catch(forget); // deleted meanwhile: the list stays shown
  }, [openId, load, open, navigate]);
}

const loadRecipe = (id: number) => api.get<Recipe>(`/recipes/${id}`);

/** R-RATE-01: the recipes already rated; those never cooked are in « Découvertes », the failed ones behind the filter. */
function RecipeList({ openId, onTab }: { openId?: number; onTab: (tab: Tab) => void }) {
  const t = useT();
  const [q, setQ] = useState('');
  const [editing, setEditing] = useState<Recipe | 'new' | null>(null);
  const [importing, setImporting] = useState(false);
  const [suggested, setSuggested] = useState('');
  useOpenFromSearch(openId, loadRecipe, setEditing);
  const askDelete = useDeleteRecipe();
  const recipes = useRecipes(q);
  const rated = recipes.filter((r) => r.status !== 'discovery');
  const unrated = recipes.length - rated.length;
  return (
    <>
      <DishList
        dishes={rated.map(recipeDish)}
        statuses={['again', 'improve']}
        q={q}
        onSearch={setQ}
        onOpen={(d) => setEditing(rated.find((r) => r.id === d.id) ?? null)}
        onDelete={askDelete}
        empty={{
          icon: <BookOpen />,
          text: q.trim() ? t('recipes.noResult', { q: q.trim() }) : t('recipes.emptyBase'),
        }}
        actions={
          <>
            <Tip title={t('recipes.import')}>
              <Button
                variant="ghost"
                className="text-primary"
                aria-label={t('recipes.import')}
                onClick={() => setImporting(true)}
              >
                <Globe />
                {t('recipes.importShort')}
              </Button>
            </Tip>
            <Button variant="primary" onClick={() => setEditing('new')}>
              <Plus />
              {t('recipes.new')}
            </Button>
          </>
        }
        footer={
          q.trim() !== '' &&
          unrated > 0 && (
            <Button size="sm" variant="ghost" className="text-primary" onClick={() => onTab('discoveries')}>
              {t('recipes.alsoDiscoveries', { n: unrated })}
            </Button>
          )
        }
      />
      {editing && (
        <RecipeEditor
          key={editing === 'new' ? 'new' : `${editing.id}-${editing.updated_at}`}
          recipe={editing === 'new' ? null : editing}
          suggestedPhoto={suggested}
          onReplaced={setEditing}
          // Not rated yet: it is in the other tab, shown rather than lost from sight.
          onSaved={(r) => r.status === 'discovery' && onTab('discoveries')}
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
    </>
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
          {
            key: 'name',
            label: t('recipes.name'),
            value: (r) => r.name,
            render: (r) => (
              <span className="flex min-w-0 items-center gap-2.5">
                {r.photo_url && (
                  <a
                    href={r.photo_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label={t('plus.seePhoto')}
                  >
                    <Thumb url={r.photo_url} className="size-10" />
                  </a>
                )}
                <span className="flex min-w-0 flex-col">
                  <span>{r.name}</span>
                  {r.note && <span className="text-xs text-muted">{r.note}</span>}
                </span>
              </span>
            ),
          },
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
  const [q, setQ] = useState('');
  const all = comps.data ?? [];
  const rows = all.filter((c) =>
    found(
      q,
      [
        c.name,
        t(`category.${c.category}`),
        ...c.tags,
        ...c.equipment,
        ...c.ingredients.map((i) => i.name),
      ].join(' '),
    ),
  );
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
      <div className="flex flex-wrap items-center gap-2">
        <Input
          type="search"
          className="min-w-48 flex-1"
          aria-label={t('components.search')}
          placeholder={t('components.search')}
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setTicked(new Set()); // only what is seen is ticked
          }}
        />
        <span className="text-sm text-muted tabular">{t('components.count', { n: rows.length })}</span>
      </div>
      <SortableTable<Component>
        rows={rows}
        empty={all.length > 0 && <EmptyState>{t('components.noMatch')}</EmptyState>}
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
            className: 'w-32 text-center tabular',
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
            qc.invalidateQueries({ queryKey: ['tags'] });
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
  const [tags, setTags] = useState(component?.tags ?? []);
  const [equipment, setEquipment] = useState(component?.equipment ?? []);
  const [minutes, setMinutes] = useState(minutesText(component?.minutes));
  const [yearRound, setYearRound] = useState(component?.year_round ?? false);
  const catalog = useConfig().data?.equipment ?? [];
  const [ingredients, setIngredients] = useState(
    toRows((component?.ingredients ?? []).map((i) => ({ ...i, quantity: i.quantity_per_person }))),
  );
  const save = useMutation({
    mutationFn: () => {
      const body = {
        name,
        category,
        preparation,
        tags,
        equipment,
        minutes: minutesValue(minutes),
        year_round: yearRound,
        ingredients: fromRows(ingredients).map(({ quantity, ...i }) => ({
          ...i,
          quantity_per_person: quantity,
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
          <Field label={t('recipes.name')} hint={t('hint.recipeOrComponent')}>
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
          <Field label={t('recipes.tags')} hint={t('hint.tags')}>
            <TagsInput items={tags} onChange={setTags} />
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
        <IngredientRows
          legend={t('components.ingredientsPerPerson')}
          value={ingredients}
          onChange={setIngredients}
        />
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
