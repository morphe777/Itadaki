import { X } from 'lucide-react';
import { useEffect, useId, useRef } from 'react';
import { useT } from '@/i18n';
import { cn } from '@/lib/utils';
import { Button } from './button';

/** Native modal dialog: Escape closes it, focus stays inside. A click outside the box closes it too (R-DIALOG-01),
 * pressed and released outside, so a text selection that ends outside does not count. onOutside: what a form does
 * instead, to save what was changed. */
export function Dialog({
  open,
  onClose,
  title,
  children,
  footer,
  className,
  onOutside,
  bare = false,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
  className?: string;
  onOutside?: () => void;
  /** No title bar: the content has its own title and its own way out. */
  bare?: boolean;
}) {
  const t = useT();
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) {
      d.showModal();
      if (bare) d.focus(); // not its first button
    }
    if (!open && d.open) d.close();
  }, [open, bare]);
  const titleId = useId();
  const outside = useRef(onClose);
  outside.current = onOutside ?? onClose;
  useEffect(() => {
    // The backdrop belongs to the <dialog> itself: a press there has the dialog as target, a press in the box has one
    // of its children. Pointer only: from the keyboard, Escape closes.
    const d = ref.current;
    if (!d) return;
    let pressedOutside = false;
    const down = (e: PointerEvent) => {
      pressedOutside = e.target === d;
    };
    const click = (e: MouseEvent) => {
      if (pressedOutside && e.target === d) outside.current();
      pressedOutside = false;
    };
    d.addEventListener('pointerdown', down);
    d.addEventListener('click', click);
    return () => {
      d.removeEventListener('pointerdown', down);
      d.removeEventListener('click', click);
    };
  }, []);
  return (
    <dialog
      aria-labelledby={bare ? undefined : titleId}
      aria-label={bare ? title : undefined}
      tabIndex={bare ? -1 : undefined}
      ref={ref}
      onClose={onClose}
      className={cn(
        'm-auto w-[min(720px,calc(100vw-32px))] rounded-[20px] border border-border bg-surface-raised p-0 text-foreground shadow-lg backdrop:bg-overlay backdrop:backdrop-blur-[2px] open:animate-[dialog-in_160ms_ease-out]',
        className,
      )}
    >
      {open && bare && children}
      {open && !bare && (
        <div className="flex max-h-[85vh] flex-col">
          <div className="flex items-center justify-between gap-4 border-b border-border px-6 py-4">
            <h2 id={titleId} className="text-lg font-semibold">
              {title}
            </h2>
            <Button
              variant="ghost"
              size="icon-sm"
              className="pointer-coarse:-mr-2 pointer-coarse:size-[44px]"
              aria-label={t('common.close')}
              onClick={onClose}
            >
              <X />
            </Button>
          </div>
          <div className="overflow-auto px-6 py-5">{children}</div>
          {footer && (
            <div className="flex justify-end gap-2 rounded-b-xl border-t border-border bg-surface-sunken/60 px-6 py-3">
              {footer}
            </div>
          )}
        </div>
      )}
    </dialog>
  );
}
