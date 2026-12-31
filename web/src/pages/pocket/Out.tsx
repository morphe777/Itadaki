import { Check, PackageX } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { useT } from '@/i18n';
import { enqueue } from '@/lib/queue';

const said = new Set<string>(); // as long as the app is open

/** R-SHOP-10: « none is left », said while cooking: it goes to the next order. short: without words. */
export function NoneLeft({ name, short }: { name: string; short?: boolean }) {
  const t = useT();
  const [done, setDone] = useState(said.has(name));
  if (done && short)
    return (
      <span
        role="img"
        aria-label={t('out.added', { name })}
        className="flex size-[44px] shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground"
      >
        <PackageX className="size-5" aria-hidden="true" />
      </span>
    );
  if (done)
    return (
      <span className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 text-[16px] font-semibold text-success">
        <Check className="size-5" aria-hidden="true" />
        {t('out.done')}
      </span>
    );
  return (
    <Button
      className={
        short
          ? 'size-[44px]! shrink-0 rounded-full border-transparent bg-transparent px-0! text-muted shadow-none [&_svg]:size-5!'
          : 'h-[44px]! shrink-0 text-[16px]! text-muted'
      }
      aria-label={t('out.of', { name })}
      onClick={() => {
        enqueue({
          slow: false,
          method: 'POST',
          path: '/shopping/next',
          json: { name, none_left: true },
          tag: { kind: 'next', name },
        });
        said.add(name);
        setDone(true);
      }}
    >
      {short ? <PackageX /> : t('out.none')}
    </Button>
  );
}
