import { type HTMLAttributes, useId } from 'react';
import { cn } from '@/lib/utils';
import { InfoHint } from './input';

export function Card({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn('rounded-[20px] border border-border bg-surface p-5 shadow-sm', className)}
      {...props}
    />
  );
}

/** Small uppercase title of a group (« À sélectionner ou rejeter »), with an optional count. */
export function GroupTitle({
  children,
  count,
  hint,
  className,
}: {
  children: React.ReactNode;
  count?: number;
  /** Shown behind an « i » next to the title. */
  hint?: string;
  className?: string;
}) {
  const hintId = useId();
  return (
    <h3
      className={cn(
        'flex items-center gap-2 text-2xs font-semibold tracking-[0.08em] text-muted uppercase',
        className,
      )}
    >
      {children}
      {count !== undefined && (
        <span className="rounded-full bg-surface-sunken px-1.5 text-2xs tabular tracking-normal text-muted">
          {count}
        </span>
      )}
      {hint && <InfoHint id={hintId} label={String(children)} hint={hint} />}
    </h3>
  );
}

export function Badge({
  tone = 'neutral',
  className,
  ...props
}: HTMLAttributes<HTMLSpanElement> & { tone?: 'neutral' | 'primary' | 'success' | 'danger' }) {
  const tones = {
    neutral: 'bg-surface-sunken text-muted border-border',
    primary: 'bg-primary-soft text-primary border-primary-border',
    success: 'bg-success-soft text-success border-success-border',
    danger: 'bg-danger-soft text-danger border-danger-border',
  };
  return (
    <span
      className={cn(
        'inline-flex h-5 items-center gap-1 rounded-sm border px-1.5 text-2xs font-semibold whitespace-nowrap pointer-coarse:h-6 pointer-coarse:text-xs',
        tones[tone],
        className,
      )}
      {...props}
    />
  );
}

/** One pattern for every empty state: icon, one sentence, at most one action. */
export function EmptyState({
  icon,
  children,
  action,
}: {
  icon?: React.ReactNode;
  children: React.ReactNode;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col items-center gap-2 py-8 text-center text-sm text-muted">
      {icon && <span className="text-subtle [&_svg]:size-6">{icon}</span>}
      <p className="max-w-sm">{children}</p>
      {action}
    </div>
  );
}
