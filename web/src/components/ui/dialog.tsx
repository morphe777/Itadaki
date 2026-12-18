import { X } from 'lucide-react';
import { useEffect, useId, useRef } from 'react';
import { useT } from '@/i18n';
import { cn } from '@/lib/utils';
import { Button } from './button';

/** Native modal dialog: Escape closes it, focus stays inside. */
export function Dialog({
  open,
  onClose,
  title,
  children,
  footer,
  className,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
  className?: string;
}) {
  const t = useT();
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  const titleId = useId();
  return (
    <dialog
      aria-labelledby={titleId}
      ref={ref}
      onClose={onClose}
      className={cn(
        'm-auto w-[min(720px,calc(100vw-32px))] rounded-xl border border-border bg-surface-raised p-0 text-foreground shadow-lg backdrop:bg-[rgb(59_42_26/0.35)] backdrop:backdrop-blur-[2px] open:animate-[dialog-in_160ms_ease-out]',
        className,
      )}
    >
      {open && (
        <div className="flex max-h-[85vh] flex-col">
          <div className="flex items-center justify-between gap-4 border-b border-border px-6 py-4">
            <h2 id={titleId} className="text-lg font-semibold">
              {title}
            </h2>
            <Button variant="ghost" size="icon-sm" aria-label={t('common.close')} onClick={onClose}>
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
