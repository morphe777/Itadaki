import { useQueryClient } from '@tanstack/react-query';
import { Link, Outlet } from '@tanstack/react-router';
import {
  BookOpen,
  CalendarDays,
  ChartColumn,
  Contrast,
  CookingPot,
  LogOut,
  MonitorSmartphone,
  Moon,
  Package,
  Search,
  Settings,
  ShoppingBasket,
  Star,
  Sun,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { useT } from '@/i18n';
import { logout } from '@/lib/logout';
import { NEXT, useTheme } from '@/lib/theme';
import { cn } from '@/lib/utils';
import { usePendingRatings } from '@/pages/Rate';
import { DisplaySheet } from './DisplaySheet';
import { Footer } from './Footer';
import { SearchPalette } from './SearchPalette';
import { useCooking } from './Timers';
import { Button } from './ui/button';
import { Tip } from './ui/tooltip';
import { useSending } from './useSending';

const NAV = [
  { to: '/', key: 'nav.week', icon: CalendarDays },
  { to: '/courses', key: 'nav.shopping', icon: ShoppingBasket },
  { to: '/produits', key: 'nav.products', icon: Package },
  { to: '/analyse', key: 'nav.analysis', icon: ChartColumn },
  { to: '/recettes', key: 'nav.recipes', icon: BookOpen },
  { to: '/cuisine', key: 'nav.kitchen', icon: CookingPot },
  { to: '/noter', key: 'nav.rate', icon: Star },
  { to: '/administration', key: 'nav.admin', icon: Settings },
] as const;

const SHORTCUT = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘K' : 'Ctrl+K';

/** A ghost button on the espresso menu bar. */
const ON_BAR =
  'text-bar-foreground hover:bg-white/10 hover:text-bar-active active:bg-white/15 [&_svg]:text-bar-icon';

export function Layout() {
  const t = useT();
  const qc = useQueryClient();
  const cooking = useCooking(); // the dish takes the whole page, under the menu
  useSending(); // « none is left », said while cooking
  const [searching, setSearching] = useState(false);
  const [choosing, setChoosing] = useState(false);
  const toRate = usePendingRatings().data?.length ?? 0; // R-RATE-01: meals waiting for their rating
  useEffect(() => {
    // R-SEARCH-03: Cmd+K (Ctrl+K elsewhere) opens or closes the search, from any page.
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearching((s) => !s);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  return (
    <div className="flex min-h-screen flex-col">
      <header className="sticky top-0 z-40 border-b border-bar-border bg-bar print:hidden">
        <div className="mx-auto grid h-14 max-w-[1440px] grid-cols-[1fr_auto_1fr] items-center gap-4 px-6 max-lg:gap-1 pointer-coarse:h-16 pointer-coarse:px-4 max-md:px-2">
          <Link
            to="/"
            className="flex items-center gap-2 justify-self-start text-[17px] font-bold tracking-[-0.02em] text-bar-active"
          >
            <img src="/icon.svg" alt="" className="size-8 rounded-lg" />
            <span className="max-xl:sr-only">Itadaki</span>
          </Link>
          <nav className="flex items-center gap-1 max-lg:gap-0">
            {NAV.map((n) => (
              <Link
                key={n.to}
                to={n.to}
                className={cn(
                  'inline-flex h-9 items-center gap-1.5 rounded-xl px-3 text-sm font-medium whitespace-nowrap text-bar-foreground hover:bg-white/10 hover:text-bar-active max-xl:px-2 max-lg:px-1.5 pointer-coarse:h-11',
                  n.to === '/analyse' && 'max-lg:hidden', // no room on a phone or a tablet: in the footer there
                )}
                activeProps={{ className: 'text-bar-active! font-bold' }}
                activeOptions={{ exact: n.to === '/' }}
              >
                {({ isActive }) => (
                  <>
                    <n.icon
                      className={cn('size-4', isActive ? 'text-bar-active-icon' : 'text-bar-icon')}
                      aria-hidden="true"
                    />
                    {/* The yellow line marks the active tab: as wide as the text, with a space. */}
                    <span
                      className={cn(
                        'max-md:sr-only',
                        isActive && 'underline decoration-bar-accent decoration-[3px] underline-offset-[6px]',
                      )}
                    >
                      {t(n.key)}
                    </span>
                    {n.to === '/noter' && toRate > 0 && (
                      <span
                        className="rounded-full bg-primary px-1.5 text-2xs font-semibold text-primary-foreground tabular"
                        data-testid="to-rate"
                      >
                        {toRate}
                      </span>
                    )}
                  </>
                )}
              </Link>
            ))}
          </nav>
          <div className="flex items-center gap-1 justify-self-end max-lg:gap-0">
            <Tip title={t('search.title')} label={t('tip.search', { keys: SHORTCUT })}>
              <Button
                variant="ghost"
                size="icon"
                className={ON_BAR}
                aria-label={t('search.title')}
                onClick={() => setSearching(true)}
              >
                <Search />
              </Button>
            </Tip>
            <ThemeToggle />
            {/* No room on a phone or a tablet: in the footer there. */}
            <Tip title={t('display.title')} label={t('tip.display')}>
              <Button
                variant="ghost"
                size="icon"
                className={cn(ON_BAR, 'max-lg:hidden')}
                aria-label={t('display.title')}
                onClick={() => setChoosing(true)}
              >
                <MonitorSmartphone />
              </Button>
            </Tip>
            <Tip title={t('nav.logout')}>
              <Button
                variant="ghost"
                size="icon"
                className={ON_BAR}
                aria-label={t('nav.logout')}
                onClick={() => logout(qc)}
              >
                <LogOut />
              </Button>
            </Tip>
          </div>
        </div>
      </header>
      <main
        className={cn('mx-auto w-full flex-1', !cooking && 'max-w-[1440px] px-6 py-6 pointer-coarse:px-4')}
      >
        <Outlet />
      </main>
      {!cooking && <Footer onDisplay={() => setChoosing(true)} />}
      {choosing && <DisplaySheet onClose={() => setChoosing(false)} />}
      <SearchPalette open={searching} onClose={() => setSearching(false)} />
    </div>
  );
}

const ICON = { auto: Contrast, light: Sun, dark: Moon };

/** One click: the next one. */
function ThemeToggle() {
  const t = useT();
  const [theme, setTheme] = useTheme();
  const Icon = ICON[theme];
  return (
    <Tip
      title={t('nav.theme', { current: t(`theme.${theme}`) })}
      label={t('tip.theme', { next: t(`theme.${NEXT[theme]}`) })}
    >
      <Button
        variant="ghost"
        size="icon"
        className={ON_BAR}
        aria-label={t('nav.theme', { current: t(`theme.${theme}`) })}
        onClick={() => setTheme(NEXT[theme])}
      >
        <Icon />
      </Button>
    </Tip>
  );
}
