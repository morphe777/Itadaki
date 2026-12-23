import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Loader2, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { errorText, useLang, useT } from '@/i18n';
import { api } from '@/lib/api';
import { useProductRun } from './shared';

/** The AI at work on the products: how far it is, « Cancel »; then what it found, or why it failed. */
export function RunBar() {
  const t = useT();
  const lang = useLang();
  const qc = useQueryClient();
  const { run, running } = useProductRun();
  const stop = useMutation({
    mutationFn: () => api.post('/products/run/cancel'),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['product-run'] }),
  });
  if (!run) return null;
  if (!running)
    return (
      <p
        role="status"
        className={run.status === 'failed' ? 'text-sm text-danger' : 'text-sm text-muted'}
        data-testid="product-run"
      >
        {run.status === 'failed'
          ? t('prod.run.failed', { error: errorText(lang, new Error(run.error)) })
          : t(`prod.run.${run.kind}Done`, { found: run.found, total: run.total })}
        {run.note === 'food_busy' && ` ${t('prod.run.food_busy')}`}
      </p>
    );
  return (
    <section
      role="status"
      data-testid="product-run"
      className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-[20px] border border-espresso-border bg-espresso px-5 py-3 text-sm text-espresso-foreground"
    >
      <Loader2 className="size-4 text-vivid-soft motion-safe:animate-spin" aria-hidden="true" />
      <span className="font-semibold">{t(`prod.run.${run.kind}`)}</span>
      <span className="tabular">
        {run.done} / {run.total}
      </span>
      <span className="min-w-0 truncate opacity-80">{run.current}</span>
      <Button
        size="sm"
        className="ml-auto border-white/25 bg-transparent text-inherit hover:bg-white/10"
        disabled={run.cancelling || stop.isPending}
        onClick={() => stop.mutate()}
      >
        <X />
        {run.cancelling ? t('wk.cancelling') : t('wk.cancel')}
      </Button>
    </section>
  );
}

/** Starts the AI: links (all the ingredients, or those of a week), audit (the most bought, or one product) or review. */
export function useStartRun(onError: (e: Error) => void) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (r: { kind: 'link' | 'audit' | 'review'; week_id?: number; product_id?: number }) => {
      const { kind, ...body } = r;
      return api.post(`/products/${kind}`, body);
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['product-run'] }),
    onError,
  });
}
