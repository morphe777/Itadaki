import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate, useSearch } from '@tanstack/react-router';
import { ChartColumn, Coins, FileDown, ReceiptText, Tag, TrendingUp, UtensilsCrossed } from 'lucide-react';
import { useState } from 'react';
import type { Guide } from '@/components/HowTo';
import { Choices, PageHeader } from '@/components/PageHeader';
import { Card, EmptyState } from '@/components/ui/card';
import { useT } from '@/i18n';
import { type Analysis, api } from '@/lib/api';
import { cn } from '@/lib/utils';
import { Invoices } from './analysis/Invoices';
import { AnalysisProducts, type Shown } from './analysis/Products';
import { Spending } from './analysis/Spending';
import { PRODUCTS } from './products/shared';

const PERIODS = [
  { key: '3', days: 91 },
  { key: '12', days: 365 },
  { key: 'all', days: null },
] as const;
type Period = (typeof PERIODS)[number]['key'];

const TABS = ['spending', 'products', 'invoices'] as const;
type Tab = (typeof TABS)[number];
export interface AnalysisSearch {
  tab?: Exclude<Tab, 'spending'>;
  invoice?: number;
}

const GUIDE: Guide = {
  page: 'analysis',
  steps: [
    ['invoices', FileDown],
    ['spending', ChartColumn],
    ['prices', TrendingUp],
  ],
  notions: [
    ['products', Tag],
    ['costs', Coins],
    ['meal', UtensilsCrossed],
  ],
};

/** R-SPEND: what the invoices say of the spending and of the prices. */
export function AnalysisPage() {
  const t = useT();
  const navigate = useNavigate();
  const { tab = 'spending', invoice } = useSearch({ strict: false }) as AnalysisSearch;
  const [period, setPeriod] = useState<Period>('3');
  const [shown, setShown] = useState<Shown>({});
  const days = PERIODS.find((p) => p.key === period)?.days;
  const data = useQuery({
    // With the products: a new invoice or a card corrected changes both.
    queryKey: [...PRODUCTS, 'analysis', period],
    queryFn: () => api.get<Analysis>(`/analysis${days ? `?days=${days}` : ''}`),
    placeholderData: (previous) => previous, // the former figures stay until the new ones come
  });
  const a = data.data;
  const go = (to: Tab) =>
    navigate({ to: '/analyse', search: { tab: to === 'spending' ? undefined : to, invoice: undefined } });
  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title={t('nav.analysis')}
        beside={
          tab !== 'invoices' && (
            <Choices
              label={t('spend.period')}
              options={PERIODS.map((p) => ({ key: p.key, label: t(`spend.period.${p.key}`) }))}
              value={period}
              onChange={(p) => {
                setPeriod(p);
                setShown({ ...shown, only: undefined });
              }}
            />
          )
        }
        help={GUIDE}
        tabs={TABS.map((key) => ({ key, label: t(`spend.tab.${key}`) }))}
        value={tab}
        onChange={(to: Tab) => {
          setShown({});
          go(to);
        }}
      />
      {tab === 'invoices' ? (
        <Invoices
          open={invoice}
          onOpen={(id) => navigate({ to: '/analyse', search: { tab, invoice: id }, replace: true })}
        />
      ) : !a ? (
        <p className="text-muted">{t('common.loading')}</p>
      ) : a.orders.length === 0 ? (
        <Card>
          <EmptyState
            icon={<ReceiptText />}
            action={
              period === 'all' && (
                <Link
                  to="/analyse"
                  search={{ tab: 'invoices' }}
                  className="font-medium text-primary hover:underline"
                >
                  {t('inv.import')}
                </Link>
              )
            }
          >
            {t(period === 'all' ? 'spend.none' : 'spend.noneInPeriod')}
          </EmptyState>
        </Card>
      ) : (
        <div className={cn(data.isPlaceholderData && 'opacity-60')}>
          {tab === 'spending' ? (
            <Spending
              key={period}
              data={a}
              onProducts={(what) => {
                setShown(what);
                go('products');
              }}
            />
          ) : (
            <AnalysisProducts data={a} shown={shown} onShown={setShown} />
          )}
        </div>
      )}
    </div>
  );
}
