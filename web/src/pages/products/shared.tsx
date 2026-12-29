import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import { useToast } from '@/components/ui/toast';
import { errorText, useLang, useT } from '@/i18n';
import {
  type Audit,
  api,
  type Grade,
  type Home,
  type IngredientLinks,
  type PerUnit,
  type Product,
  type ProductRunState,
  type Store,
} from '@/lib/api';
import { useConfig } from '@/lib/hooks';
import { cn, formatQty } from '@/lib/utils';

export const PRODUCTS = ['products'];
export const useProducts = () =>
  useQuery({ queryKey: [...PRODUCTS, 'list'], queryFn: () => api.get<Product[]>('/products') });
export const useIngredients = () =>
  useQuery({
    queryKey: [...PRODUCTS, 'ingredients'],
    queryFn: () => api.get<IngredientLinks[]>('/ingredients'),
  });
export const useAudits = () =>
  useQuery({ queryKey: [...PRODUCTS, 'audits'], queryFn: () => api.get<Audit[]>('/products/audits') });

/** The run going on, asked again while it lasts; the lists are read again when it ends. */
export function useProductRun() {
  const qc = useQueryClient();
  const state = useQuery({
    queryKey: ['product-run'],
    queryFn: () => api.get<ProductRunState>('/products/run'),
    refetchInterval: (q) => (q.state.data?.run?.status === 'running' ? 1500 : false),
  });
  const running = state.data?.run?.status === 'running';
  const before = useRef(running);
  useEffect(() => {
    if (before.current && !running) {
      qc.invalidateQueries({ queryKey: PRODUCTS });
      qc.invalidateQueries({ queryKey: ['shopping'] });
    }
    before.current = running;
  }, [running, qc]);
  return { ...state.data, running };
}

export function useStores(): Store[] {
  return (useConfig().data?.stores ?? []).filter((s) => s.enabled);
}

export function useMoney() {
  const lang = useLang();
  return (v: number) => v.toLocaleString(lang, { style: 'currency', currency: 'EUR' });
}

export function usePerUnit() {
  const money = useMoney();
  return (p: PerUnit | null) => (p ? `${money(p.price)}/${p.unit}` : '');
}

export function pack(p: { amount: number | null; amount_unit: string }): string {
  return p.amount ? `${formatQty(p.amount)} ${p.amount_unit}` : '';
}

const TONES: Record<Grade, string> = {
  '': 'bg-surface-sunken text-subtle',
  a: 'bg-success text-background',
  b: 'bg-success-soft text-success ring-1 ring-success-border ring-inset',
  c: 'bg-primary-soft text-primary ring-1 ring-primary-border ring-inset',
  d: 'bg-danger-soft text-danger ring-1 ring-danger-border ring-inset',
  e: 'bg-danger text-background',
};

/** A score, A to E: the letter says it, the colour helps. */
export function GradeMark({ grade, label, className }: { grade: Grade; label: string; className?: string }) {
  const t = useT();
  return (
    <span
      role="img"
      aria-label={`${label} : ${grade ? grade.toUpperCase() : t('prod.unknown')}`}
      title={label}
      className={cn(
        'inline-flex size-6 shrink-0 items-center justify-center rounded-md text-xs font-bold',
        TONES[grade],
        className,
      )}
    >
      {grade ? grade.toUpperCase() : '–'}
    </span>
  );
}

/** Health and environment side by side, each with its name. */
export function GradePair({ health, green }: { health: Grade; green: Grade }) {
  const t = useT();
  return (
    <span className="inline-flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
      <span className="inline-flex items-center gap-1.5">
        <GradeMark grade={health} label={t('prod.health')} />
        {t('prod.health')}
      </span>
      <span className="inline-flex items-center gap-1.5">
        <GradeMark grade={green} label={t('prod.green')} />
        {t('prod.green')}
      </span>
    </span>
  );
}

/** R-LAST-05 */
export const HOMES: readonly Home[] = ['need', 'have', 'never'];
export const homeOf = (i: IngredientLinks): Home => (i.ignored ? 'never' : i.home_until ? 'have' : 'need');

/** R-LAST-05: said of one ingredient or of several. */
export function useSayHome(onDone?: (said: { names: string[]; home: Home }) => void) {
  const lang = useLang();
  const toast = useToast();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (said: { names: string[]; home: Home }) =>
      api.put<IngredientLinks[]>('/ingredients/home', said),
    onSuccess: (_, said) => {
      qc.invalidateQueries({ queryKey: PRODUCTS });
      qc.invalidateQueries({ queryKey: ['shopping'] });
      onDone?.(said);
    },
    onError: (e: Error) => toast(errorText(lang, e), { tone: 'error' }),
  });
}

/** R-CLEAN-02: the pages that prove it, by the name of their site. */
export function Sources({ urls }: { urls: string[] }) {
  return urls
    .filter((u) => /^https?:/.test(u))
    .map((u) => (
      <a
        key={u}
        href={u}
        target="_blank"
        rel="noopener noreferrer"
        className="text-xs text-primary underline"
      >
        {new URL(u).hostname.replace(/^www\./, '')}
      </a>
    ));
}
