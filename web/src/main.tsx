import { MutationCache, QueryCache, QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { createRootRoute, createRoute, createRouter, RouterProvider } from '@tanstack/react-router';
import { type ComponentType, StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { Layout } from './components/Layout';
import { PocketLayout } from './components/PocketLayout';
import { TimerLayer } from './components/Timers';
import { ConfirmProvider } from './components/ui/confirm';
import { ToastProvider } from './components/ui/toast';
import { TooltipProvider } from './components/ui/tooltip';
import { LangContext } from './i18n';
import { ApiError, api, type Meta } from './lib/api';
import { type Display, useDisplay } from './lib/display';
import { AdminPage } from './pages/Admin';
import { AnalysisPage, type AnalysisSearch } from './pages/Analysis';
import { AuthPage } from './pages/Auth';
import { KitchenPage, type KitchenSearch } from './pages/Kitchen';
import { ProductsPage, type ProductsSearch } from './pages/Products';
import { KitchenShopping } from './pages/pocket/KitchenShopping';
import { PhoneWeek } from './pages/pocket/PhoneWeek';
import { ReadingPage } from './pages/pocket/Reading';
import { StorePage } from './pages/pocket/Store';
import { TodayPage } from './pages/pocket/Today';
import { RatePage } from './pages/Rate';
import { RecipesPage } from './pages/Recipes';
import { ShoppingPage } from './pages/Shopping';
import { WeekPage } from './pages/Week';
import '@fontsource/bricolage-grotesque/700.css';
import '@fontsource/bricolage-grotesque/800.css';
import 'flag-icons/css/flag-icons.min.css';
import './styles.css';

/** R-VIEW-01: the page of an address on this device; the one of « Complet » when its display has none of its own. */
function Shown({ full, ...own }: { full: ComponentType } & Partial<Record<Display, ComponentType>>) {
  const Page = { full, ...own }[useDisplay()] ?? full;
  return <Page />;
}

const whole = (x: unknown, max: number) =>
  Number.isInteger(x) && (x as number) >= 1 && (x as number) <= max ? (x as number) : undefined;

const rootRoute = createRootRoute({
  component: () => (
    <>
      <Shown full={Layout} phone={PocketLayout} kitchen={PocketLayout} />
      <TimerLayer />
    </>
  ),
});
const weekRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/',
  validateSearch: (s: Record<string, unknown>): { start?: string } =>
    typeof s.start === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s.start) ? { start: s.start } : {},
  component: () => <Shown full={WeekPage} phone={PhoneWeek} kitchen={TodayPage} />,
});
const shoppingRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/courses',
  validateSearch: (s: Record<string, unknown>): { start?: string } =>
    typeof s.start === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s.start) ? { start: s.start } : {},
  component: () => <Shown full={ShoppingPage} phone={StorePage} kitchen={KitchenShopping} />,
});
const productsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/produits',
  validateSearch: (s: Record<string, unknown>): ProductsSearch => ({
    tab: s.tab === 'review' || s.tab === 'ingredients' || s.tab === 'audit' ? s.tab : undefined,
  }),
  component: ProductsPage,
});
const analysisRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/analyse',
  // R-INV-03: an invoice opens on its lines.
  validateSearch: (s: Record<string, unknown>): AnalysisSearch => ({
    tab: s.tab === 'products' || s.tab === 'invoices' ? s.tab : undefined,
    invoice: typeof s.invoice === 'number' ? s.invoice : undefined,
  }),
  component: AnalysisPage,
});
const recipesRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/recettes',
  // R-SEARCH-03: the search opens a tab and, when given, a recipe or a component.
  validateSearch: (
    s: Record<string, unknown>,
  ): { tab?: 'recipes' | 'discoveries' | 'plates' | 'ideas' | 'components'; open?: number } => ({
    tab:
      s.tab === 'discoveries' || s.tab === 'plates' || s.tab === 'ideas' || s.tab === 'components'
        ? s.tab
        : undefined,
    open: typeof s.open === 'number' ? s.open : undefined,
  }),
  component: () => <Shown full={RecipesPage} phone={ReadingPage} kitchen={ReadingPage} />,
});
const kitchenRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/cuisine',
  // R-COOK-01: a meal of a week, or a recipe; nothing = the meals of the week.
  validateSearch: (s: Record<string, unknown>): KitchenSearch => ({
    week: typeof s.week === 'number' ? s.week : undefined,
    slot: typeof s.slot === 'number' ? s.slot : undefined,
    recipe: typeof s.recipe === 'number' ? s.recipe : undefined,
    guests: whole(s.guests, 20),
    step: whole(s.step, 200),
  }),
  component: KitchenPage,
});
const rateRoute = createRoute({ getParentRoute: () => rootRoute, path: '/noter', component: RatePage });
const adminRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/administration',
  component: AdminPage,
});

const router = createRouter({
  routeTree: rootRoute.addChildren([
    weekRoute,
    shoppingRoute,
    productsRoute,
    analysisRoute,
    recipesRoute,
    kitchenRoute,
    rateRoute,
    adminRoute,
  ]),
});

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}

// Session expired: any 401 sends back to the login page.
const onError = (error: Error) => {
  if (error instanceof ApiError && error.status === 401)
    queryClient.invalidateQueries({ queryKey: ['auth'] });
};
const queryClient: QueryClient = new QueryClient({
  queryCache: new QueryCache({ onError }),
  mutationCache: new MutationCache({ onError }),
  // R-OFF-01: always asked, even when the browser says there is no network: the service worker may answer.
  defaultOptions: {
    queries: { retry: false, staleTime: 10_000, networkMode: 'always', refetchOnReconnect: true },
    mutations: { networkMode: 'always' },
  },
});

function App() {
  const state = useQuery({
    queryKey: ['auth'],
    queryFn: () => api.get<{ has_password: boolean; logged_in: boolean }>('/auth/state'),
  });
  const meta = useQuery({ queryKey: ['meta'], queryFn: () => api.get<Meta>('/meta') });
  const lang = meta.data?.language ?? 'fr';
  if (!state.data) return null;
  return (
    <LangContext.Provider value={lang}>
      <TooltipProvider delayDuration={300}>
        <ToastProvider>
          <ConfirmProvider>
            {state.data.logged_in ? (
              <RouterProvider router={router} />
            ) : (
              <AuthPage hasPassword={state.data.has_password} />
            )}
          </ConfirmProvider>
        </ToastProvider>
      </TooltipProvider>
    </LangContext.Provider>
  );
}

createRoot(document.getElementById('root') as HTMLElement).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <App />
    </QueryClientProvider>
  </StrictMode>,
);

// R-PUSH-01, R-OFF-01: the service worker shows the notifications, and opens the app without network.
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js').catch((e) => console.warn('service worker not registered', e));
}
