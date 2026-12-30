import { cva, type VariantProps } from 'class-variance-authority';
import type { ButtonHTMLAttributes } from 'react';
import { cn } from '@/lib/utils';

// Compact on desktop (36 px md, 32 px sm), finger-sized on touch screens (44 px, pointer: coarse).
const buttonVariants = cva(
  'inline-flex select-none items-center justify-center gap-1.5 whitespace-nowrap rounded-xl font-medium transition-[background-color,border-color,color,box-shadow] duration-150 disabled:pointer-events-none disabled:opacity-45 [&_svg]:size-4 [&_svg]:shrink-0',
  {
    variants: {
      variant: {
        primary:
          'bg-primary text-primary-foreground shadow-sm hover:bg-primary-hover active:bg-primary-active',
        outline:
          'border border-border-strong bg-surface text-foreground shadow-xs hover:border-border-hover hover:bg-primary-softer active:bg-primary-soft',
        ghost: 'text-muted hover:bg-primary-soft/60 hover:text-foreground active:bg-primary-soft',
        success: 'bg-success text-background shadow-sm hover:bg-success-hover',
        'success-outline':
          'border border-success-border bg-surface text-success hover:bg-success-soft active:bg-success-soft',
        danger: 'bg-danger text-background shadow-sm hover:bg-danger-hover',
        'danger-ghost': 'text-muted hover:bg-danger-soft hover:text-danger',
      },
      size: {
        md: 'h-9 px-3.5 text-sm pointer-coarse:h-[44px] pointer-coarse:px-4 pointer-coarse:text-[15px]',
        sm: 'h-8 px-2.5 text-sm [&_svg]:size-3.5 pointer-coarse:h-10 pointer-coarse:px-3',
        icon: 'size-9 px-0 pointer-coarse:size-[44px]',
        'icon-sm': 'size-7 px-0 [&_svg]:size-3.5 pointer-coarse:size-10',
        // Kitchen mode (R-COOK-01): big buttons, for hands that may be dirty.
        lg: 'h-12 min-w-12 px-5 text-base [&_svg]:size-5 pointer-coarse:h-14 pointer-coarse:min-w-14',
      },
    },
    defaultVariants: { variant: 'outline', size: 'md' },
  },
);

export type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & VariantProps<typeof buttonVariants>;

export function Button({ className, variant, size, type = 'button', ...props }: ButtonProps) {
  return <button type={type} className={cn(buttonVariants({ variant, size }), className)} {...props} />;
}
