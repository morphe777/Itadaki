import { cva, type VariantProps } from 'class-variance-authority';
import type { ButtonHTMLAttributes } from 'react';
import { cn } from '@/lib/utils';

// One height for every control of a row (h-10 = 40 px desktop, 44 px on touch screens).
const buttonVariants = cva(
  'inline-flex h-10 items-center justify-center gap-2 whitespace-nowrap rounded-md px-4 text-sm font-medium transition-colors disabled:pointer-events-none disabled:opacity-50 pointer-coarse:h-11',
  {
    variants: {
      variant: {
        primary: 'bg-primary text-primary-foreground hover:bg-primary-hover',
        outline: 'border border-border bg-surface text-foreground hover:bg-primary-soft',
        ghost: 'text-foreground hover:bg-primary-soft',
        success: 'bg-success text-white hover:opacity-90',
        danger: 'bg-danger text-white hover:opacity-90',
      },
      size: { md: '', sm: 'h-8 px-3 text-xs pointer-coarse:h-11', icon: 'w-10 px-0 pointer-coarse:w-11' },
    },
    defaultVariants: { variant: 'outline', size: 'md' },
  },
);

export type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & VariantProps<typeof buttonVariants>;

export function Button({ className, variant, size, type = 'button', ...props }: ButtonProps) {
  return <button type={type} className={cn(buttonVariants({ variant, size }), className)} {...props} />;
}
