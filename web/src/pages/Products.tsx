import { useNavigate, useSearch } from '@tanstack/react-router';
import { FileDown, Gauge, Link2, ListChecks, Package, ScanSearch, ThumbsUp, Wheat } from 'lucide-react';
import type { Guide } from '@/components/HowTo';
import { PageHeader } from '@/components/PageHeader';
import { useT } from '@/i18n';
import { AuditList } from './products/AuditList';
import { IngredientList } from './products/IngredientList';
import { ProductList } from './products/ProductList';
import { ReviewList } from './products/ReviewList';
import { RunBar } from './products/RunBar';
import { useProducts } from './products/shared';

const TABS = ['products', 'review', 'ingredients', 'audit'] as const;
type Tab = (typeof TABS)[number];
export interface ProductsSearch {
  tab?: Exclude<Tab, 'products'>;
}

const GUIDE: Guide = {
  page: 'products',
  steps: [
    ['invoices', FileDown],
    ['scores', Gauge],
    ['judge', ThumbsUp],
    ['link', Link2],
  ],
  notions: [
    ['products', Package],
    ['review', ListChecks],
    ['ingredients', Wheat],
    ['audit', ScanSearch],
  ],
};

/** R-PROD-01, R-CLEAN-01, R-LINK-01, R-AUDIT-01: what is bought, whether its card is right, for which ingredient, and whether there is better. */
export function ProductsPage() {
  const t = useT();
  const navigate = useNavigate();
  const { tab = 'products' } = useSearch({ strict: false }) as ProductsSearch;
  const corrections = (useProducts().data ?? []).filter((p) => p.review).length;
  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title={t('nav.products')}
        help={GUIDE}
        tabs={TABS.map((key) => ({
          key,
          label: t(`prod.tab.${key}`) + (key === 'review' && corrections ? ` (${corrections})` : ''),
        }))}
        value={tab}
        onChange={(key: Tab) =>
          navigate({ to: '/produits', search: { tab: key === 'products' ? undefined : key } })
        }
      />
      <RunBar />
      {tab === 'products' && <ProductList />}
      {tab === 'review' && <ReviewList />}
      {tab === 'ingredients' && <IngredientList />}
      {tab === 'audit' && <AuditList />}
    </div>
  );
}
