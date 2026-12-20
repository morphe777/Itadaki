import { ChevronDown, Info } from 'lucide-react';
import {
  type ComponentProps,
  cloneElement,
  type InputHTMLAttributes,
  isValidElement,
  type ReactElement,
  type ReactNode,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
  useId,
  useState,
} from 'react';
import { useT } from '@/i18n';
import { cn } from '@/lib/utils';
import { plainText } from './rich-text';
import { Tip } from './tooltip';

// 36 px on desktop (32 px in tables and slots), 44 px on touch screens.
const field =
  'h-9 w-full min-w-0 rounded-lg border border-border-strong bg-surface px-2.5 text-foreground shadow-xs transition-colors placeholder:text-subtle hover:border-border-hover disabled:bg-surface-sunken disabled:text-muted aria-[invalid=true]:border-danger pointer-coarse:h-11 pointer-coarse:px-3';

export const compactField = 'h-8 pointer-coarse:h-10';

export function Input({ className, ...props }: InputHTMLAttributes<HTMLInputElement>) {
  return <input className={cn(field, props.type === 'number' && 'tabular', className)} {...props} />;
}

/** The chevron is drawn inside the field, over a right padding that callers cannot override: it never overflows
 * nor covers the text. Width classes go on ``wrapperClassName``. */
export function Select({
  className,
  wrapperClassName,
  ...props
}: SelectHTMLAttributes<HTMLSelectElement> & { wrapperClassName?: string }) {
  return (
    <div className={cn('relative min-w-0', wrapperClassName)}>
      <select className={cn(field, className, 'appearance-none truncate pr-8')} {...props} />
      <ChevronDown
        aria-hidden="true"
        className="pointer-events-none absolute top-1/2 right-2.5 size-4 -translate-y-1/2 text-muted"
      />
    </div>
  );
}

export function Textarea({ className, ...props }: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return (
    <textarea
      className={cn(
        'min-h-20 w-full rounded-lg border border-border-strong bg-surface px-2.5 py-1.5 leading-5 text-foreground shadow-xs placeholder:text-subtle hover:border-border-hover pointer-coarse:px-3 pointer-coarse:py-2',
        className,
      )}
      {...props}
    />
  );
}

export function Checkbox({ className, ...props }: ComponentProps<'input'>) {
  return (
    <input
      type="checkbox"
      className={cn(
        'size-4 shrink-0 cursor-pointer rounded-sm accent-primary pointer-coarse:size-5',
        className,
      )}
      {...props}
    />
  );
}

/** The « i » next to a label: hover, focus or a tap shows what the field is for, under the name of the field. */
export function InfoHint({ id, label, hint }: { id: string; label: string; hint: string }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  return (
    <span className="inline-flex">
      <Tip title={label} label={hint} open={open} onOpenChange={setOpen}>
        <button
          type="button"
          aria-describedby={id}
          className="inline-flex size-4 items-center justify-center rounded-full text-subtle hover:text-primary focus-visible:text-primary pointer-coarse:size-6"
          onClick={(e) => {
            e.preventDefault(); // Radix closes a tooltip on a click; on a tablet, the tap is what opens it
            setOpen(true);
          }}
        >
          <Info className="size-3.5" aria-hidden="true" />
          <span className="sr-only">{t('common.helpAbout', { label })}</span>
        </button>
      </Tip>
      {/* What screen readers say, for the field too. */}
      <span id={id} hidden>
        {plainText(hint)}
      </span>
    </span>
  );
}

/** A label tied to its single control (htmlFor / id), with an optional « i » hint. */
export function Field({
  label,
  hint,
  children,
  className,
}: {
  label: string;
  hint?: string;
  children: ReactElement;
  className?: string;
}) {
  const id = useId();
  const hintId = `${id}-hint`;
  return (
    <div className={cn('flex min-w-0 flex-col gap-1', className)}>
      <div className="flex items-center gap-1">
        <label htmlFor={id} className="text-sm font-medium text-muted">
          {label}
        </label>
        {hint && <InfoHint id={hintId} label={label} hint={hint} />}
      </div>
      {isValidElement<{ id?: string; 'aria-describedby'?: string }>(children)
        ? cloneElement(children, { id, 'aria-describedby': hint ? hintId : undefined })
        : children}
    </div>
  );
}

/** A title for a group of controls (chips, several buttons), with an optional « i » hint. */
export function GroupField({
  label,
  hint,
  children,
  className,
}: {
  label: string;
  hint?: string;
  children: ReactNode;
  className?: string;
}) {
  const id = useId();
  return (
    <fieldset className={cn('flex min-w-0 flex-col gap-1.5', className)}>
      <legend className="mb-1 flex items-center gap-1 text-sm font-medium text-muted">
        {label}
        {hint && <InfoHint id={`${id}-hint`} label={label} hint={hint} />}
      </legend>
      {children}
    </fieldset>
  );
}
