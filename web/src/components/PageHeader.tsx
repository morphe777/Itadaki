import { PageTitle } from '@/components/ui/heading';
import { cn } from '@/lib/utils';

/** Title of a page and its tabs, on one line: the tabs at the far right, at the same place on every page. */
export function PageHeader<K extends string>({
  title,
  tabs,
  value,
  onChange,
}: {
  title: string;
  tabs: { key: K; label: string }[];
  value: K;
  onChange: (key: K) => void;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-4">
      {/* On a phone or in the kitchen, the round button is at the top right (R-VIEW-01). */}
      <PageTitle className="in-data-[display=phone]:pr-14 in-data-[display=kitchen]:pr-14">{title}</PageTitle>
      <div
        className="inline-flex h-9 max-w-full items-center overflow-x-auto gap-0.5 rounded-lg border border-border bg-surface-sunken p-0.5 pointer-coarse:h-12"
        role="tablist"
      >
        {tabs.map((tab) => (
          <button
            key={tab.key}
            type="button"
            role="tab"
            aria-selected={value === tab.key}
            className={cn(
              'h-full shrink-0 rounded-md px-3 text-sm font-medium transition-colors pointer-coarse:px-4',
              value === tab.key
                ? 'bg-surface-raised text-foreground shadow-sm ring-1 ring-tab-border'
                : 'text-muted hover:text-foreground',
            )}
            onClick={() => onChange(tab.key)}
          >
            {tab.label}
          </button>
        ))}
      </div>
    </div>
  );
}
