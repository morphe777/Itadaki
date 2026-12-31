import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import {
  CalendarPlus,
  Check,
  ChevronDown,
  CookingPot,
  Loader2,
  Minus,
  Pencil,
  Plus,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { type ReactNode, useEffect, useId, useRef, useState } from 'react';
import { EquipmentMenu } from '@/components/Equipment';
import { countryOptions } from '@/components/Flag';
import { fromRows, IngredientRows, toRows } from '@/components/IngredientRows';
import { type PhotoChange, PhotoTile, savePhoto } from '@/components/RecipePhoto';
import { useVersions, VersionsMenu, VersionWindow } from '@/components/RecipeVersions';
import { durationText, type ReadStep, StepsPreview } from '@/components/Steps';
import { TagsInput } from '@/components/TagsInput';
import { Button } from '@/components/ui/button';
import { deleteAsk, useConfirm } from '@/components/ui/confirm';
import { Dialog } from '@/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { InfoHint, Input, Textarea } from '@/components/ui/input';
import { useToast } from '@/components/ui/toast';
import { Tip } from '@/components/ui/tooltip';
import { errorText, useLang, useT } from '@/i18n';
import { api, EFFORTS, PROTEINS, type Recipe, STARCHES, type Status } from '@/lib/api';
import { useChanged, useConfig, useDebounced } from '@/lib/hooks';
import { fetchPicture, shrink } from '@/lib/image';
import { cn } from '@/lib/utils';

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
  const form = useRef<HTMLFormElement>(null);
  const ids = useId();
  const done = () => {
    qc.invalidateQueries({ queryKey: ['recipes'] });
    qc.invalidateQueries({ queryKey: ['tags'] });
    qc.invalidateQueries({ queryKey: ['discoveries'] });
    qc.invalidateQueries({ queryKey: ['week'] }); // R-RECIPE-01: a deleted recipe leaves the weeks
    onClose();
  };
  const persist = async () => {
    const body = {
      name,
      base_servings: servings,
      status,
      to_change: toChange.trim(), // kept when the status changes, only its field goes away
      tags,
      description: description.trim(),
      equipment,
      ingredients: fromRows(ingredients),
      steps: steps.split('\n'), // R-STEPS-02: the server puts together the lines of a step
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
  const [host, setHost] = useState<HTMLElement | null>(null); // the window, for what opens above it
  const [tab, setTab] = useState<'steps' | 'notes'>('steps');
  const [writing, setWriting] = useState(!steps.trim());
  const stepsField = useRef<HTMLTextAreaElement>(null);
  const nameField = useRef<HTMLInputElement>(null);
  // A new recipe starts with its name.
  useEffect(() => {
    if (!recipe) nameField.current?.focus();
  }, [recipe]);
  // R-STEPS-02: the server reads the steps, the same way as for the kitchen.
  const draft = useDebounced(
    JSON.stringify({ text: steps, ingredients: ingredients.map((i) => i.name.trim()).filter(Boolean) }),
    200,
  );
  const preview = useQuery({
    queryKey: ['steps-read', draft],
    queryFn: () => api.post<ReadStep[]>('/recipes/steps/read', JSON.parse(draft)),
    placeholderData: keepPreviousData,
    enabled: !writing && !!steps.trim(),
  }).data;
  const write = () => {
    setWriting(true);
    requestAnimationFrame(() => stepsField.current?.focus());
  };
  const versions = useVersions(recipe, async () => {
    if (!form.current?.reportValidity()) throw new Error('the recipe form is not valid');
    await persist();
    qc.invalidateQueries({ queryKey: ['recipes'] });
  });
  const total = (minutesValue(prep) ?? 0) + (minutesValue(cook) ?? 0);
  const label = 'flex items-center gap-1 text-xs leading-4 text-muted';
  const cell =
    'group/cell flex h-[58px] min-w-0 flex-col justify-center gap-px px-3.5 pointer-coarse:h-[76px]';
  const hint = (name: string, text: string) => (
    <span className="inline-flex opacity-0 group-hover/cell:opacity-100 has-[:focus-visible]:opacity-100 pointer-coarse:opacity-100">
      <InfoHint id={`${ids}-${name}`} label={name} hint={text} />
    </span>
  );
  const minutes = (
    text: string,
    name: string,
    value: string,
    set: (v: string) => void,
    className: string,
  ) => (
    <div className={cn(cell, className)}>
      <span className={label}>
        {text}
        {hint(name, t('hint.minutes'))}
      </span>
      <label className="flex items-baseline gap-1 font-semibold">
        <input
          type="number"
          inputMode="numeric"
          min={0}
          max={1440}
          aria-label={name}
          placeholder="—"
          className="field-sizing-content min-w-5 rounded-sm bg-transparent font-semibold outline-none tabular placeholder:text-subtle"
          value={value}
          onChange={(e) => set(e.target.value)}
        />
        {t('card.min')}
      </label>
    </div>
  );
  const select = (
    text: string,
    help: string,
    value: string,
    set: (v: string) => void,
    options: ReactNode,
    className: string,
    shown: string,
    auto = false,
  ) => (
    <div className={cn(cell, className)}>
      <span className={label}>
        {text}
        {auto && t('card.auto')}
        {hint(text, help)}
      </span>
      {/* The value alone is shown, the list says the rest: « Automatique : Bœuf, veau » has no room here. */}
      <div className="relative -mx-1.5 flex items-center gap-1 rounded-md px-1.5 has-[:focus-visible]:ring-3 has-[:focus-visible]:ring-ring pointer-coarse:min-h-[36px]">
        <span aria-hidden="true" className="min-w-0 flex-1 truncate font-semibold">
          {shown}
        </span>
        <ChevronDown aria-hidden="true" className="size-4 shrink-0 text-muted" />
        <select
          aria-label={text}
          className="absolute inset-0 size-full cursor-pointer opacity-0"
          value={value}
          onChange={(e) => set(e.target.value)}
        >
          {options}
        </select>
      </div>
    </div>
  );
  const foods = (options: string[], found: string) => (
    <>
      <option value="">{found ? t('food.autoIs', { food: t(`food.${found}`) }) : t('food.auto')}</option>
      <option value="none">{t('food.none')}</option>
      {options.map((o) => (
        <option key={o} value={o}>
          {t(`food.${o}`)}
        </option>
      ))}
    </>
  );
  const foodShown = (value: string, found: string) => {
    const food = value || found;
    return food ? t(`food.${food}`) : '—';
  };
  const round = 'rounded-full bg-surface text-primary';
  return (
    <Dialog
      open
      bare
      onClose={onClose}
      title={recipe ? recipe.name : t('recipes.new')}
      className="w-[min(1160px,calc(100vw-48px))] max-w-none border-0 shadow-lg! outline-none max-sm:w-[calc(100vw-16px)]"
      onOutside={() => {
        if (save.isPending) return;
        if (changed || photo) form.current?.requestSubmit();
        else onClose();
      }}
    >
      <form
        ref={(el) => {
          form.current = el;
          setHost(el?.closest('dialog') ?? null);
        }}
        data-testid="recipe-card"
        className="relative max-h-[calc(100dvh-48px)] overflow-x-hidden overflow-y-auto px-7 pb-6 max-sm:px-4"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
      >
        <PhotoTile name={name} current={recipe?.photo_url ?? ''} change={photo} onChange={setPhoto}>
          {(tile, found) => (
            <>
              {/* Kept at the top while the card scrolls: its name and what can be done with it. */}
              <div className="sticky top-0 z-20 -mx-7 flex min-h-[60px] items-center gap-2 bg-surface-raised pt-6 pr-7 pb-1 pl-[228px] max-[1099px]:flex-wrap max-sm:-mx-4 max-sm:px-4 max-sm:pt-4">
                <div className="flex min-w-0 flex-1 items-center gap-3 max-[1099px]:order-2 max-[1099px]:w-full max-[1099px]:flex-none">
                  <span className="group/cell flex min-w-0 items-center">
                    <input
                      ref={nameField}
                      aria-label={t('recipes.name')}
                      placeholder={t('recipes.name')}
                      className="-ml-2 field-sizing-content max-w-[460px] min-w-24 rounded-lg border border-transparent bg-[linear-gradient(var(--color-highlight),var(--color-highlight))] bg-[length:calc(100%-14px)_9px] bg-[position:7px_78%] bg-no-repeat px-[7px] py-0.5 text-[26px]! leading-[1.2] font-bold placeholder:text-placeholder hover:border-border"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      required
                    />
                    {hint(t('recipes.name'), t('hint.recipeOrComponent'))}
                  </span>
                  <StatusMenu value={status} onChange={setStatus} container={host} />
                </div>
                <div className="ml-auto flex shrink-0 items-center gap-2 max-[1099px]:order-1">
                  {recipe && (
                    <>
                      <Tip title={t('cook.open')}>
                        <Button
                          size="icon"
                          className={round}
                          aria-label={t('cook.open')}
                          onClick={() => navigate({ to: '/cuisine', search: { recipe: recipe.id } })}
                        >
                          <CookingPot />
                        </Button>
                      </Tip>
                      {onReplaced && (
                        <>
                          <Tip title={t('versions.review')} label={t('tip.reviewRecipe')}>
                            <span>
                              <Button
                                size="icon"
                                className={round}
                                aria-label={t(
                                  versions.review.isPending ? 'versions.reviewing' : 'versions.review',
                                )}
                                disabled={versions.review.isPending || versions.create.isPending}
                                onClick={() => versions.review.mutate()}
                              >
                                {versions.review.isPending ? (
                                  <Loader2 className="motion-safe:animate-spin" />
                                ) : (
                                  <Sparkles />
                                )}
                              </Button>
                            </span>
                          </Tip>
                          <VersionsMenu recipe={recipe} versions={versions} container={host} />
                        </>
                      )}
                      <Tip title={t('common.delete')}>
                        <Button
                          size="icon"
                          className={cn(round, 'text-danger hover:border-danger-border hover:bg-danger-soft')}
                          aria-label={t('common.delete')}
                          onClick={async () => {
                            if (
                              await confirm(deleteAsk(t, t('recipes.confirmDelete', { name: recipe.name })))
                            )
                              remove.mutate();
                          }}
                        >
                          <Trash2 />
                        </Button>
                      </Tip>
                    </>
                  )}
                  <Button
                    type="submit"
                    variant="primary"
                    className="ml-1 rounded-full px-5 font-semibold"
                    disabled={save.isPending}
                  >
                    {t('common.save')}
                  </Button>
                  <Tip title={t('card.close')}>
                    <Button
                      size="icon"
                      variant="ghost"
                      className="rounded-full"
                      aria-label={t('common.close')}
                      onClick={onClose}
                    >
                      <X />
                    </Button>
                  </Tip>
                </div>
              </div>
              <div className="absolute top-6 left-7 z-30 max-sm:static max-sm:mt-2 max-sm:mb-3">{tile}</div>
              <div className="pl-[200px] max-sm:pl-0">
                <div className="flex min-h-[140px] flex-col">
                  {(error || versions.failed || versions.said) && (
                    <p
                      role={error || versions.failed ? 'alert' : 'status'}
                      className={cn('text-sm', error || versions.failed ? 'text-danger' : 'text-success')}
                    >
                      {error || versions.failed || versions.said}
                    </p>
                  )}
                  <div className="flex flex-wrap items-center gap-x-[18px] text-sm">
                    <InlineText
                      label={t('recipes.originalName')}
                      hint={t('hint.originalName')}
                      value={originalName}
                      maxLength={200}
                      onChange={setOriginalName}
                    />
                    <InlineText label={t('recipes.source')} value={url} link onChange={setUrl} />
                  </div>
                  <div className="group/cell mt-1 flex items-start">
                    <Textarea
                      aria-label={t('recipes.description')}
                      placeholder={t('recipes.description')}
                      rows={2}
                      maxLength={500}
                      className="-ml-2 field-sizing-content min-h-0 resize-none border-transparent bg-transparent px-[7px] shadow-none hover:border-border focus:bg-surface"
                      value={description}
                      onChange={(e) => setDescription(e.target.value)}
                    />
                    <span className="pt-1.5">{hint(t('recipes.description'), t('hint.description'))}</span>
                  </div>
                  <div className="group/cell mt-auto flex items-center gap-1 pt-1">
                    <div className="min-w-0 flex-1">
                      <TagsInput items={tags} onChange={setTags} plain={t('card.tag')} />
                    </div>
                    {hint(t('recipes.tags'), t('hint.tags'))}
                  </div>
                </div>
              </div>
              <div className="mt-2 flex flex-col gap-2 empty:hidden">{found}</div>
            </>
          )}
        </PhotoTile>

        {status === 'improve' && (
          <label className="mt-4 flex items-start gap-3 rounded-xl border border-primary-border bg-primary-softer py-[5px] pr-2 pl-3.5 max-sm:flex-col max-sm:gap-0">
            <span className="py-1.5 leading-5 font-semibold whitespace-nowrap text-primary">
              {t('card.toChange')}
            </span>
            <Textarea
              rows={1}
              maxLength={2000}
              aria-label={t('card.toChange')}
              className="field-sizing-content min-h-0 resize-none border-transparent bg-transparent px-[7px] shadow-none hover:border-border focus:bg-surface"
              value={toChange}
              onChange={(e) => setToChange(e.target.value)}
            />
          </label>
        )}

        <div className="mt-3.5 rounded-[14px] border border-border bg-surface">
          <div className="grid grid-cols-[repeat(3,180px)_110px_minmax(0,1fr)] max-[1099px]:grid-cols-4 max-sm:grid-cols-2 [&>*]:border-border">
            <div className="flex h-[58px] items-center justify-between border-r border-b px-3 pointer-coarse:h-[76px] pointer-coarse:px-2">
              <Button
                size="icon"
                className={round}
                aria-label={t('card.fewer')}
                disabled={servings <= 1}
                onClick={() => setServings(servings - 1)}
              >
                <Minus />
              </Button>
              <span className="text-center leading-tight">
                <b className="block text-[18px] tabular" data-testid="servings">
                  {servings}
                </b>
                <span className="text-xs text-muted">{t(servings > 1 ? 'card.people' : 'card.person')}</span>
              </span>
              <Button
                size="icon"
                className={round}
                aria-label={t('card.more')}
                disabled={servings >= 20}
                onClick={() => setServings(servings + 1)}
              >
                <Plus />
              </Button>
            </div>
            {minutes(t('card.prep'), t('recipes.prepMinutes'), prep, setPrep, 'border-r border-b')}
            {minutes(t('card.cook'), t('recipes.cookMinutes'), cook, setCook, 'border-r border-b')}
            <div className={cn(cell, 'border-r border-b max-[1099px]:border-r-0')}>
              <span className={label}>{t('card.total')}</span>
              <span className="font-semibold text-muted tabular" data-testid="total-time">
                {total ? durationText(total) : '—'}
              </span>
            </div>
            <div
              className={cn(cell, 'border-b max-[1099px]:order-5 max-[1099px]:col-span-2 max-sm:order-none')}
            >
              <span className={label}>
                {t('recipes.effort')}
                {hint(t('recipes.effort'), t('hint.effort'))}
              </span>
              <fieldset
                aria-label={t('recipes.effort')}
                className="flex rounded-[14px] bg-surface-sunken p-0.5"
              >
                {EFFORTS.map((x) => (
                  <button
                    key={x}
                    type="button"
                    aria-pressed={effort === x}
                    // R-EFFORT-01: a click on the one chosen clears it.
                    onClick={() => setEffort(effort === x ? '' : x)}
                    className={cn(
                      'h-[24px] min-w-0 flex-1 truncate rounded-[12px] px-1 text-sm pointer-coarse:h-[40px]',
                      effort === x
                        ? 'bg-choice font-semibold text-primary shadow-sm'
                        : 'font-medium text-band-foreground',
                    )}
                  >
                    {t(`effort.${x}`)}
                  </button>
                ))}
              </fieldset>
            </div>
            {select(
              t('recipes.country'),
              t('hint.country'),
              country,
              setCountry,
              <>
                <option value="">—</option>
                {countryOptions(lang).map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.name}
                  </option>
                ))}
              </>,
              'border-r max-[1099px]:border-b',
              countryOptions(lang).find((c) => c.code === country)?.name ?? '—',
            )}
            {select(
              t('card.protein'),
              t('hint.mainFood'),
              protein,
              setProtein,
              foods(PROTEINS, recipe && !recipe.main_protein ? recipe.protein : ''),
              'border-r max-[1099px]:border-b',
              foodShown(protein, recipe && !recipe.main_protein ? recipe.protein : ''),
              !protein,
            )}
            {select(
              t('card.starch'),
              t('hint.mainFood'),
              starch,
              setStarch,
              foods(STARCHES, recipe && !recipe.main_starch ? recipe.starch : ''),
              'border-r max-[1099px]:order-4 max-[1099px]:col-span-2 max-[1099px]:border-r-0 max-[1099px]:border-b max-sm:order-none max-sm:col-span-1',
              foodShown(starch, recipe && !recipe.main_starch ? recipe.starch : ''),
              !starch,
            )}
            <div className={cn(cell, 'col-span-2 max-[1099px]:order-6 max-sm:order-none')}>
              <span className={label}>{t('recipes.equipment')}</span>
              <EquipmentMenu catalog={catalog} value={equipment} onChange={setEquipment} container={host} />
            </div>
          </div>
        </div>

        <div className="mt-5 grid grid-cols-[500px_minmax(0,1fr)] gap-8 max-[1099px]:grid-cols-1 max-[1099px]:gap-6">
          <IngredientRows
            plain
            legend={
              <>
                {t('card.ingredients')}
                <span className="text-sm font-normal text-muted">{t('card.for', { n: servings })}</span>
              </>
            }
            value={ingredients}
            onChange={setIngredients}
          />
          <div className="flex min-w-0 flex-col">
            <div className="flex min-h-8 flex-wrap items-center gap-x-3.5 gap-y-1">
              <div role="tablist" aria-label={t('card.stepsOrNotes')} className="flex flex-1 gap-5">
                {(['steps', 'notes'] as const).map((k) => (
                  <button
                    key={k}
                    type="button"
                    role="tab"
                    aria-selected={tab === k}
                    className={cn(
                      'inline-flex h-8 items-center gap-1.5 border-b-[3px] text-lg pointer-coarse:h-[44px]',
                      tab === k
                        ? 'border-highlight font-bold'
                        : 'border-transparent font-medium text-muted hover:text-foreground',
                    )}
                    onClick={() => setTab(k)}
                  >
                    {t(`card.${k}`)}
                    {k === 'notes' && notes.trim() && (
                      <span
                        role="img"
                        aria-label={t('card.hasText')}
                        className="size-[7px] rounded-full bg-primary"
                      />
                    )}
                  </button>
                ))}
              </div>
              {tab === 'notes' ? (
                <Button
                  size="sm"
                  variant="ghost"
                  className="text-primary"
                  onClick={() => setNotes(`${todayParis()} : \n${notes}`)}
                >
                  <CalendarPlus />
                  {t('recipes.datedNote')}
                </Button>
              ) : (
                <>
                  <Tip title={t('recipes.proposeSteps')} label={t('tip.proposeSteps')}>
                    <span>
                      <Button
                        size="sm"
                        variant="ghost"
                        className="text-primary pointer-coarse:h-[44px]"
                        disabled={!name.trim() || propose.isPending}
                        onClick={proposeSteps}
                      >
                        {propose.isPending ? <Loader2 className="motion-safe:animate-spin" /> : <Sparkles />}
                        {propose.isPending ? t('recipes.proposingSteps') : t('recipes.proposeSteps')}
                      </Button>
                    </span>
                  </Tip>
                  <fieldset
                    aria-label={t('card.stepsView')}
                    className="flex rounded-2xl bg-surface-sunken p-[3px]"
                  >
                    {[false, true].map((w) => (
                      <button
                        key={String(w)}
                        type="button"
                        aria-pressed={writing === w}
                        className={cn(
                          'h-[26px] rounded-[13px] px-3.5 text-sm pointer-coarse:h-[40px]',
                          writing === w
                            ? 'bg-choice font-semibold text-primary shadow-sm'
                            : 'font-medium text-band-foreground',
                        )}
                        onClick={() => (w ? write() : setWriting(false))}
                      >
                        {t(w ? 'card.write' : 'card.preview')}
                      </button>
                    ))}
                  </fieldset>
                </>
              )}
            </div>
            {tab === 'notes' && (
              <Textarea
                aria-label={t('recipes.notes')}
                className="mt-1.5 min-h-[320px] flex-1 rounded-xl border-border px-3.5 py-3 leading-[1.6]"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
              />
            )}
            {tab === 'steps' && writing && (
              <>
                <Textarea
                  ref={stepsField}
                  aria-label={t('recipes.steps')}
                  className="mt-1.5 min-h-[320px] flex-1 rounded-xl border-border px-3.5 py-3 font-mono text-sm leading-[1.6] pointer-coarse:text-[16px]"
                  value={steps}
                  readOnly={propose.isPending}
                  aria-busy={propose.isPending}
                  onChange={(e) => setSteps(e.target.value)}
                />
                <p className="mt-1.5 text-xs text-muted">{t('card.markdown')}</p>
              </>
            )}
            {tab === 'steps' && !writing && (
              // biome-ignore lint/a11y/useKeyWithClickEvents: « Écrire », just above, does the same from the keyboard
              // biome-ignore lint/a11y/noStaticElementInteractions: same
              <div
                data-testid="steps-preview"
                className="mt-1.5 min-h-24 flex-1 cursor-text"
                onClick={() => !window.getSelection()?.toString() && write()}
              >
                {steps.trim() ? (
                  <StepsPreview steps={preview ?? []} />
                ) : (
                  <p className="border-t border-border pt-3 text-muted">{t('card.noSteps')}</p>
                )}
              </div>
            )}
          </div>
        </div>
        {recipe && onReplaced && (
          <VersionWindow recipe={recipe} versions={versions} onPromoted={onReplaced} />
        )}
      </form>
    </Dialog>
  );
}

/** The status next to the name, and what each one does to the proposals (R-RATE-01). */
function StatusMenu({
  value,
  onChange,
  container,
}: {
  value: Status;
  onChange: (s: Status) => void;
  container: HTMLElement | null;
}) {
  const t = useT();
  return (
    <DropdownMenu>
      <Tip title={t('recipes.status')} label={t('hint.status')}>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            aria-label={`${t('recipes.status')} : ${t(`status.${value}`)}`}
            className={cn(
              'inline-flex h-[30px] shrink-0 items-center gap-1.5 rounded-full border px-3 text-sm font-semibold whitespace-nowrap pointer-coarse:h-[44px]',
              STATUS_PILL[value],
            )}
          >
            {t(`status.${value}`)}
            <ChevronDown className="size-3.5" aria-hidden="true" />
          </button>
        </DropdownMenuTrigger>
      </Tip>
      <DropdownMenuContent align="start" container={container} className="w-[270px] rounded-[14px] p-2">
        {(['again', 'improve', 'failed', 'discovery'] as const).map((s) => (
          <DropdownMenuItem key={s} className="gap-2.5 py-2" onSelect={() => onChange(s)}>
            <span className={cn('size-3 shrink-0 rounded-full', STATUS_DOT[s])} aria-hidden="true" />
            <span className="flex-1">
              <b className="block font-semibold">{t(`status.${s}`)}</b>
              <span className="text-xs text-muted">{t(`card.effect.${s}`)}</span>
            </span>
            {s === value && <Check className="text-success!" aria-hidden="true" />}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
const STATUS_PILL: Record<Status, string> = {
  again: 'border-transparent bg-success-soft text-success',
  improve: 'border-transparent bg-primary-soft text-primary',
  discovery: 'border-transparent bg-surface-sunken text-band-foreground',
  failed: 'border-danger bg-surface-raised text-danger',
};
const STATUS_DOT: Record<Status, string> = {
  again: 'bg-success',
  improve: 'bg-primary',
  discovery: 'bg-band-foreground',
  failed: 'bg-danger',
};

/** Rarely filled in: « + Titre original » while empty, then its text (a link: the name of the site) and a pencil. */
function InlineText({
  label,
  hint,
  value,
  onChange,
  link = false,
  maxLength = 500,
}: {
  label: string;
  hint?: string;
  value: string;
  onChange: (v: string) => void;
  link?: boolean;
  maxLength?: number;
}) {
  const t = useT();
  const [editing, setEditing] = useState(false);
  const site = link && /^https?:\/\//.test(value) ? hostOf(value) : '';
  if (editing)
    return (
      <Input
        autoFocus
        aria-label={label}
        placeholder={label}
        maxLength={maxLength}
        className="my-0.5 w-[min(360px,100%)]"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onBlur={() => setEditing(false)}
        onKeyDown={(e) => {
          if (e.key !== 'Enter' && e.key !== 'Escape') return;
          e.preventDefault(); // neither sends nor closes the form
          e.stopPropagation();
          setEditing(false);
        }}
      />
    );
  const add = (
    <button
      type="button"
      className="inline-flex items-center gap-1.5 py-1 font-medium text-primary hover:underline pointer-coarse:min-h-[44px]"
      onClick={() => setEditing(true)}
    >
      <Plus className="size-3.5" aria-hidden="true" />
      {label}
    </button>
  );
  if (!value.trim())
    return hint ? (
      <Tip title={label} label={hint}>
        {add}
      </Tip>
    ) : (
      add
    );
  return (
    <span className="inline-flex max-w-full min-w-0 items-center gap-1 py-1">
      {site ? (
        <a
          href={value}
          target="_blank"
          rel="noreferrer"
          className="truncate font-medium text-primary hover:underline"
        >
          {site}
        </a>
      ) : (
        <span className="truncate text-muted">{value}</span>
      )}
      <Button
        size="icon-sm"
        variant="ghost"
        className="size-6 pointer-coarse:size-[44px]"
        aria-label={t('card.edit', { label })}
        onClick={() => setEditing(true)}
      >
        <Pencil />
      </Button>
    </span>
  );
}

const hostOf = (url: string) => {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return ''; // still being typed
  }
};
