import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

/** The marks of a line: **bold**, ==highlighted in yellow== (the day of a remark). */
export function inline(text: string): ReactNode[] {
  return text.split(/(\*\*.+?\*\*|==.+?==)/).map((part, i) => {
    if (i % 2 === 0) return part;
    const yellow = part.startsWith('==');
    return (
      <strong
        // biome-ignore lint/suspicious/noArrayIndexKey: the parts of a fixed text never move
        key={i}
        className={
          yellow ? 'highlight font-medium whitespace-nowrap text-foreground' : 'font-semibold text-foreground'
        }
      >
        {part.slice(2, -2)}
      </strong>
    );
  });
}

const DEFAULT = /^(Défaut|Default) ?: (.+)$/;

/** The text of a tooltip, laid out to be read at a glance. One idea per line of the text; « - » makes a bullet,
 * **…** is bold, a line « Défaut : 3 » goes last, apart, with its value highlighted. */
export function RichText({ text, className }: { text: string; className?: string }) {
  const blocks: ReactNode[] = [];
  let bullets: string[] = [];
  const flush = () => {
    if (bullets.length === 0) return;
    blocks.push(
      <ul key={blocks.length} className="flex flex-col gap-1">
        {bullets.map((b) => (
          <li key={b} className="flex gap-2">
            <span className="mt-[7px] size-1.5 shrink-0 rounded-full bg-primary" aria-hidden="true" />
            <span className="min-w-0 break-words">{inline(b)}</span>
          </li>
        ))}
      </ul>,
    );
    bullets = [];
  };
  for (const line of text.split('\n').filter((l) => l.trim())) {
    if (line.startsWith('- ')) {
      bullets.push(line.slice(2));
      continue;
    }
    flush();
    const found = DEFAULT.exec(line);
    blocks.push(
      found ? (
        <p key={blocks.length} className="flex items-center gap-2 border-t border-border pt-2 text-xs">
          {found[1]}
          <span className="rounded-md bg-primary-soft px-1.5 font-semibold text-primary tabular">
            {found[2]}
          </span>
        </p>
      ) : (
        <p key={blocks.length} className="break-words">
          {inline(line)}
        </p>
      ),
    );
  }
  flush();
  return (
    <div className={cn('flex flex-col gap-2 text-[13px] leading-5 text-muted', className)}>{blocks}</div>
  );
}

/** The same text without its marks, for screen readers. */
export const plainText = (text: string) =>
  text
    .replace(/\*\*|==/g, '')
    .replace(/\n(- )?/g, ' ')
    .replace(/^- /, '');
