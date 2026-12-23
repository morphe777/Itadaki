import { useNavigate, useSearch } from '@tanstack/react-router';
import { PageHeader } from '@/components/PageHeader';
import { useT } from '@/i18n';
import { AuditList } from './products/AuditList';
import { IngredientList } from './products/IngredientList';
import { ProductList } from './products/ProductList';
import { RunBar } from './products/RunBar';

const TABS = ['products', 'ingredients', 'audit'] as const;
type Tab = (typeof TABS)[number];
export interface ProductsSearch {
  tab?: Exclude<Tab, 'products'>;
}

/** R-PROD-01, R-LINK-01, R-AUDIT-01: what is bought, for which ingredient, and whether there is better. */
export function ProductsPage() {
  const t = useT();
  const navigate = useNavigate();
  const { tab = 'products' } = useSearch({ strict: false }) as ProductsSearch;
  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title={t('nav.products')}
        tabs={TABS.map((key) => ({ key, label: t(`prod.tab.${key}`) }))}
        value={tab}
        onChange={(key: Tab) =>
          navigate({ to: '/produits', search: { tab: key === 'products' ? undefined : key } })
        }
      />
      <RunBar />
      {tab === 'products' && <ProductList />}
      {tab === 'ingredients' && <IngredientList />}
      {tab === 'audit' && <AuditList />}
    </div>
  );
}
