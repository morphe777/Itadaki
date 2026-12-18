import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

// Charte (spec « Refonte page Semaine »): titles in Bricolage Grotesque, the yellow highlighter under the text. The
// highlighter is kept for the active menu tab, page titles and section titles only, so that it keeps its effect.

/** Page title, 36 px. */
export function PageTitle({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <h1
      className={cn('font-display text-[36px] leading-[1.15] font-extrabold tracking-[-0.02em]', className)}
    >
      <span className="highlight">{children}</span>
    </h1>
  );
}

/** Section title, 26 px (« Propositions du moteur »); small variant 18 px for the side cards. */
export function SectionTitle({
  children,
  className,
  small,
  as: Tag = 'h2',
}: {
  children: ReactNode;
  className?: string;
  small?: boolean;
  as?: 'h2' | 'h3';
}) {
  return (
    <Tag
      className={cn(
        'font-display font-bold tracking-[-0.01em]',
        small ? 'text-lg leading-6' : 'text-[26px] leading-8',
        className,
      )}
    >
      <span className="highlight">{children}</span>
    </Tag>
  );
}
