import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ArrowRight, Check, ListChecks, Sparkles, X } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card, EmptyState } from '@/components/ui/card';
import { useToast } from '@/components/ui/toast';
import { errorText, useLang, useT } from '@/i18n';
import { api, type Product, type ProductReview } from '@/lib/api';
import { ProductEditor } from './ProductEditor';
import { useStartRun } from './RunBar';
import { PRODUCTS, pack, Sources, useProductRun, useProducts } from './shared';

const BY_HAND = 50; // cards of one run, like the server

type Reviewed = Product & { review: ProductReview };

/** R-CLEAN-01: the cards the AI would correct, before and after; nothing changes until the user says so. */
export function ReviewList() {
  const t = useT();
  const lang = useLang();
  const toast = useToast();
  const qc = useQueryClient();
  const products = useProducts();
  const { running } = useProductRun();
  const failed = (e: Error) => toast(errorText(lang, e), { tone: 'error' });
  const start = useStartRun(failed);
  const [open, setOpen] = useState<number | null>(null);
  const decide = useMutation({
    mutationFn: (body: { product_ids: number[]; accept: boolean }) =>
      api.post<{ count: number }>('/products/review/decision', body),
    onSuccess: (r, { accept }) => {
      qc.invalidateQueries({ queryKey: PRODUCTS });
      qc.invalidateQueries({ queryKey: ['shopping'] });
      toast(t(accept ? 'prod.review.accepted' : 'prod.review.refused', { n: r.count }));
    },
    onError: failed,
  });
  const all = products.data ?? [];
  const unread = all.filter((p) => p.to_review).length;
  const shown = all.filter((p): p is Reviewed => p.review !== null);
  const corrected = shown.filter((p) => p.review.changed).map((p) => p.id);
  const opened = all.find((p) => p.id === open);
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <p className="mr-auto max-w-2xl text-sm text-muted">{t('prod.review.help')}</p>
        {corrected.length > 1 && (
          <Button
            variant="success-outline"
            disabled={running || decide.isPending}
            onClick={() => decide.mutate({ product_ids: corrected, accept: true })}
          >
            <Check />
            {t('prod.review.acceptAll', { n: corrected.length })}
          </Button>
        )}
        <Button
          variant="primary"
          disabled={running || start.isPending || unread === 0}
          onClick={() => start.mutate({ kind: 'review' })}
        >
          <Sparkles />
          {t('prod.review.start', { n: Math.min(unread, BY_HAND) })}
        </Button>
      </div>
      {shown.length === 0 && (
        <Card>
          <EmptyState icon={<ListChecks />}>
            {products.isPending
              ? t('common.loading')
              : t(unread > 0 ? 'prod.review.waiting' : 'prod.review.none')}
          </EmptyState>
        </Card>
      )}
      {shown.map((p) => (
        <ReviewCard
          key={p.id}
          product={p}
          busy={running || decide.isPending}
          onOpen={() => setOpen(p.id)}
          onDecide={(accept) => decide.mutate({ product_ids: [p.id], accept })}
        />
      ))}
      {opened && <ProductEditor key={opened.id} product={opened} onClose={() => setOpen(null)} />}
    </div>
  );
}

function ReviewCard({
  product: p,
  busy,
  onOpen,
  onDecide,
}: {
  product: Reviewed;
  busy: boolean;
  onOpen: () => void;
  onDecide: (accept: boolean) => void;
}) {
  const t = useT();
  const { new: after, changed, reason } = p.review;
  const rows = [
    { label: t('recipes.name'), old: p.name, now: after.name },
    { label: t('prod.brand'), old: p.brand, now: after.brand },
    { label: t('prod.section'), old: p.section || t('prod.toClassify'), now: after.section },
    { label: t('prod.pack'), old: pack(p), now: pack(after) },
  ].filter((r) => r.now && r.now !== r.old);
  return (
    <Card className="flex flex-col gap-3" data-testid="review">
      <div className="flex flex-wrap items-start gap-x-4 gap-y-2">
        <button
          type="button"
          className="min-w-0 flex-1 text-left font-semibold hover:text-primary"
          title={t('prod.review.open')}
          onClick={onOpen}
        >
          {p.name}
        </button>
        <span className="flex flex-wrap gap-2">
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => onDecide(false)}>
            <X />
            {t(changed ? 'prod.review.refuse' : 'prod.review.seen')}
          </Button>
          {changed ? (
            <Button size="sm" variant="success-outline" disabled={busy} onClick={() => onDecide(true)}>
              <Check />
              {t('prod.review.accept')}
            </Button>
          ) : (
            <Button size="sm" onClick={onOpen}>
              {t('prod.review.open')}
            </Button>
          )}
        </span>
      </div>
      {rows.length > 0 && (
        <dl className="grid gap-x-4 gap-y-1.5 text-sm sm:grid-cols-[110px_minmax(0,1fr)]">
          {rows.map((r) => (
            <div key={r.label} className="contents">
              <dt className="text-muted">{r.label}</dt>
              <dd className="flex flex-wrap items-center gap-x-2">
                <span className="text-muted line-through">{r.old || '–'}</span>
                <ArrowRight className="size-3.5 shrink-0 text-primary" aria-hidden="true" />
                <span className="font-medium">{r.now}</span>
              </dd>
            </div>
          ))}
        </dl>
      )}
      {reason && <p className="text-sm text-muted">{reason}</p>}
      {p.checks[0]?.sources.length > 0 && (
        <p className="flex flex-wrap gap-x-3">
          <Sources urls={p.checks[0].sources} />
        </p>
      )}
    </Card>
  );
}
