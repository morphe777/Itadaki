import * as PopoverPrimitive from '@radix-ui/react-popover';
import type { ComponentProps } from 'react';
import { cn } from '@/lib/utils';

// shadcn/ui popover (Radix), with the app colors.
export const Popover = PopoverPrimitive.Root;
export const PopoverTrigger = PopoverPrimitive.Trigger;
export const PopoverAnchor = PopoverPrimitive.Anchor;

export function PopoverContent({
  className,
  align = 'end',
  sideOffset = 6,
  onOpenAutoFocus,
  container,
  ...props
}: ComponentProps<typeof PopoverPrimitive.Content> & {
  /** The window it is opened from: a window is above everything else in the page. */
  container?: HTMLElement | null;
}) {
  return (
    <PopoverPrimitive.Portal container={container}>
      <PopoverPrimitive.Content
        align={align}
        sideOffset={sideOffset}
        // The window itself takes the focus, not its first button, often the « i » of a field, whose tooltip would
        // open. A window that starts with a field still gives it the focus, ready to type.
        onOpenAutoFocus={(e) => {
          onOpenAutoFocus?.(e);
          if (e.defaultPrevented) return;
          const box = e.currentTarget as HTMLElement;
          if (box.querySelector('input, textarea, button')?.matches('input, textarea')) return;
          e.preventDefault();
          box.focus();
        }}
        className={cn(
          'z-50 rounded-xl border border-border bg-surface-raised p-3 text-foreground shadow-lg outline-none',
          className,
        )}
        {...props}
      />
    </PopoverPrimitive.Portal>
  );
}
