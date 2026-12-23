import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Loader2, Plus, Search } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/card';
import { Dialog } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { errorText, useLang, useT } from '@/i18n';
import { api, type FoundProduct, type Product } from '@/lib/api';
import { GradePair, PRODUCTS, pack, useStores } from './shared';

/** A product looked for at Open Food Facts, by name or barcode; or written by hand (market, butcher). */
export function FindProduct({
  words = '',
  onClose,
  onPick,
}: {
  words?: string;
  onClose: () => void;
  onPick: (p: Product) => void;
}) {
  const t = useT();
  const lang = useLang();
  const qc = useQueryClient();
  const stores = useStores();
  const [q, setQ] = useState(words);
  const find = useMutation({
    mutationFn: () => api.get<FoundProduct[]>(`/products/find?q=${encodeURIComponent(q.trim())}`),
  });
  const add = useMutation({
    mutationFn: (p: { id?: number | null; ean?: string; name?: string }) =>
      p.id ? api.get<Product>(`/products/${p.id}`) : api.post<Product>('/products', p),
    onSuccess: async (p) => {
      await qc.invalidateQueries({ queryKey: PRODUCTS });
      onPick(p);
    },
  });
  const failed = find.error ?? add.error;
  return (
    <Dialog open onClose={onClose} title={t('prod.add')}>
      <div className="flex flex-col gap-4">
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            e.stopPropagation();
            if (q.trim().length > 1) find.mutate();
          }}
        >
          <Input
            autoFocus
            aria-label={t('prod.nameOrCode')}
            placeholder={t('prod.nameOrCode')}
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
          <Button type="submit" variant="primary" disabled={q.trim().length < 2 || find.isPending}>
            {find.isPending ? <Loader2 className="motion-safe:animate-spin" /> : <Search />}
            {t('prod.look')}
          </Button>
        </form>
        {failed && <p className="text-sm text-danger">{errorText(lang, failed)}</p>}
        {find.data?.length === 0 && <p className="text-sm text-muted">{t('prod.nothingFound')}</p>}
        {find.data && find.data.length > 0 && (
          <ul className="flex flex-col divide-y divide-border" aria-label={t('prod.results')}>
            {find.data.map((f) => (
              <li key={f.ean} className="flex items-center gap-3 py-2.5">
                {f.image ? (
                  <img
                    src={f.image}
                    alt=""
                    loading="lazy"
                    className="size-11 shrink-0 rounded-md bg-white object-contain"
                  />
                ) : (
                  <span className="size-11 shrink-0 rounded-md bg-surface-sunken" />
                )}
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                  <span className="text-sm font-medium">{f.name}</span>
                  <span className="text-xs text-muted">
                    {[f.brand, pack(f), ...f.stores.map((s) => stores.find((x) => x.id === s)?.name ?? s)]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                  <GradePair health={f.health} green={f.green} />
                </div>
                {f.bio && <Badge tone="success">{t('prod.bio')}</Badge>}
                <Button
                  size="sm"
                  aria-label={t('prod.take', { name: f.name })}
                  disabled={add.isPending}
                  onClick={() => add.mutate({ id: f.product_id, ean: f.ean })}
                >
                  <Plus />
                  {t('common.add')}
                </Button>
              </li>
            ))}
          </ul>
        )}
        {q.trim().length > 1 && !/^\d+$/.test(q.trim()) && (
          <Button
            variant="ghost"
            className="self-start text-primary"
            disabled={add.isPending}
            onClick={() => add.mutate({ name: q.trim() })}
          >
            <Plus />
            {t('prod.byHand', { name: q.trim() })}
          </Button>
        )}
      </div>
    </Dialog>
  );
}
