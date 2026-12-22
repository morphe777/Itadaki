import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { CalendarPlus, CookingPot, Loader2, Sparkles } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { EquipmentPicker } from '@/components/Equipment';
import { countryOptions } from '@/components/Flag';
import { fromRows, IngredientRows, toRows } from '@/components/IngredientRows';
import { type PhotoChange, PhotoPicker, savePhoto } from '@/components/RecipePhoto';
import { RecipeVersions } from '@/components/RecipeVersions';
import { TagsInput } from '@/components/TagsInput';
import { Button } from '@/components/ui/button';
import { deleteAsk, useConfirm } from '@/components/ui/confirm';
import { Dialog } from '@/components/ui/dialog';
import { Field, GroupField, Input, Select, Textarea } from '@/components/ui/input';
import { useToast } from '@/components/ui/toast';
import { Tip } from '@/components/ui/tooltip';
import { errorText, useLang, useT } from '@/i18n';
import { api, EFFORTS, PROTEINS, type Recipe, STARCHES, STATUSES, type Status } from '@/lib/api';
import { useChanged, useConfig } from '@/lib/hooks';
import { fetchPicture, shrink } from '@/lib/image';

export const minutesText = (n: number | null | undefined) => (n === null || n === undefined ? '' : String(n));
export const minutesValue = (s: string) => (s.trim() === '' ? null : Math.round(Number(s)));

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

export function RecipeEditor({
  recipe,
  suggestedPhoto = '',
  onClose,
  onReplaced,
  onSaved,
}: {
  recipe: Recipe | null;
  suggestedPhoto?: string;
  onClose: () => void;
  /** R-VERSION-01: a promoted version replaces the main recipe: the form opens again on it. */
  onReplaced?: (r: Recipe) => void;
  onSaved?: (r: Recipe) => void;
}) {
  const navigate = useNavigate();
  const t = useT();
  const confirm = useConfirm();
  const toast = useToast();
  const lang = useLang();
  const qc = useQueryClient();
  const [name, setName] = useState(recipe?.name ?? '');
  const [servings, setServings] = useState(recipe?.base_servings ?? 4);
  const [status, setStatus] = useState<Status>(recipe?.status ?? 'discovery');
  const [toChange, setToChange] = useState(recipe?.to_change ?? '');
  const [description, setDescription] = useState(recipe?.description ?? '');
  const [tags, setTags] = useState(recipe?.tags ?? []);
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
    qc.invalidateQueries({ queryKey: ['tags'] });
    qc.invalidateQueries({ queryKey: ['discoveries'] });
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
      to_change: status === 'improve' ? toChange.trim() : '',
      tags,
      description: description.trim(),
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
    await savePhoto(`/recipes/${saved.id}`, photo);
    return saved;
  };
  const save = useMutation({
    mutationFn: persist,
    onSuccess: (saved) => {
      // R-DISH-01: said, never blocking.
      if (saved.side_missing) toast(t('recipes.sideMissing', { dish: saved.name }), { tone: 'info' });
      onSaved?.(saved);
      done();
    },
    onError: (e: Error) => setError(errorText(lang, e)),
  });
  // R-STEPS-01: fills the field in; nothing is saved before the form is.
  const propose = useMutation({
    mutationFn: () =>
      api.post<{ steps: string[] }>('/recipes/steps', {
        name: name.trim(),
        original_name: originalName.trim(),
        description: description.trim(),
        base_servings: servings || 4,
        ingredients: fromRows(ingredients),
        equipment,
      }),
    onSuccess: (r) => setSteps(r.steps.join('\n')),
    onError: (e: Error) => toast(errorText(lang, e), { tone: 'error' }),
  });
  const proposeSteps = async () => {
    const replace = {
      title: t('recipes.proposeSteps'),
      text: t('recipes.replaceSteps'),
      confirm: t('recipes.replace'),
    };
    if (!steps.trim() || (await confirm(replace))) propose.mutate();
  };
  const remove = useMutation({ mutationFn: () => api.del(`/recipes/${recipe?.id}`), onSuccess: done });
  // R-DIALOG-01: a click outside saves what was changed and closes; an invalid form stays open.
  const changed = useChanged([
    [name, servings, status, toChange, tags, equipment, ingredients, steps, notes, url],
    [country, prep, cook, effort, originalName, starch, protein, description],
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
          <Field label={t('recipes.name')} hint={t('hint.recipeOrComponent')}>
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
          <Field label={t('recipes.status')} hint={t('hint.status')}>
            <Select value={status} onChange={(e) => setStatus(e.target.value as Status)}>
              {STATUSES.map((s) => (
                <option key={s} value={s}>
                  {t(`status.${s}`)}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        {status === 'improve' && (
          <Field label={t('recipes.toChange')}>
            <Textarea
              rows={2}
              maxLength={2000}
              value={toChange}
              onChange={(e) => setToChange(e.target.value)}
            />
          </Field>
        )}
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
          <Field label={t('recipes.description')} hint={t('hint.description')} className="sm:col-span-3">
            <Textarea
              rows={2}
              maxLength={500}
              className="min-h-0"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
          </Field>
          <Field label={t('recipes.tags')} hint={t('hint.tags')} className="sm:col-span-3">
            <TagsInput items={tags} onChange={setTags} />
          </Field>
          <GroupField label={t('recipes.equipment')} className="sm:col-span-3">
            <EquipmentPicker catalog={catalog} value={equipment} onChange={setEquipment} />
          </GroupField>
        </div>
        <IngredientRows legend={t('recipes.ingredients')} value={ingredients} onChange={setIngredients} />
        <Field label={t('recipes.steps')}>
          <Textarea
            rows={6}
            value={steps}
            readOnly={propose.isPending}
            aria-busy={propose.isPending}
            onChange={(e) => setSteps(e.target.value)}
          />
        </Field>
        <Tip label={t('tip.proposeSteps')}>
          <span className="-mt-2 self-start">
            <Button
              size="sm"
              variant="ghost"
              className="text-primary"
              disabled={!name.trim() || propose.isPending}
              onClick={proposeSteps}
            >
              {propose.isPending ? <Loader2 className="motion-safe:animate-spin" /> : <Sparkles />}
              {propose.isPending ? t('recipes.proposingSteps') : t('recipes.proposeSteps')}
            </Button>
          </span>
        </Tip>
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
