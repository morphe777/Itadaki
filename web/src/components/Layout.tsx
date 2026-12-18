import { useQueryClient } from '@tanstack/react-query';
import { Link, Outlet } from '@tanstack/react-router';
import { BookOpen, CalendarDays, LogOut, Moon, Settings, ShoppingBasket, Sun, SunMoon } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useT } from '@/i18n';
import { api } from '@/lib/api';
import { Footer } from './Footer';
import { Button } from './ui/button';

const NAV = [
  { to: '/', key: 'nav.week', icon: CalendarDays },
  { to: '/courses', key: 'nav.shopping', icon: ShoppingBasket },
  { to: '/recettes', key: 'nav.recipes', icon: BookOpen },
  { to: '/administration', key: 'nav.admin', icon: Settings },
] as const;

export function Layout() {
  const t = useT();
  const qc = useQueryClient();
  const logout = async () => {
    await api.post('/auth/logout');
    await qc.invalidateQueries();
  };
  return (
    <div className="flex min-h-screen flex-col">
      <header className="sticky top-0 z-40 border-b border-primary-border/40 bg-band/90 backdrop-blur print:hidden">
        <div className="mx-auto grid h-14 max-w-[1440px] grid-cols-[1fr_auto_1fr] items-center gap-4 px-6 pointer-coarse:h-16 pointer-coarse:px-4">
          <Link
            to="/"
            className="flex items-center gap-2 justify-self-start text-[17px] font-bold tracking-[-0.02em] text-foreground"
          >
            <img src="/icon.svg" alt="" className="size-8 rounded-lg" />
            Itadaki
          </Link>
          <nav className="flex items-center gap-1">
            {NAV.map((n) => (
              <Link
                key={n.to}
                to={n.to}
                className="relative inline-flex h-9 items-center gap-1.5 rounded-md px-3 text-sm font-medium whitespace-nowrap text-muted hover:bg-primary-soft/50 hover:text-foreground pointer-coarse:h-11"
                activeProps={{
                  className:
                    'text-primary! after:absolute after:inset-x-3 after:-bottom-[10px] after:h-0.5 after:rounded-full after:bg-primary pointer-coarse:after:-bottom-[10px]',
                }}
                activeOptions={{ exact: n.to === '/' }}
              >
                <n.icon className="size-4" aria-hidden="true" />
                <span className="max-md:sr-only">{t(n.key)}</span>
              </Link>
            ))}
          </nav>
          <div className="flex items-center gap-1 justify-self-end">
            <ThemeToggle />
            <Button variant="ghost" size="sm" onClick={logout} title={t('nav.logout')}>
              <LogOut />
              <span className="max-lg:sr-only">{t('nav.logout')}</span>
            </Button>
          </div>
        </div>
      </header>
      <main className="mx-auto w-full max-w-[1440px] flex-1 px-6 py-6 pointer-coarse:px-4">
        <Outlet />
      </main>
      <Footer loggedIn />
    </div>
  );
}

type Theme = 'auto' | 'light' | 'dark';
const NEXT: Record<Theme, Theme> = { auto: 'light', light: 'dark', dark: 'auto' };
const ICON = { auto: SunMoon, light: Sun, dark: Moon };
const night = window.matchMedia('(prefers-color-scheme: dark)');

function applyTheme(theme: Theme) {
  const dark = theme === 'dark' || (theme === 'auto' && night.matches);
  if (dark) document.documentElement.dataset.theme = 'dark';
  else delete document.documentElement.dataset.theme;
}

/** Auto (follows the device, even when it changes), day or night. One click: the next one. Kept on this device. */
function ThemeToggle() {
  const t = useT();
  const [theme, setTheme] = useState<Theme>(() => {
    const saved = localStorage.getItem('theme');
    return saved === 'light' || saved === 'dark' ? saved : 'auto';
  });
  useEffect(() => {
    applyTheme(theme);
    if (theme !== 'auto') return;
    const follow = () => applyTheme('auto');
    night.addEventListener('change', follow);
    return () => night.removeEventListener('change', follow);
  }, [theme]);
  const Icon = ICON[theme];
  const label = t('nav.theme', { current: t(`theme.${theme}`), next: t(`theme.${NEXT[theme]}`) });
  return (
    <Button
      variant="ghost"
      size="icon-sm"
      className="size-8"
      aria-label={label}
      title={label}
      onClick={() => {
        const next = NEXT[theme];
        if (next === 'auto') localStorage.removeItem('theme');
        else localStorage.setItem('theme', next);
        setTheme(next);
      }}
    >
      <Icon />
    </Button>
  );
}
