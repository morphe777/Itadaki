import { Check, Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, GroupTitle } from '@/components/ui/card';
import { useLang, useT } from '@/i18n';
import type { RestockProduct } from '@/lib/api';
import { cn, formatDate } from '@/lib/utils';

/** R-LAST-04: what no recipe uses and that runs out this week, from the rhythm of the invoices. */
export function Restock({
  products,
  busy,
  onAnswer,
  className,
}: {
  products: RestockProduct[];
  busy: boolean;
  onAnswer: (p: RestockProduct, left: boolean) => void;
  className?: string;
}) {
  const t = useT();
  const lang = useLang();
  if (products.length === 0) return null;
  return (
    <Card className={cn('flex flex-col gap-2 p-4', className)} data-testid="restock">
      <GroupTitle count={products.length} hint={t('restock.hint')}>
        {t('restock.title')}
      </GroupTitle>
      <ul className="-mx-1 flex max-h-96 flex-col overflow-y-auto px-1">
        {products.map((p) => (
          <li
            key={p.product_id}
            className="flex items-center gap-2 border-t border-border py-2 first:border-t-0"
          >
            <div className="min-w-0 flex-1">
              <p className="line-clamp-2 text-sm leading-5">{p.name}</p>
              <p className="truncate text-xs text-muted">
                {t('restock.last', { day: formatDate(p.last, lang).slice(0, 5) })}
              </p>
            </div>
            <Button
              size="sm"
              disabled={busy}
              aria-label={t('restock.leftOf', { product: p.name })}
              onClick={() => onAnswer(p, true)}
            >
              <Check />
              {t('stock.some')}
            </Button>
            <Button
              size="icon-sm"
              variant="primary"
              disabled={busy}
              aria-label={t('restock.add', { product: p.name })}
              onClick={() => onAnswer(p, false)}
            >
              <Plus />
            </Button>
          </li>
        ))}
      </ul>
    </Card>
  );
}
