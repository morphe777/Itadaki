import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { AlertTriangle, CalendarPlus, ChevronDown, Compass, ExternalLink, Pencil, Star } from 'lucide-react';
import { useEffect, useState } from 'react';
import { AddToWeekItems } from '@/components/AddToWeek';
import { DiscoveryProgress } from '@/components/DiscoveryProgress';
import { Flag } from '@/components/Flag';
import { Button } from '@/components/ui/button';
import { Badge, Card } from '@/components/ui/card';
import { useConfirm } from '@/components/ui/confirm';
import { Dialog } from '@/components/ui/dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Field, GroupField, Input } from '@/components/ui/input';
import { useToast } from '@/components/ui/toast';
import { equipmentKey, WordListEditor } from '@/components/WordListEditor';
import { errorText, useLang, useT } from '@/i18n';
import { api, type DiscoveryState, type Recipe } from '@/lib/api';
import { correctSpelling } from '@/lib/spelling';
import { cn, formatQty } from '@/lib/utils';
import { DishList, recipeDish, useRecipes } from './recipes/DishList';
import { RecipeEditor } from './recipes/RecipeEditor';
import { useDeleteRecipe } from './recipes/useDeleteRecipe';

const KEY = ['discoveries'];

/** « 4,6 · 120 avis », the rating of the source page. */
function Rating({ d }: { d: Recipe }) {
  const t = useT();
  const lang = useLang();
  if (d.source_rating === null) return null;
  return (
    <span className="inline-flex items-center gap-1 tabular">
      <Star className="size-3.5 fill-current text-primary" aria-hidden="true" />
      {t('disc.rating', { rating: d.source_rating.toLocaleString(lang), n: d.source_reviews })}
    </span>
  );
}

/** R-DISC-01..05: the recipes nobody rated yet: browse, add to a week, reject, look for more now. */
export function DiscoveryList() {
  const t = useT();
  const lang = useLang();
  const qc = useQueryClient();
  const toast = useToast();
  const confirm = useConfirm();
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<{ recipe: Recipe; edit: boolean } | null>(null);
  const state = useQuery({
    queryKey: KEY,
    queryFn: () => api.get<DiscoveryState>('/discoveries'),
    refetchInterval: (query) => (query.state.data?.run?.status === 'running' ? 2000 : false),
  });
  const items = useRecipes(q)
    .filter((r) => r.status === 'discovery')
    .sort((a, b) => b.id - a.id); // the last ones found first
  const byId = new Map(items.map((r) => [r.id, r]));
  // What a search has just found shows at once.
  const stock = state.data?.items.length;
  useEffect(() => {
    if (stock !== undefined) qc.invalidateQueries({ queryKey: ['recipes'] });
  }, [stock, qc]);
  const onError = (e: Error) => toast(errorText(lang, e), { tone: 'error' });
  const reject = useMutation({
    mutationFn: (id: number) => api.post(`/discoveries/${id}/reject`),
    onSuccess: () => {
      setOpen(null);
      qc.invalidateQueries({ queryKey: KEY });
      qc.invalidateQueries({ queryKey: ['recipes'] });
    },
    onError,
  });
  const askDelete = useDeleteRecipe();
  const askReject = async (d: { id: number; name: string }) => {
    const yes = await confirm({
      title: t('disc.rejectTitle'),
      text: t('disc.rejectText', { name: d.name }),
      confirm: t('wk.reject'),
      danger: true,
    });
    if (yes) reject.mutate(d.id);
  };
  if (!state.data) return <p className="text-muted">{t('common.loading')}</p>;
  return (
    <div className="flex flex-col gap-4">
      <RunCard state={state.data} onError={onError} />
      <DishList
        dishes={items.map(recipeDish)}
        statuses={['discovery']}
        q={q}
        onSearch={setQ}
        onOpen={(d) => {
          const recipe = byId.get(d.id);
          if (recipe) setOpen({ recipe, edit: false });
        }}
        onReject={askReject}
        onDelete={askDelete}
        foundOn
        details={(d) => {
          const recipe = byId.get(d.id);
          return recipe && <Rating d={recipe} />;
        }}
        empty={{
          icon: <Compass />,
          text: q.trim() ? t('recipes.noResult', { q: q.trim() }) : t('disc.empty'),
        }}
      />
      {open && !open.edit && (
        <Details
          d={open.recipe}
          onEdit={() => setOpen({ ...open, edit: true })}
          onReject={() => askReject(open.recipe)}
          onClose={() => setOpen(null)}
        />
      )}
      {open?.edit && (
        <RecipeEditor
          key={`${open.recipe.id}-${open.recipe.updated_at}`}
          recipe={open.recipe}
          onReplaced={(recipe) => setOpen({ recipe, edit: true })}
          onClose={() => setOpen(null)}
        />
      )}
    </div>
  );
}

/** Stock, next automatic run, « find N recipes now », progress of the run that goes on, result of the last one. */
function RunCard({ state: s, onError }: { state: DiscoveryState; onError: (e: Error) => void }) {
  const t = useT();
  const qc = useQueryClient();
  const [count, setCount] = useState(5);
  const [log, setLog] = useState(false);
  // R-DISC-08/09: words of this search only; a word typed but not added yet counts too.
  const [words, setWords] = useState({ keywords: [] as string[], excluded: [] as string[] });
  const [typed, setTyped] = useState({ keywords: '', excluded: '' });
  const [cleared, setCleared] = useState(0);
  // The words are for an advanced search: hidden until asked for. Those in use are counted on the button.
  const [advanced, setAdvanced] = useState(false);
  const used = (['keywords', 'excluded'] as const).reduce(
    (n, k) => n + words[k].length + (typed[k].trim() ? 1 : 0),
    0,
  );
  const [preparing, setPreparing] = useState(false);
  const launch = async () => {
    stop.reset();
    setPreparing(true);
    const full = (k: 'keywords' | 'excluded') => [...new Set([...words[k], typed[k].trim()].filter(Boolean))];
    // R-DISC-11: words still being checked, or never added, are corrected before the search.
    const right = async (list: string[]) => {
      const done = await Promise.all(list.map(correctSpelling));
      return done.filter((w, i) => done.findIndex((x) => equipmentKey(x) === equipmentKey(w)) === i);
    };
    const all = { keywords: await right(full('keywords')), excluded: await right(full('excluded')) };
    setPreparing(false);
    setWords(all);
    setTyped({ keywords: '', excluded: '' });
    setCleared((n) => n + 1);
    start.mutate(all);
  };
  const refresh = () => qc.invalidateQueries({ queryKey: KEY });
  const start = useMutation({
    mutationFn: (w: { keywords: string[]; excluded: string[] }) =>
      api.post('/discoveries/run', { count, ...w }),
    onSuccess: refresh,
    onError,
  });
  const stop = useMutation({
    mutationFn: () => api.post('/discoveries/run/cancel'),
    onSuccess: refresh,
    onError,
  });
  const run = s.run;
  const running = run?.status === 'running';
  return (
    <Card className="flex flex-col gap-3" data-testid="discovery-card">
      <div className="flex flex-wrap items-end gap-x-6 gap-y-3">
        <div className="mr-auto flex min-w-0 flex-col gap-1">
          <span className="text-lg font-semibold tabular" data-testid="discovery-stock">
            {t('disc.stock', { n: s.items.length, target: s.target })}
          </span>
          <span className="text-sm text-muted">
            {s.enabled ? t('disc.auto', { hour: s.hour, n: s.per_day }) : t('disc.autoOff')}{' '}
            <Link to="/administration" hash="discovery" className="text-primary underline">
              {t('disc.settings')}
            </Link>
          </span>
        </div>
        {!running && (
          <form
            className="flex flex-wrap items-end gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              launch();
            }}
          >
            <Field label={t('disc.count')} className="w-44">
              <Input
                type="number"
                min={1}
                max={50}
                required
                value={count}
                onChange={(e) => setCount(Number(e.target.value))}
              />
            </Field>
            <Button
              type="submit"
              variant="primary"
              disabled={preparing || start.isPending || s.missing !== ''}
            >
              <Compass />
              {t('disc.run')}
            </Button>
            <Button
              variant="ghost"
              className="text-primary"
              aria-expanded={advanced}
              aria-controls="disc-advanced"
              onClick={() => setAdvanced(!advanced)}
            >
              {used ? t('disc.advancedN', { n: used }) : t('disc.advanced')}
              <ChevronDown className={cn('transition-transform', advanced && 'rotate-180')} />
            </Button>
          </form>
        )}
      </div>
      {!running && (
        // Hidden, not removed: a word being typed is not lost.
        <div
          id="disc-advanced"
          className={cn('gap-x-6 gap-y-3 sm:grid-cols-2', advanced ? 'grid' : 'hidden')}
        >
          {(['keywords', 'excluded'] as const).map((k) => (
            <GroupField key={k} label={t(`disc.${k}`)} hint={t(`disc.${k}Hint`)}>
              <WordListEditor
                key={cleared}
                spelling
                label={t(k === 'keywords' ? 'disc.keywordNew' : 'disc.excludedNew')}
                items={words[k]}
                onChange={(items) => setWords((w) => ({ ...w, [k]: items }))}
                onPending={(text) => setTyped((x) => ({ ...x, [k]: text }))}
              />
            </GroupField>
          ))}
        </div>
      )}
      {s.missing && (
        <p className="flex items-center gap-2 text-sm text-danger">
          <AlertTriangle className="size-4 shrink-0" aria-hidden="true" />
          {t(`disc.missing.${s.missing}`)}
        </p>
      )}
      {running && run && (
        <DiscoveryProgress
          run={run}
          cancelling={stop.isPending || stop.isSuccess}
          onCancel={() => stop.mutate()}
        />
      )}
      {run && !running && (
        <div className="flex flex-wrap items-center gap-2 text-sm text-muted">
          {run.status === 'failed' ? (
            <span className="text-danger">{t('disc.failed', { error: run.error })}</span>
          ) : (
            <span>{t('disc.last', { n: run.added, total: run.requested })}</span>
          )}
          {run.log.length + run.combos.length > 0 && (
            <button type="button" className="text-primary underline" onClick={() => setLog(true)}>
              {t('disc.log')}
            </button>
          )}
        </div>
      )}
      {log && run && (
        <Dialog open onClose={() => setLog(false)} title={t('disc.log')}>
          {run.combos.length > 0 && (
            <section className="mb-4 flex flex-col gap-2 text-sm">
              <h3 className="font-semibold">{t('disc.combos')}</h3>
              <ul className="flex flex-col gap-1.5" aria-label={t('disc.combos')}>
                {run.combos.map((c) => (
                  <li key={c.words.join(' ')} className="flex flex-wrap items-center gap-1.5">
                    {c.words.map((w) => (
                      <Badge key={w}>{w}</Badge>
                    ))}
                    {c.tried > 0 && (
                      <span className="ml-auto text-xs text-muted tabular">
                        {t('disc.comboResult', { found: c.found, tried: c.tried })}
                      </span>
                    )}
                  </li>
                ))}
              </ul>
              <h3 className="mt-2 font-semibold">{t('disc.dishes')}</h3>
            </section>
          )}
          <ul className="flex flex-col divide-y divide-border text-sm">
            {run.log.map((l) => (
              <li key={l.title} className="flex flex-col gap-1 py-2">
                <span className="flex items-center gap-2">
                  <span className="font-medium">{l.name ?? l.title}</span>
                  <Badge
                    tone={l.result === 'ready' || l.result === 'used' ? 'success' : 'neutral'}
                    className="ml-auto"
                  >
                    {t(`disc.result.${l.result}`)}
                  </Badge>
                </span>
                {l.reason && <span className="text-xs text-muted">{l.reason}</span>}
              </li>
            ))}
          </ul>
        </Dialog>
      )}
    </Card>
  );
}

function Details({
  d,
  onEdit,
  onReject,
  onClose,
}: {
  d: Recipe;
  onEdit: () => void;
  onReject: () => void;
  onClose: () => void;
}) {
  const t = useT();
  const [host, setHost] = useState<HTMLElement | null>(null);
  return (
    <Dialog open onClose={onClose} title={d.name} className="w-[min(720px,calc(100vw-32px))]">
      <div className="flex flex-col gap-4 text-sm">
        {d.photo_url && <img src={d.photo_url} alt="" className="max-h-64 w-full rounded-xl object-cover" />}
        <div className="flex flex-wrap items-center gap-3 text-muted">
          <Flag code={d.country} />
          {d.original_name && <span>{d.original_name}</span>}
          {d.minutes !== null && <span>{t('recipes.minutes', { n: d.minutes })}</span>}
          {d.effort && <span>{t(`effort.${d.effort}`)}</span>}
          <Rating d={d} />
          {/^https?:/.test(d.source_url) && (
            <a
              href={d.source_url}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-primary underline"
            >
              <ExternalLink className="size-3.5" aria-hidden="true" />
              {t('recipes.source')}
            </a>
          )}
        </div>
        {d.description && <p>{d.description}</p>}
        <section className="flex flex-col gap-1">
          <h3 className="font-semibold">{t('disc.ingredients', { n: d.base_servings })}</h3>
          <ul className="ml-5 list-disc">
            {d.ingredients.map((i) => (
              <li key={`${i.name}-${i.detail}`}>
                {[formatQty(i.quantity), i.unit, i.name].filter(Boolean).join(' ')}
                {i.detail && <span className="text-muted">, {i.detail}</span>}
              </li>
            ))}
          </ul>
        </section>
        <section className="flex flex-col gap-1">
          <h3 className="font-semibold">{t('recipes.steps')}</h3>
          <ol className="ml-5 list-decimal">
            {d.steps.map((s) => (
              <li key={s}>{s}</li>
            ))}
          </ol>
        </section>
        {d.notes && <p className="rounded-lg bg-primary-softer p-3 whitespace-pre-line">{d.notes}</p>}
        <div ref={(el) => setHost(el?.closest('dialog') ?? null)} className="flex flex-wrap gap-2">
          <Button variant="danger" onClick={onReject}>
            {t('wk.reject')}
          </Button>
          <Button className="ml-auto" onClick={onEdit}>
            <Pencil />
            {t('common.edit')}
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="primary">
                <CalendarPlus />
                {t('week.addTo')}
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" container={host}>
              <AddToWeekItems dish={{ name: d.name, recipe_id: d.id }} />
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
    </Dialog>
  );
}
