import { Check, Plus } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Input, Select } from '@/components/ui/input';
import { useT } from '@/i18n';
import type { Product } from '@/lib/api';
import { found } from '@/lib/utils';
import { cheapest, StatusBadge } from './ProductList';
import { pack, useMoney, useProducts } from './shared';

const KEY = 'itadaki-pick-approved';
const SHOWN = 60;

/** R-SHOP-07: my products, to put on the list; the approved ones only, or those still to judge too. */
export function PickProduct({
  listed,
  busy,
  onPick,
  onClose,
}: {
  /** Already on the list. */
  listed: ReadonlySet<number>;
  busy: boolean;
  onPick: (p: Product) => void;
  onClose: () => void;
}) {
  const t = useT();
  const money = useMoney();
  const products = useProducts();
  const [q, setQ] = useState('');
  const [approved, setApproved] = useState(() => localStorage.getItem(KEY) === '1');
  const rows = (products.data ?? [])
    .filter(
      (p) =>
        (approved ? p.status === 'approved' : p.status !== 'rejected') &&
        found(q, `${p.name} ${p.brand} ${p.section} ${p.ean ?? ''}`),
    )
    // The most bought first: they are the likely ones.
    .sort((a, b) => b.bought - a.bought || a.name.localeCompare(b.name));
  return (
    <Dialog open onClose={onClose} title={t('pick.title')}>
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap gap-2">
          <Input
            type="search"
            autoFocus
            className="min-w-48 flex-1"
            aria-label={t('prod.search')}
            placeholder={t('prod.search')}
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
          <Select
            wrapperClassName="w-48"
            aria-label={t('prod.filter')}
            value={approved ? 'approved' : 'all'}
            onChange={(e) => {
              const only = e.target.value === 'approved';
              localStorage.setItem(KEY, only ? '1' : '');
              setApproved(only);
            }}
          >
            <option value="all">{t('pick.all')}</option>
            <option value="approved">{t('pick.approved')}</option>
          </Select>
        </div>
        {products.data && rows.length === 0 && <p className="text-sm text-muted">{t('prod.noMatch')}</p>}
        <ul
          className="flex max-h-[55vh] flex-col divide-y divide-border overflow-y-auto"
          data-testid="pick-list"
        >
          {rows.slice(0, SHOWN).map((p) => (
            <li key={p.id} className="flex items-center gap-3 py-2 pr-1">
              {p.photo_url || p.image ? (
                <img
                  src={p.photo_url || p.image}
                  alt=""
                  loading="lazy"
                  className="size-9 shrink-0 rounded-md bg-white object-contain"
                />
              ) : (
                <span className="size-9 shrink-0 rounded-md bg-surface-sunken" />
              )}
              <div className="min-w-0 flex-1">
                <p className="line-clamp-2 text-sm font-medium">{p.name}</p>
                <p className="truncate text-xs text-muted">
                  {[p.brand, pack(p), cheapest(p) && money(cheapest(p)?.price ?? 0)]
                    .filter(Boolean)
                    .join(' · ')}
                </p>
              </div>
              <span className="max-sm:hidden">
                <StatusBadge status={p.status} />
              </span>
              {listed.has(p.id) ? (
                <span className="inline-flex items-center gap-1 text-xs text-success">
                  <Check className="size-4" />
                  {t('pick.listed')}
                </span>
              ) : (
                <Button
                  size="sm"
                  disabled={busy}
                  aria-label={t('restock.add', { product: p.name })}
                  onClick={() => onPick(p)}
                >
                  <Plus />
                  {t('common.add')}
                </Button>
              )}
            </li>
          ))}
        </ul>
        {rows.length > SHOWN && (
          <p className="text-xs text-muted">{t('pick.more', { n: rows.length - SHOWN })}</p>
        )}
      </div>
    </Dialog>
  );
}
