import { Card, GroupTitle } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/input';
import { useT } from '@/i18n';
import type { AppConfig } from '@/lib/api';
import { cn } from '@/lib/utils';

/** The habits and the consumables: ticked = on the list. large: in the kitchen, under a finger. */
export function Usual({
  config,
  checked,
  onTick,
  large = false,
}: {
  config: AppConfig;
  checked: string[];
  onTick: (name: string, on: boolean) => void;
  large?: boolean;
}) {
  const t = useT();
  return [
    { key: 'shopping.habits', items: config.habits },
    { key: 'shopping.consumables', items: config.consumables },
  ].map((g) => (
    <Card key={g.key} className="flex flex-col gap-1 p-4">
      <GroupTitle className="mb-1" count={g.items.length}>
        {t(g.key)}
      </GroupTitle>
      {g.items.length === 0 && <p className="text-xs text-subtle">{t('shopping.noneConfigured')}</p>}
      {g.items.map((h) => (
        <label
          key={h.name}
          className={cn(
            '-mx-2 flex cursor-pointer items-center gap-2.5 rounded-md px-2 hover:bg-primary-softer',
            large ? 'min-h-[48px] text-[17px] leading-6' : 'h-8 text-sm pointer-coarse:h-11',
            checked.includes(h.name) && 'text-subtle line-through decoration-subtle/60',
          )}
        >
          <Checkbox
            className={cn('accent-success', large && 'size-6!')}
            checked={checked.includes(h.name)}
            onChange={(e) => onTick(h.name, e.target.checked)}
          />
          {h.name}
        </label>
      ))}
    </Card>
  ));
}
