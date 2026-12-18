import { useEffect, useRef } from 'react';
import { cn } from '@/lib/utils';

/** Native modal dialog: Escape closes it, focus stays inside. */
export function Dialog({
  open,
  onClose,
  title,
  children,
  className,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: React.ReactNode;
  className?: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  return (
    <dialog
      ref={ref}
      onClose={onClose}
      className={cn(
        'm-auto w-[min(720px,calc(100vw-32px))] rounded-md border border-border bg-surface p-0 text-foreground backdrop:bg-black/30',
        className,
      )}
    >
      {open && (
        <div className="flex max-h-[85vh] flex-col">
          <h2 className="border-b border-border px-6 py-4 text-lg font-semibold">{title}</h2>
          <div className="overflow-auto px-6 py-4">{children}</div>
        </div>
      )}
    </dialog>
  );
}
