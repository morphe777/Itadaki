import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ArrowRight, Check, Minus, Plus, ScanSearch, Sparkles } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Badge, Card, EmptyState } from '@/components/ui/card';
import { Select } from '@/components/ui/input';
import { useToast } from '@/components/ui/toast';
import { errorText, useLang, useT } from '@/i18n';
import { type Audit, api, type Product } from '@/lib/api';
import { useConfig } from '@/lib/hooks';
import { formatDate } from '@/lib/utils';
import { ProductEditor } from './ProductEditor';
import { cheapest } from './ProductList';
import { useStartRun } from './RunBar';
import {
  GradePair,
  PRODUCTS,
  pack,
  useAudits,
  useMoney,
  usePerUnit,
  useProductRun,
  useProducts,
  useStores,
} from './shared';

const FILTERS = ['replace', 'keep', 'decided'] as const;

/** R-AUDIT-01: the opinion of the AI on the products bought, and better ones in the same stores. */
export function AuditList() {
  const t = useT();
  const lang = useLang();
  const toast = useToast();
  const audits = useAudits();
  const products = useProducts();
  const { running } = useProductRun();
  const start = useStartRun((e) => toast(errorText(lang, e), { tone: 'error' }));
  const [filter, setFilter] = useState<(typeof FILTERS)[number]>('replace');
  const [open, setOpen] = useState<number | null>(null);
  const all = audits.data ?? [];
  const of = (f: (typeof FILTERS)[number]) =>
    all.filter((a) => (f === 'decided' ? a.decision !== '' : !a.decision && a.verdict === f));
  const byId = new Map((products.data ?? []).map((p) => [p.id, p] as const));
  const shown = of(filter);
  const opened = open ? byId.get(open) : undefined;
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <p className="mr-auto max-w-2xl text-sm text-muted">
          {t('prod.auditHelp', { n: useConfig().data?.audit_products ?? '…' })}
        </p>
        <Select
          wrapperClassName="w-56"
          aria-label={t('prod.filter')}
          value={filter}
          onChange={(e) => setFilter(e.target.value as typeof filter)}
        >
          {FILTERS.map((f) => (
            <option key={f} value={f}>
              {t(`prod.audits.${f}`, { n: of(f).length })}
            </option>
          ))}
        </Select>
        <Button
          variant="primary"
          disabled={running || start.isPending}
          onClick={() => start.mutate({ kind: 'audit' })}
        >
          <Sparkles />
          {t('prod.auditStart')}
        </Button>
      </div>
      {shown.length === 0 && (
        <Card>
          <EmptyState icon={<ScanSearch />}>
            {audits.isPending ? t('common.loading') : t(all.length ? 'prod.auditNone' : 'prod.auditEmpty')}
          </EmptyState>
        </Card>
      )}
      {shown.map((a) => {
        const p = byId.get(a.product_id);
        return p && <AuditCard key={a.id} audit={a} product={p} onOpen={() => setOpen(p.id)} />;
      })}
      {opened && <ProductEditor key={opened.id} product={opened} onClose={() => setOpen(null)} />}
    </div>
  );
}

function AuditCard({ audit: a, product: p, onOpen }: { audit: Audit; product: Product; onOpen: () => void }) {
  const t = useT();
  const lang = useLang();
  const money = useMoney();
  const perUnit = usePerUnit();
  const toast = useToast();
  const qc = useQueryClient();
  const stores = useStores();
  const storeName = (id: string) => stores.find((s) => s.id === id)?.name ?? id;
  const decide = useMutation({
    mutationFn: (ean: string | null) => api.post<Product>(`/products/audits/${a.id}/decision`, { ean }),
    onSuccess: (r, ean) => {
      qc.invalidateQueries({ queryKey: PRODUCTS });
      qc.invalidateQueries({ queryKey: ['shopping'] });
      toast(t(ean ? 'prod.replaced' : 'prod.kept', { name: r.name }));
    },
    onError: (e) => toast(errorText(lang, e), { tone: 'error' }),
  });
  const own = cheapest(p);
  return (
    <Card className="flex flex-col gap-4" data-testid="audit">
      <div className="flex flex-wrap items-start gap-x-6 gap-y-2">
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <button type="button" className="text-left font-semibold hover:text-primary" onClick={onOpen}>
            {p.name}
          </button>
          <span className="text-xs text-muted">
            {[
              p.brand,
              pack(p),
              own?.price != null && money(own.price),
              own && perUnit(own.per_unit),
              p.bought > 0 && t('prod.boughtN', { n: p.bought }),
            ]
              .filter(Boolean)
              .join(' · ')}
          </span>
        </div>
        <GradePair health={p.health} green={p.green} />
        {a.decision ? (
          <Badge tone={a.decision === 'kept' ? 'success' : 'primary'}>
            {t(`prod.decision.${a.decision}`)}
          </Badge>
        ) : (
          <Button
            size="sm"
            variant="success-outline"
            disabled={decide.isPending}
            onClick={() => decide.mutate(null)}
          >
            <Check />
            {t('prod.keep')}
          </Button>
        )}
      </div>
      <p className="text-sm leading-6">{a.summary}</p>
      {a.points.length > 0 && (
        <ul className="flex flex-col gap-1 text-sm" aria-label={t('prod.points')}>
          {a.points.map((x) => (
            <li key={x.text} className="flex items-start gap-2">
              {x.good ? (
                <Plus className="mt-0.5 size-4 shrink-0 text-success" aria-label={t('prod.good')} />
              ) : (
                <Minus className="mt-0.5 size-4 shrink-0 text-danger" aria-label={t('prod.bad')} />
              )}
              {x.text}
            </li>
          ))}
        </ul>
      )}
      {a.candidates.length > 0 && (
        <ul
          className="flex flex-col divide-y divide-border border-t border-border"
          aria-label={t('prod.better')}
        >
          {a.candidates.map((c) => (
            <li key={c.ean} className="flex flex-wrap items-center gap-x-4 gap-y-2 pt-3 not-last:pb-3">
              <ArrowRight className="size-4 shrink-0 text-primary" aria-hidden="true" />
              <div className="flex min-w-56 flex-1 flex-col gap-1">
                <span className="flex flex-wrap items-center gap-2 text-sm font-medium">
                  {c.name}
                  {c.bio && <Badge tone="success">{t('prod.bio')}</Badge>}
                </span>
                <span className="text-xs text-muted">
                  {[c.brand, pack(c), ...c.stores.map(storeName)].filter(Boolean).join(' · ')}
                </span>
                <span className="text-sm">{c.reason}</span>
              </div>
              <GradePair health={c.health} green={c.green} />
              <span className="w-36 text-sm tabular">
                {c.price ? (
                  <>
                    {money(c.price.price)}
                    <span className="block text-xs text-muted">
                      {[perUnit(c.per_unit), storeName(c.price.store_id), formatDate(c.price.day, lang)]
                        .filter(Boolean)
                        .join(' · ')}
                    </span>
                    {c.price.seen && <span className="block text-xs text-muted">{t('prod.priceSeen')}</span>}
                  </>
                ) : (
                  <span className="text-xs text-subtle">{t('prod.priceUnknown')}</span>
                )}
              </span>
              {!a.decision && (
                <Button
                  size="sm"
                  aria-label={t('prod.replaceBy', { name: c.name })}
                  disabled={decide.isPending}
                  onClick={() => decide.mutate(c.ean)}
                >
                  {t('prod.replace')}
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
