import type { ReactNode } from 'react';
import { type Guide, HelpButton } from '@/components/HowTo';
import { PageTitle } from '@/components/ui/heading';
import { cn } from '@/lib/utils';

const bar =
  'inline-flex h-9 max-w-full items-center overflow-x-auto gap-0.5 rounded-lg border border-border bg-surface-sunken p-0.5 pointer-coarse:h-12';
const choice = (on: boolean) =>
  cn(
    'h-full shrink-0 rounded-md px-3 text-sm font-medium transition-colors pointer-coarse:px-4',
    on
      ? 'bg-surface-raised text-foreground shadow-sm ring-1 ring-tab-border'
      : 'text-muted hover:text-foreground',
  );

/** Looks like the tabs of a page, and changes what is shown under it (a period, a filter). */
export function Choices<K extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: { key: K; label: string }[];
  value: K;
  onChange: (key: K) => void;
}) {
  return (
    <fieldset aria-label={label} className={bar}>
      {options.map((o) => (
        <button
          key={o.key}
          type="button"
          aria-pressed={value === o.key}
          className={choice(value === o.key)}
          onClick={() => onChange(o.key)}
        >
          {o.label}
        </button>
      ))}
    </fieldset>
  );
}

/** Title of a page and its tabs, on one line: the tabs at the far right, at the same place on every page. */
export function PageHeader<K extends string>({
  title,
  tabs,
  value,
  onChange,
  beside,
  help,
}: {
  title: string;
  /** Right after the title. */
  beside?: ReactNode;
  /** The round « i », before the tabs. */
  help?: Guide;
  tabs: { key: K; label: string }[];
  value: K;
  onChange: (key: K) => void;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-4">
      {/* On a phone or in the kitchen, the round button is at the top right (R-VIEW-01). */}
      <PageTitle
        className={cn('in-data-[display=phone]:pr-14 in-data-[display=kitchen]:pr-14', !beside && 'mr-auto')}
      >
        {title}
      </PageTitle>
      {beside && <div className="mr-auto">{beside}</div>}
      {help && <HelpButton guide={help} />}
      <div className={bar} role="tablist">
        {tabs.map((tab) => (
          <button
            key={tab.key}
            type="button"
            role="tab"
            aria-selected={value === tab.key}
            className={choice(value === tab.key)}
            onClick={() => onChange(tab.key)}
          >
            {tab.label}
          </button>
        ))}
      </div>
    </div>
  );
}
