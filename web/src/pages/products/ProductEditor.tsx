import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ChevronDown, ExternalLink, Loader2, Plus, RefreshCw, Search, Sparkles, Trash2 } from 'lucide-react';
import { useRef, useState } from 'react';
import { type PhotoChange, PhotoPicker, savePhoto } from '@/components/RecipePhoto';
import { Button } from '@/components/ui/button';
import { Badge, GroupTitle } from '@/components/ui/card';
import { deleteAsk, useConfirm } from '@/components/ui/confirm';
import { Dialog } from '@/components/ui/dialog';
import { Checkbox, compactField, Field, Input, Select, Textarea } from '@/components/ui/input';
import { useSuggest } from '@/components/ui/suggest';
import { errorText, useLang, useT } from '@/i18n';
import { api, type Offer, type Product, type Store } from '@/lib/api';
import { useChanged, useConfig } from '@/lib/hooks';
import { cn, formatDate, found } from '@/lib/utils';
import { useStartRun } from './RunBar';
import {
  GradePair,
  PRODUCTS,
  Sources,
  useMoney,
  usePerUnit,
  useProductRun,
  useProducts,
  useStores,
} from './shared';

const UNITS = ['g', 'kg', 'ml', 'cl', 'l', 'pièce'];
const number = (text: string): number | null => {
  const n = Number(text.trim().replace(',', '.'));
  return text.trim() && n > 0 ? n : null;
};

/** R-PROD-01, R-PROD-02: one product: what it is, its scores, its stores and prices. */
export function ProductEditor({ product: p, onClose }: { product: Product; onClose: () => void }) {
  const t = useT();
  const lang = useLang();
  const qc = useQueryClient();
  const confirm = useConfirm();
  const stores = useStores();
  const aisles = useConfig().data?.shopping_categories ?? [];
  const [ean, setEan] = useState(p.ean ?? '');
  const [name, setName] = useState(p.name);
  const [brand, setBrand] = useState(p.brand);
  const [section, setSection] = useState(p.section);
  const [amount, setAmount] = useState(p.amount ? String(p.amount).replace('.', ',') : '');
  const [unit, setUnit] = useState(p.amount_unit || 'g');
  const [status, setStatus] = useState(p.status);
  const [reason, setReason] = useState(p.reject_reason);
  const [remarks, setRemarks] = useState(p.remarks);
  const [group, setGroup] = useState(p.group);
  const [alone, setAlone] = useState(p.alone);
  const [every, setEvery] = useState(p.every ? String(p.every) : '');
  const [photo, setPhoto] = useState<PhotoChange>(null);
  // Read at Open Food Facts while the window is open: shown, or « Save » would erase it.
  const [size, setSize] = useState(p.amount);
  if (p.amount !== size) {
    setSize(p.amount);
    if (!amount && p.amount) {
      setAmount(String(p.amount).replace('.', ','));
      setUnit(p.amount_unit);
    }
  }
  const refresh = () => {
    qc.invalidateQueries({ queryKey: PRODUCTS });
    qc.invalidateQueries({ queryKey: ['shopping'] });
  };
  const save = useMutation({
    mutationFn: async () => {
      await api.put(`/products/${p.id}`, {
        ean: ean.trim() || null,
        name,
        brand,
        section,
        amount: number(amount),
        amount_unit: number(amount) ? unit : '',
        status,
        reject_reason: reason,
        remarks,
        // Only what was changed: the days are those of the group, or of the product alone.
        ...(group.trim() !== p.group && { group }),
        ...(alone !== p.alone && { alone }),
        ...(every !== (p.every ? String(p.every) : '') && { every: number(every) }),
      });
      await savePhoto(`/products/${p.id}`, photo);
    },
    onSuccess: () => {
      refresh();
      onClose();
    },
  });
  const remove = useMutation({
    mutationFn: () => api.del(`/products/${p.id}`),
    onSuccess: () => {
      refresh();
      onClose();
    },
  });
  const read = useMutation({ mutationFn: () => api.post(`/products/${p.id}/facts`), onSuccess: refresh });
  const { running } = useProductRun();
  const audit = useStartRun(() => undefined);
  const form = useRef<HTMLFormElement>(null);
  const changed = useChanged([
    ean,
    name,
    brand,
    section,
    amount,
    unit,
    status,
    reason,
    remarks,
    photo,
    group,
    alone,
    every,
  ]);
  const failed = save.error ?? remove.error ?? read.error ?? audit.error;
  return (
    <Dialog
      open
      onClose={onClose}
      title={p.name}
      onOutside={() => {
        if (save.isPending) return;
        if (changed) form.current?.requestSubmit();
        else onClose();
      }}
      footer={
        <>
          <Button
            variant="danger-ghost"
            className="mr-auto"
            onClick={async () => {
              if (await confirm(deleteAsk(t, t('prod.confirmDelete', { name: p.name })))) remove.mutate();
            }}
          >
            <Trash2 />
            {t('common.delete')}
          </Button>
          <Button variant="ghost" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button variant="primary" disabled={save.isPending} onClick={() => form.current?.requestSubmit()}>
            {t('common.save')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-6">
        <form
          ref={form}
          className="grid gap-4 sm:grid-cols-2"
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate();
          }}
        >
          <div className="sm:col-span-2">
            <PhotoPicker
              name={`${brand} ${name}`}
              current={p.photo_url}
              change={photo}
              onChange={setPhoto}
              product={p}
            />
          </div>
          <Field label={t('recipes.name')} className="sm:col-span-2">
            <Input value={name} onChange={(e) => setName(e.target.value)} required maxLength={200} />
          </Field>
          <Field label={t('prod.brand')}>
            <Input value={brand} onChange={(e) => setBrand(e.target.value)} maxLength={120} />
          </Field>
          <Field label={t('prod.section')} hint={t('prod.sectionHint')}>
            <Select value={section} onChange={(e) => setSection(e.target.value)}>
              {!p.section && <option value="">{t('prod.toClassify')}</option>}
              {aisles.map((a) => (
                <option key={a}>{a}</option>
              ))}
            </Select>
          </Field>
          <Field label={t('prod.ean')} hint={t('prod.eanHint')}>
            <Input value={ean} onChange={(e) => setEan(e.target.value)} inputMode="numeric" maxLength={14} />
          </Field>
          <div className="grid grid-cols-[minmax(0,1fr)_100px] items-end gap-2">
            <Field label={t('prod.pack')} hint={t('prod.packHint')}>
              <Input value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="decimal" />
            </Field>
            <Select aria-label={t('shopping.unit')} value={unit} onChange={(e) => setUnit(e.target.value)}>
              {UNITS.map((u) => (
                <option key={u}>{u}</option>
              ))}
            </Select>
          </div>
          <Field label={t('prod.status')} hint={t('prod.statusHint')}>
            <Select value={status} onChange={(e) => setStatus(e.target.value as Product['status'])}>
              {(['', 'approved', 'rejected'] as const).map((s) => (
                <option key={s} value={s}>
                  {t(`prod.status.${s || 'none'}`)}
                </option>
              ))}
            </Select>
          </Field>
          {status === 'rejected' && (
            <Field label={t('prod.reason')}>
              <Input
                value={reason}
                placeholder={t('prod.reasonExample')}
                onChange={(e) => setReason(e.target.value)}
                maxLength={200}
              />
            </Field>
          )}
          <Frequency
            product={p}
            group={group}
            onGroup={setGroup}
            alone={alone}
            onAlone={setAlone}
            every={every}
            onEvery={setEvery}
          />
          <Field label={t('prod.remarks')} hint={t('prod.remarksHint')} className="sm:col-span-2">
            <Textarea value={remarks} onChange={(e) => setRemarks(e.target.value)} maxLength={4000} />
          </Field>
        </form>
        {failed && <p className="text-sm text-danger">{errorText(lang, failed)}</p>}
        <section className="flex flex-col gap-3" aria-label={t('prod.quality')}>
          <div className="flex flex-wrap items-center gap-2">
            <GroupTitle hint={t('prod.scoresHint')}>{t('prod.quality')}</GroupTitle>
            {p.ean && (
              <span className="ml-auto flex flex-wrap gap-1">
                <Button size="sm" variant="ghost" disabled={read.isPending} onClick={() => read.mutate()}>
                  <RefreshCw className={read.isPending ? 'motion-safe:animate-spin' : ''} />
                  {t('prod.readFacts')}
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  className="text-primary"
                  disabled={running || audit.isPending}
                  onClick={() => audit.mutate({ kind: 'audit', product_id: p.id })}
                >
                  <Sparkles />
                  {t('prod.auditOne')}
                </Button>
              </span>
            )}
          </div>
          {running && <p className="text-sm text-muted">{t('prod.auditOneRunning')}</p>}
          {p.known ? (
            <>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                <GradePair health={p.health} green={p.green} />
                <span className="text-xs text-muted">
                  {t('prod.detail', {
                    nutri: p.nutriscore.toUpperCase() || '–',
                    nova: p.nova ?? '–',
                    n: p.additives.length,
                  })}
                </span>
                {p.bio && <Badge tone="success">{t('prod.bio')}</Badge>}
              </div>
              {p.additives.length > 0 && (
                <p className="text-xs text-muted">{t('prod.additives', { list: p.additives.join(', ') })}</p>
              )}
              <p className="text-sm leading-6">
                {p.composition ? p.composition.replace(/_/g, '') : t('prod.noComposition')}
              </p>
              {Object.keys(p.nutriments).length > 0 && (
                <p className="text-xs text-muted">
                  {t('prod.per100')}{' '}
                  {Object.entries(p.nutriments)
                    .map(
                      ([k, v]) =>
                        `${t(`prod.nutriment.${k}`)} ${v.toLocaleString(lang)}${k === 'energy' ? ' kcal' : ' g'}`,
                    )
                    .join(' · ')}
                </p>
              )}
            </>
          ) : (
            <p className="text-sm text-muted">
              {t(!p.ean ? 'prod.noCode' : p.facts_at ? 'prod.notKnown' : 'prod.notRead')}
            </p>
          )}
        </section>
        <Checks product={p} />
        <section className="flex flex-col gap-1" aria-label={t('prod.stores')}>
          <GroupTitle hint={t('prod.storesHint')}>{t('prod.stores')}</GroupTitle>
          <LinkField product={p} onSaved={refresh} />
          <ul className="flex flex-col divide-y divide-border">
            {stores.map((s) => (
              <StoreRow
                key={s.id}
                store={s}
                product={p}
                offer={p.offers.find((o) => o.store_id === s.id)}
                onSaved={refresh}
              />
            ))}
          </ul>
        </section>
      </div>
    </Dialog>
  );
}

/** R-LAST-07: what it is bought for, and how often. */
function Frequency({
  product: p,
  group,
  onGroup,
  alone,
  onAlone,
  every,
  onEvery,
}: {
  product: Product;
  group: string;
  onGroup: (v: string) => void;
  alone: boolean;
  onAlone: (v: boolean) => void;
  every: string;
  onEvery: (v: string) => void;
}) {
  const t = useT();
  const all = useProducts().data ?? [];
  const names = [...new Set(all.map((x) => x.group).filter(Boolean))].sort((a, b) => a.localeCompare(b));
  const fitting = names.filter((n) => n !== group && found(group, n));
  const suggest = useSuggest(fitting, onGroup, false);
  const others = all.filter((x) => x.id !== p.id && x.group && x.group === group.trim() && !x.alone);
  const moved = group.trim() !== p.group || alone !== p.alone;
  return (
    <fieldset className="grid gap-x-4 gap-y-2 rounded-lg border border-border p-3 sm:col-span-2 sm:grid-cols-2">
      <legend className="px-1 text-sm font-semibold">{t('often.title')}</legend>
      <div className="relative min-w-0">
        <Field label={t('often.group')} hint={t('often.groupHint')}>
          <Input
            {...suggest.input}
            value={group}
            maxLength={80}
            placeholder={t('often.groupExample')}
            onChange={(e) => {
              onGroup(e.target.value);
              suggest.typed(e.target.value);
            }}
            onKeyDown={suggest.onKeyDown}
            onBlur={suggest.close}
          />
        </Field>
        {suggest.list}
      </div>
      <Field label={t('often.every')} hint={t('often.everyHint')}>
        <Input
          type="number"
          min={1}
          max={365}
          inputMode="numeric"
          value={every}
          placeholder={moved || !p.rhythm ? t('often.auto') : String(p.rhythm)}
          onChange={(e) => onEvery(e.target.value)}
        />
      </Field>
      <div className="flex flex-col gap-1 text-xs text-muted sm:col-span-2">
        <label className="flex min-h-8 items-center gap-2 text-sm text-foreground pointer-coarse:min-h-11">
          <Checkbox checked={alone} onChange={(e) => onAlone(e.target.checked)} />
          {t('often.alone')}
        </label>
        {!alone && others.length > 0 && (
          <p>
            {t('often.with', {
              list: others
                .map((x) => x.name)
                .slice(0, 5)
                .join(', '),
              n: others.length,
            })}
          </p>
        )}
        {!moved && (
          <p data-testid="rhythm">
            {t(p.rhythm ? 'often.learned' : 'often.unknown', { n: p.rhythm ?? 0 })}
            {every && p.rhythm !== number(every) && (
              <button type="button" className="ml-2 text-primary underline" onClick={() => onEvery('')}>
                {t('often.back')}
              </button>
            )}
          </p>
        )}
      </div>
    </fieldset>
  );
}

/** R-CLEAN-02: when its card was checked, what came out of it, and the pages it is based on. */
function Checks({ product: p }: { product: Product }) {
  const t = useT();
  const lang = useLang();
  return (
    <section className="flex flex-col gap-1" aria-label={t('check.title')}>
      <GroupTitle hint={t('check.hint')}>{t('check.title')}</GroupTitle>
      {p.checks.length === 0 && <p className="text-sm text-muted">{t('check.none')}</p>}
      <ul className="flex flex-col divide-y divide-border" data-testid="checks">
        {p.checks.map((c) => (
          <li key={c.created_at} className="flex flex-wrap items-center gap-x-3 gap-y-0.5 py-1.5 text-sm">
            <span className="tabular text-muted">{formatDate(c.created_at, lang)}</span>
            <span className={c.result === 'ok' ? 'text-success' : 'font-medium'}>
              {t(`check.${c.result}`)}
              {c.decision && ` · ${t(`check.${c.decision}`)}`}
            </span>
            <Sources urls={c.sources} />
            {c.reason && <span className="basis-full text-xs text-muted">{c.reason}</span>}
          </li>
        ))}
      </ul>
    </section>
  );
}

interface Close {
  url: string;
  name: string;
  verdict: 'equivalent' | 'unsure';
  reasons: string[];
}

/** R-PROD-02: one field for every store: the address says which one it is. */
function LinkField({ product: p, onSaved }: { product: Product; onSaved: () => void }) {
  const t = useT();
  const lang = useLang();
  const [url, setUrl] = useState('');
  const add = useMutation({
    mutationFn: () => api.post<Product>(`/products/${p.id}/links`, { url: url.trim() }),
    onSuccess: () => {
      setUrl('');
      onSaved();
    },
  });
  return (
    <form
      className="flex flex-col gap-1 pt-1"
      onSubmit={(e) => {
        e.preventDefault();
        add.mutate();
      }}
    >
      <div className="flex gap-2">
        <Input
          type="url"
          aria-label={t('prod.linkExample')}
          placeholder={t('prod.linkExample')}
          value={url}
          onChange={(e) => setUrl(e.target.value)}
        />
        <Button type="submit" disabled={!url.trim() || add.isPending}>
          {add.isPending ? <Loader2 className="motion-safe:animate-spin" /> : <Plus />}
          {t('common.add')}
        </Button>
      </div>
      {add.error && <p className="text-xs text-danger">{errorText(lang, add.error)}</p>}
    </form>
  );
}

/** The icon of the website of the store; its first letter when there is none. */
function StoreIcon({ store }: { store: Store }) {
  const [failed, setFailed] = useState(false);
  return store.domain && !failed ? (
    <img
      src={`https://www.${store.domain}/favicon.ico`}
      alt=""
      referrerPolicy="no-referrer"
      className="size-5 shrink-0 rounded bg-white object-contain"
      onError={() => setFailed(true)}
    />
  ) : (
    <span
      aria-hidden="true"
      className="grid size-5 shrink-0 place-items-center rounded bg-primary-softer text-xs font-bold text-primary"
    >
      {store.name.slice(0, 1).toUpperCase()}
    </span>
  );
}

function StoreRow({
  store,
  product: p,
  offer,
  onSaved,
}: {
  store: Store;
  product: Product;
  offer?: Offer;
  onSaved: () => void;
}) {
  const t = useT();
  const lang = useLang();
  const money = useMoney();
  const perUnit = usePerUnit();
  const [price, setPrice] = useState('');
  const [open, setOpen] = useState(false);
  const save = useMutation({
    mutationFn: () =>
      api.put(`/products/${p.id}/offers/${store.id}`, {
        ref: offer?.ref ?? '',
        url: offer?.url ?? '',
        price: number(price),
      }),
    onSuccess: () => {
      setPrice('');
      onSaved();
    },
  });
  const find = useMutation({
    mutationFn: () =>
      api.post<{ found: boolean; tried: number; close: Close[]; product: Product }>(
        `/products/${p.id}/offers/${store.id}/find`,
      ),
    onSuccess: onSaved,
  });
  const failed = save.error ?? find.error;
  const link = offer?.url || store.search_url.replace('{q}', encodeURIComponent(p.ean ?? p.name));
  return (
    <li className="flex flex-col gap-2 py-3" data-testid={`store-${store.id}`}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <StoreIcon store={store} />
        <span className="text-sm font-semibold">{store.name}</span>
        <button
          type="button"
          className="inline-flex items-center gap-1.5 text-sm tabular hover:text-primary"
          aria-expanded={open}
          aria-label={t('prod.pricesAt', { store: store.name })}
          onClick={() => setOpen(!open)}
        >
          {offer?.price != null && offer.day ? (
            <>
              {money(offer.price)}
              <span className="text-xs text-muted">
                {[perUnit(offer.per_unit), formatDate(offer.day, lang)].filter(Boolean).join(' · ')}
              </span>
            </>
          ) : (
            <span className="text-xs text-subtle">{t('prod.noPrice')}</span>
          )}
          <ChevronDown className={cn('size-3.5 text-muted transition-transform', open && 'rotate-180')} />
        </button>
        <Button
          size="sm"
          variant="ghost"
          className="ml-auto text-primary"
          aria-label={t('prod.lookAt', { store: store.name })}
          disabled={find.isPending || !store.domain}
          onClick={() => find.mutate()}
        >
          {find.isPending ? <Loader2 className="motion-safe:animate-spin" /> : <Search />}
          {t('prod.look')}
        </Button>
        {link && (
          <a
            href={link}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 text-xs text-primary underline"
          >
            {t(offer?.url ? 'prod.openPage' : 'prod.openSearch')}
            <ExternalLink className="size-3" aria-hidden="true" />
          </a>
        )}
      </div>
      {open && (
        <div className="flex flex-col gap-2">
          <form
            className="flex items-center gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              save.mutate();
            }}
          >
            <Input
              className={cn(compactField, 'w-40')}
              aria-label={t('prod.priceAt', { store: store.name })}
              placeholder={t('prod.newPrice')}
              inputMode="decimal"
              value={price}
              onChange={(e) => setPrice(e.target.value)}
            />
            <Button type="submit" size="sm" disabled={number(price) === null || save.isPending}>
              {t('common.add')}
            </Button>
          </form>
          {offer && offer.prices.length > 0 && (
            <ul className="flex flex-col gap-0.5 text-xs text-muted tabular" aria-label={t('prod.history')}>
              {[...offer.prices].reverse().map((x) => (
                <li key={`${x.day}-${x.source}-${x.price}`}>
                  {formatDate(x.day, lang)} · {money(x.price)} · {t(`prod.source.${x.source}`)}
                  {x.bought > 0 && ` · ${t('prod.boughtN', { n: x.bought })}`}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {failed && <p className="text-xs text-danger">{errorText(lang, failed)}</p>}
      {find.data && (
        <div className="flex flex-col gap-1 text-xs" role="status">
          <p className={find.data.found ? 'text-success' : 'text-muted'}>
            {find.data.found
              ? t('prod.foundSame')
              : t(find.data.close.length ? 'prod.foundClose' : 'prod.foundNothing', { n: find.data.tried })}
          </p>
          {find.data.close.map((c) => (
            <p key={c.url} className="flex flex-wrap items-center gap-2">
              <a href={c.url} target="_blank" rel="noreferrer" className="text-primary underline">
                {c.name || c.url}
              </a>
              <Badge>{t(`prod.verdict.${c.verdict}`)}</Badge>
              {c.reasons.length > 0 && (
                <span className="text-muted">
                  {t('prod.differs', { list: c.reasons.map((r) => t(`prod.differ.${r}`)).join(', ') })}
                </span>
              )}
            </p>
          ))}
        </div>
      )}
    </li>
  );
}
