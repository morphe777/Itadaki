import { useQueryClient } from '@tanstack/react-query';
import { Link, Outlet } from '@tanstack/react-router';
import { useT } from '@/i18n';
import { api } from '@/lib/api';
import { Footer } from './Footer';
import { Button } from './ui/button';

const NAV = [
  { to: '/', key: 'nav.week' },
  { to: '/courses', key: 'nav.shopping' },
  { to: '/recettes', key: 'nav.recipes' },
  { to: '/administration', key: 'nav.admin' },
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
      <header className="flex flex-wrap items-center gap-4 border-b border-border bg-surface px-4 py-2 print:hidden">
        <Link to="/" className="flex items-center gap-2 font-semibold text-primary">
          <img src="/icon.svg" alt="" className="size-8" />
          Itadaki
        </Link>
        <nav className="flex flex-wrap gap-1">
          {NAV.map((n) => (
            <Link
              key={n.to}
              to={n.to}
              className="rounded-md px-3 py-2 text-sm hover:bg-primary-soft"
              activeProps={{ className: 'bg-primary-soft font-semibold text-primary' }}
              activeOptions={{ exact: n.to === '/' }}
            >
              {t(n.key)}
            </Link>
          ))}
        </nav>
        <Button variant="ghost" size="sm" className="ml-auto" onClick={logout}>
          {t('nav.logout')}
        </Button>
      </header>
      <main className="flex-1 px-4 py-4">
        <Outlet />
      </main>
      <Footer loggedIn />
    </div>
  );
}
