import * as TooltipPrimitive from '@radix-ui/react-tooltip';
import { type ReactElement, type ReactNode, useRef, useState } from 'react';
import { RichText } from './rich-text';

// shadcn/ui tooltip (Radix), with the app colors.
export const TooltipProvider = TooltipPrimitive.Provider;

/** The only tooltip of the app: a light card, a title in orange, then one idea per line (RichText). Never the « title »
 * of the browser, which cannot be laid out. */
export function Tip({
  title,
  label,
  children,
  side,
  open,
  onOpenChange,
}: {
  /** What it is about. Alone, it is the whole tooltip. */
  title?: ReactNode;
  /** The explanation: a text for RichText. */
  label?: string;
  /** One element that takes a ref; a button that may be disabled needs a <span> around it. */
  children: ReactElement;
  side?: 'top' | 'bottom' | 'left' | 'right';
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  // A window of the app is above everything else in the page: its tooltips have to be inside it.
  const [host, setHost] = useState<HTMLElement | null>(null);
  return (
    <TooltipPrimitive.Root
      disableHoverableContent // a text to read, nothing to click: it never holds the pointer nor hides what is under it
      open={open}
      onOpenChange={(o) => {
        if (o) setHost(trigger.current?.closest('dialog') ?? null);
        onOpenChange?.(o);
      }}
    >
      <TooltipPrimitive.Trigger
        asChild
        ref={trigger}
        // Focus opens it for the keyboard only: a window that opens or closes also moves the focus, and the tooltip of
        // a button nobody pointed at would show.
        onFocus={(e) => {
          if (!e.currentTarget.matches(':focus-visible')) e.preventDefault();
        }}
      >
        {children}
      </TooltipPrimitive.Trigger>
      <TooltipPrimitive.Portal container={host}>
        <TooltipPrimitive.Content
          side={side}
          sideOffset={6}
          collisionPadding={8}
          data-tip=""
          className="z-50 flex w-max max-w-[min(320px,calc(100vw-16px))] flex-col gap-1.5 rounded-xl border border-border-strong bg-surface-raised px-3.5 py-2.5 text-left text-[13px] leading-5 font-normal tracking-normal whitespace-normal text-foreground normal-case shadow-lg data-[state=delayed-open]:animate-[dialog-in_120ms_ease-out]"
        >
          {title && <div className="font-semibold text-primary">{title}</div>}
          {label && <RichText text={label} />}
        </TooltipPrimitive.Content>
      </TooltipPrimitive.Portal>
    </TooltipPrimitive.Root>
  );
}
