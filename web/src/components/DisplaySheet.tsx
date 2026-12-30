import { useQueryClient } from '@tanstack/react-query';
import { Check, CookingPot, LogOut, Monitor, Search, Smartphone, SunMoon } from 'lucide-react';
import type { ReactNode } from 'react';
import { useT } from '@/i18n';
import { DISPLAYS, setDisplay, useDisplay } from '@/lib/display';
import { useMeta } from '@/lib/hooks';
import { logout } from '@/lib/logout';
import { NEXT, useTheme } from '@/lib/theme';
import { cn } from '@/lib/utils';
import { Dialog } from './ui/dialog';

const ICONS = { phone: Smartphone, kitchen: CookingPot, full: Monitor } as const;

/** A window that comes from the bottom of a phone, under the thumb; a usual one on a larger screen. top: it holds a
 * field, that the keyboard of a phone would cover. */
export const sheet = (top = false) =>
  cn(
    'w-[min(520px,calc(100vw-32px))] max-sm:w-full max-sm:max-w-none',
    top
      ? 'max-sm:mt-0 max-sm:rounded-t-none max-sm:pt-[env(safe-area-inset-top)]'
      : 'max-sm:mb-0 max-sm:rounded-b-none max-sm:pb-[env(safe-area-inset-bottom)]',
  );

/** One line of a sheet: a picture, what it does, and in a few words what for. */
export function SheetRow({
  icon,
  title,
  hint,
  end,
  className,
  ...props
}: {
  icon: ReactNode;
  title: string;
  hint?: string;
  end?: ReactNode;
  className?: string;
  onClick?: () => void;
  disabled?: boolean;
  'aria-pressed'?: boolean;
}) {
  return (
    <button
      type="button"
      className={cn(
        'flex min-h-16 w-full items-center gap-3.5 py-2 text-left disabled:opacity-45 [&+&]:border-t [&+&]:border-border',
        className,
      )}
      {...props}
    >
      <span className="flex size-[44px] shrink-0 items-center justify-center rounded-xl bg-primary-soft text-primary [&_svg]:size-5">
        {icon}
      </span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="text-[17px] leading-6 font-semibold">{title}</span>
        {hint && <span className="text-[14px] leading-5 text-muted">{hint}</span>}
      </span>
      {end}
    </button>
  );
}

/** R-VIEW-01: what this device is for; and, on the displays without the bar of the top, what it held. */
export function DisplaySheet({ onClose, onSearch }: { onClose: () => void; onSearch?: () => void }) {
  const t = useT();
  const qc = useQueryClient();
  const display = useDisplay();
  const [theme, setTheme] = useTheme();
  const meta = useMeta().data;
  return (
    <Dialog open onClose={onClose} title={t('display.title')} className={sheet()}>
      <p className="mb-3 text-[14px] text-muted">{t('display.help')}</p>
      <div className="flex flex-col gap-2.5">
        {DISPLAYS.map((d) => {
          const Icon = ICONS[d];
          return (
            <button
              key={d}
              type="button"
              aria-pressed={display === d}
              className={cn(
                'flex min-h-19 items-center gap-3.5 rounded-xl border-2 px-3.5 py-2.5 text-left',
                display === d
                  ? 'border-primary bg-primary-softer'
                  : 'border-border hover:border-border-hover',
              )}
              onClick={() => {
                setDisplay(d);
                onClose();
              }}
            >
              <Icon className="size-7 shrink-0 text-primary" aria-hidden="true" />
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="text-[17px] leading-6 font-bold">{t(`display.${d}`)}</span>
                <span className="text-[14px] leading-5 text-muted">{t(`display.${d}.hint`)}</span>
              </span>
              {display === d && <Check className="size-6 shrink-0 text-primary" aria-hidden="true" />}
            </button>
          );
        })}
      </div>
      {onSearch && (
        <div className="mt-3">
          <SheetRow icon={<Search />} title={t('search.title')} onClick={onSearch} />
          <SheetRow
            icon={<SunMoon />}
            title={t('nav.theme', { current: t(`theme.${theme}`) })}
            onClick={() => setTheme(NEXT[theme])}
          />
          <SheetRow
            icon={<LogOut />}
            title={t('nav.logout')}
            hint={t('display.logoutHint')}
            onClick={() => logout(qc)}
          />
          {meta?.version && (
            <p className="mt-2 text-center text-xs text-subtle">
              Itadaki {meta.version} · {meta.commit}
            </p>
          )}
        </div>
      )}
    </Dialog>
  );
}
