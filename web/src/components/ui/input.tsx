import {
  cloneElement,
  type InputHTMLAttributes,
  isValidElement,
  type ReactElement,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
  useId,
} from 'react';
import { cn } from '@/lib/utils';

const field =
  'h-10 w-full rounded-md border border-border bg-surface px-3 text-foreground placeholder:text-muted pointer-coarse:h-11';

export function Input({ className, ...props }: InputHTMLAttributes<HTMLInputElement>) {
  return <input className={cn(field, className)} {...props} />;
}

export function Select({ className, ...props }: SelectHTMLAttributes<HTMLSelectElement>) {
  return <select className={cn(field, 'pr-8', className)} {...props} />;
}

export function Textarea({ className, ...props }: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return (
    <textarea
      className={cn('w-full rounded-md border border-border bg-surface px-3 py-2 text-foreground', className)}
      {...props}
    />
  );
}

export function Checkbox({ className, ...props }: InputHTMLAttributes<HTMLInputElement>) {
  return <input type="checkbox" className={cn('size-5 accent-primary', className)} {...props} />;
}

/** A label tied to its single control (htmlFor / id). */
export function Field({
  label,
  children,
  className,
}: {
  label: string;
  children: ReactElement;
  className?: string;
}) {
  const id = useId();
  return (
    <div className={cn('flex flex-col gap-1 text-sm', className)}>
      <label htmlFor={id} className="text-muted">
        <span>{label}</span>
      </label>
      {isValidElement<{ id?: string }>(children) ? cloneElement(children, { id }) : children}
    </div>
  );
}
