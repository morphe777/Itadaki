import { Clock } from 'lucide-react';
import { type PointerEvent, type ReactNode, useEffect, useRef, useState } from 'react';
import { useLang, useT } from '@/i18n';
import type { Effort } from '@/lib/api';
import { countryName, Flag } from './Flag';
import { Popover, PopoverAnchor, PopoverContent } from './ui/popover';

export interface PreviewDish {
  name: string;
  original_name?: string;
  photo_url: string;
  country: string;
  description: string;
  minutes?: number | null;
  effort?: Effort | '';
}

/** R-DESC-01: what a dish is, without opening its recipe: a small window under the pointer, or by a tap on a tablet.
 * It is there to be read only: it never takes the focus and closes as soon as the pointer leaves. */
export function DishPreview({
  dish,
  className,
  children,
}: {
  dish: PreviewDish;
  className?: string;
  children: ReactNode;
}) {
  const t = useT();
  const lang = useLang();
  const [open, setOpen] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const wait = (e: PointerEvent) => {
    if (e.pointerType !== 'mouse' || e.buttons) return; // a dish being dragged passes over others
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setOpen(true), 300);
  };
  const close = () => {
    clearTimeout(timer.current);
    setOpen(false);
  };
  useEffect(() => () => clearTimeout(timer.current), []);
  const facts = [
    dish.minutes !== null && dish.minutes !== undefined && t('recipes.minutes', { n: dish.minutes }),
    dish.effort && t(`effort.${dish.effort}`),
  ].filter(Boolean);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverAnchor asChild>
        {/* biome-ignore lint/a11y/noStaticElementInteractions: a shortcut for the pointer; the recipe says it too */}
        {/* biome-ignore lint/a11y/useKeyWithClickEvents: same */}
        <span
          data-testid="preview-anchor"
          className={className}
          onPointerEnter={wait}
          onPointerLeave={(e) => e.pointerType === 'mouse' && close()}
          onPointerDown={(e) => e.pointerType === 'mouse' && close()}
          onClick={(e) => {
            if ((e.nativeEvent as globalThis.PointerEvent).pointerType !== 'mouse') setOpen((o) => !o);
          }}
        >
          {children}
        </span>
      </PopoverAnchor>
      <PopoverContent
        align="start"
        collisionPadding={8}
        data-testid="dish-preview"
        className="pointer-events-none flex w-72 flex-col gap-2 overflow-hidden p-0"
        onOpenAutoFocus={(e) => e.preventDefault()}
        onCloseAutoFocus={(e) => e.preventDefault()}
      >
        {dish.photo_url && <img src={dish.photo_url} alt="" className="h-40 w-full object-cover" />}
        <span className="flex flex-col gap-1 px-3.5 pt-1 pb-3">
          {dish.country && (
            <span className="flex items-center gap-1.5 text-2xs font-semibold tracking-[0.08em] text-muted uppercase">
              <Flag code={dish.country} />
              {countryName(dish.country, lang)}
            </span>
          )}
          <span className="text-[15px] leading-5 font-bold break-words">{dish.name}</span>
          {dish.original_name && <span className="text-xs text-muted">{dish.original_name}</span>}
          {dish.description && <span className="text-[13px] leading-5">{dish.description}</span>}
          {facts.length > 0 && (
            <span className="flex items-center gap-1 text-xs text-muted">
              <Clock className="size-3.5" aria-hidden="true" />
              {facts.join(' · ')}
            </span>
          )}
        </span>
      </PopoverContent>
    </Popover>
  );
}
