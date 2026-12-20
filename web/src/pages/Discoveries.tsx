import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { AlertTriangle, BookPlus, Clock, Compass, ExternalLink, Star, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { DiscoveryProgress } from '@/components/DiscoveryProgress';
import { countryName, Flag } from '@/components/Flag';
import { Button } from '@/components/ui/button';
import { Badge, Card, EmptyState } from '@/components/ui/card';
import { useConfirm } from '@/components/ui/confirm';
import { Dialog } from '@/components/ui/dialog';
import { Field, GroupField, Input } from '@/components/ui/input';
import { useToast } from '@/components/ui/toast';
import { equipmentKey, WordListEditor } from '@/components/WordListEditor';
import { errorText, useLang, useT } from '@/i18n';
import { api, type DiscoveryState, type Discovery as Found, type Recipe } from '@/lib/api';
import { correctSpelling } from '@/lib/spelling';
import { formatQty } from '@/lib/utils';

const KEY = ['discoveries'];

/** « 4,6 · 120 avis », the rating of the source page. */
function Rating({ d }: { d: Found }) {
  const t = useT();
  const lang = useLang();
  if (d.rating === null) return null;
  return (
    <span className="inline-flex items-center gap-1 tabular">
      <Star className="size-3.5 fill-current text-primary" aria-hidden="true" />
      {t('disc.rating', { rating: d.rating.toLocaleString(lang), n: d.reviews })}
    </span>
  );
}

/** R-DISC-01..05: the stock of the discovery engine: browse, add to the recipes, reject, look for more now. */
export function DiscoveryList() {
  const t = useT();
  const lang = useLang();
  const qc = useQueryClient();
  const toast = useToast();
  const confirm = useConfirm();
  const [open, setOpen] = useState<Found | null>(null);
  const state = useQuery({
    queryKey: KEY,
    queryFn: () => api.get<DiscoveryState>('/discoveries'),
    refetchInterval: (q) => (q.state.data?.run?.status === 'running' ? 2000 : false),
  });
  const refresh = () => {
    qc.invalidateQueries({ queryKey: KEY });
    qc.invalidateQueries({ queryKey: ['recipes'] });
    qc.invalidateQueries({ queryKey: ['ideas'] });
  };
  const onError = (e: Error) => toast(errorText(lang, e), { tone: 'error' });
  const add = useMutation({
    mutationFn: (d: Found) => api.post<Recipe>(`/discoveries/${d.id}/add`),
    onSuccess: (r) => {
      toast(t('disc.added', { name: r.name }));
      setOpen(null);
      refresh();
    },
    onError,
  });
  const reject = useMutation({
    mutationFn: (d: Found) => api.post(`/discoveries/${d.id}/reject`),
    onSuccess: () => {
      setOpen(null);
      refresh();
    },
    onError,
  });
  const askReject = async (d: Found) => {
    const yes = await confirm({
      title: t('disc.rejectTitle'),
      text: t('disc.rejectText', { name: d.name }),
      confirm: t('wk.reject'),
      danger: true,
    });
    if (yes) reject.mutate(d);
  };
  if (!state.data) return <p className="text-muted">{t('common.loading')}</p>;
  const s = state.data;
  return (
    <div className="flex flex-col gap-4">
      <RunCard state={s} onError={onError} />
      {s.items.length === 0 ? (
        <EmptyState icon={<Compass />}>{t('disc.empty')}</EmptyState>
      ) : (
        <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {s.items.map((d) => (
            <li
              key={d.id}
              data-testid="discovery"
              className="flex flex-col overflow-hidden rounded-[20px] border border-border bg-surface"
            >
              <button
                type="button"
                className="flex flex-1 flex-col text-left"
                aria-label={t('disc.see', { name: d.name })}
                onClick={() => setOpen(d)}
              >
                <img src={d.photo_url} alt="" loading="lazy" className="h-36 w-full object-cover" />
                <span className="flex flex-col gap-1 p-4">
                  <span className="text-sm leading-5 font-semibold break-words">{d.name}</span>
                  {d.original_name && <span className="text-xs text-muted">{d.original_name}</span>}
                  <span className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
                    {d.country && (
                      <span className="inline-flex items-center gap-1.5">
                        <Flag code={d.country} />
                        {countryName(d.country, lang)}
                      </span>
                    )}
                    {d.minutes !== null && (
                      <span className="inline-flex items-center gap-1 tabular">
                        <Clock className="size-3.5" aria-hidden="true" />
                        {t('recipes.minutes', { n: d.minutes })}
                        {d.effort && ` · ${t(`effort.${d.effort}`)}`}
                      </span>
                    )}
                    <Rating d={d} />
                  </span>
                </span>
              </button>
              <div className="flex gap-2 px-4 pb-4">
                <Button size="sm" variant="primary" disabled={add.isPending} onClick={() => add.mutate(d)}>
                  <BookPlus />
                  {t('disc.add')}
                </Button>
                <Button
                  size="sm"
                  variant="danger-ghost"
                  className="ml-auto"
                  aria-label={`${t('wk.reject')} ${d.name}`}
                  onClick={() => askReject(d)}
                >
                  <Trash2 />
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {open && (
        <Details
          d={open}
          busy={add.isPending}
          onAdd={() => add.mutate(open)}
          onReject={() => askReject(open)}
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
          </form>
        )}
      </div>
      {!running && (
        <div className="grid gap-x-6 gap-y-3 sm:grid-cols-2">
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
                  <span className="font-medium">{l.title}</span>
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
  busy,
  onAdd,
  onReject,
  onClose,
}: {
  d: Found;
  busy: boolean;
  onAdd: () => void;
  onReject: () => void;
  onClose: () => void;
}) {
  const t = useT();
  return (
    <Dialog open onClose={onClose} title={d.name} className="w-[min(720px,calc(100vw-32px))]">
      <div className="flex flex-col gap-4 text-sm">
        <img src={d.photo_url} alt="" className="max-h-64 w-full rounded-xl object-cover" />
        <div className="flex flex-wrap items-center gap-3 text-muted">
          <Flag code={d.country} />
          {d.original_name && <span>{d.original_name}</span>}
          {d.minutes !== null && <span>{t('recipes.minutes', { n: d.minutes })}</span>}
          {d.effort && <span>{t(`effort.${d.effort}`)}</span>}
          <Rating d={d} />
          <a
            href={d.source_url}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 text-primary underline"
          >
            <ExternalLink className="size-3.5" aria-hidden="true" />
            {t('recipes.source')}
          </a>
        </div>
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
        {d.tips && <p className="rounded-lg bg-primary-softer p-3">{t('disc.tips', { tips: d.tips })}</p>}
        <div className="flex gap-2">
          <Button variant="danger" onClick={onReject}>
            {t('wk.reject')}
          </Button>
          <Button variant="primary" className="ml-auto" disabled={busy} onClick={onAdd}>
            <BookPlus />
            {t('disc.add')}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
