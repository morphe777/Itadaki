import { useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { BookOpen, CalendarDays, Lightbulb, Puzzle, Search, ShoppingBasket } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useLang, useT } from '@/i18n';
import { api } from '@/lib/api';
import { cn, parseIsoDate } from '@/lib/utils';
import { Flag } from './Flag';
import { Thumb } from './RecipePhoto';

interface Hit {
  id: number | string;
  title: string;
  detail: string;
  country?: string;
  photo?: string;
}
type Group = 'recipes' | 'components' | 'ideas' | 'weeks' | 'shopping';
type Results = Record<Group, Hit[]>;

/** One block per domain, in this order (R-SEARCH-03). */
const GROUPS: { key: Group; icon: typeof BookOpen }[] = [
  { key: 'recipes', icon: BookOpen },
  { key: 'components', icon: Puzzle },
  { key: 'ideas', icon: Lightbulb },
  { key: 'weeks', icon: CalendarDays },
  { key: 'shopping', icon: ShoppingBasket },
];

/** R-SEARCH-03: Cmd+K (Ctrl+K) or the magnifier of the top bar. Searches while typing; arrows choose, Enter
 * opens, Escape closes. */
export function SearchPalette({ open, onClose }: { open: boolean; onClose: () => void }) {
  const t = useT();
  const lang = useLang();
  const navigate = useNavigate();
  const [q, setQ] = useState('');
  const [debounced, setDebounced] = useState('');
  const [cursor, setCursor] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(q.trim()), 150);
    return () => clearTimeout(timer);
  }, [q]);
  useEffect(() => {
    if (open) {
      setQ('');
      setCursor(0);
      setTimeout(() => input.current?.focus(), 0);
    }
  }, [open]);
  const res = useQuery({
    queryKey: ['search', debounced],
    queryFn: () => api.get<Results>(`/search?q=${encodeURIComponent(debounced)}`),
    enabled: open && debounced.length > 0,
  });
  const flat = GROUPS.flatMap((g) => (res.data?.[g.key] ?? []).map((hit) => ({ ...hit, group: g.key })));
  const weekLabel = (iso: string) =>
    t('search.weekOf', {
      date: parseIsoDate(iso).toLocaleDateString(lang === 'en' ? 'en-GB' : 'fr-FR', {
        day: 'numeric',
        month: 'long',
        year: 'numeric',
      }),
    });

  const go = (hit: (typeof flat)[number]) => {
    onClose();
    const id = String(hit.id);
    if (hit.group === 'recipes') navigate({ to: '/recettes', search: { open: Number(id) } });
    else if (hit.group === 'components')
      navigate({ to: '/recettes', search: { tab: 'components', open: Number(id) } });
    else if (hit.group === 'ideas') navigate({ to: '/recettes', search: { tab: 'ideas' } });
    else if (hit.group === 'weeks') navigate({ to: '/', search: { start: id } });
    else navigate({ to: '/courses', search: { start: id } });
  };

  if (!open) return null;
  let index = -1;
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center pt-[10vh] print:hidden">
      <button
        type="button"
        tabIndex={-1}
        aria-label={t('common.close')}
        className="absolute inset-0 bg-[rgb(59_42_26/0.35)] backdrop-blur-[2px]"
        onClick={onClose}
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t('search.title')}
        className="relative flex max-h-[70vh] w-[min(640px,calc(100vw-24px))] flex-col overflow-hidden rounded-xl border border-border bg-surface-raised shadow-lg"
      >
        <div className="flex items-center gap-3 border-b border-border px-4">
          <Search className="size-5 shrink-0 text-subtle" aria-hidden="true" />
          <input
            ref={input}
            value={q}
            aria-label={t('search.title')}
            placeholder={t('search.placeholder')}
            className="h-14 w-full bg-transparent text-[17px] outline-none placeholder:text-subtle"
            // Inline on purpose: the global focus ring (unlayered CSS) wins over utilities; the box itself shows focus.
            style={{ boxShadow: 'none' }}
            onChange={(e) => {
              setQ(e.target.value);
              setCursor(0);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Escape') onClose();
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                setCursor((c) => Math.min(c + 1, flat.length - 1));
              }
              if (e.key === 'ArrowUp') {
                e.preventDefault();
                setCursor((c) => Math.max(c - 1, 0));
              }
              if (e.key === 'Enter' && flat[cursor]) go(flat[cursor]);
            }}
          />
          <kbd className="hidden shrink-0 rounded border border-border px-1.5 text-2xs text-subtle sm:block">
            {t('search.esc')}
          </kbd>
        </div>
        <div className="overflow-y-auto">
          {!debounced && <p className="px-5 py-6 text-sm text-subtle">{t('search.hint')}</p>}
          {debounced && res.data && flat.length === 0 && (
            <p className="px-5 py-6 text-sm text-subtle">{t('search.none', { q: debounced })}</p>
          )}
          {GROUPS.map((g) => {
            const hits = res.data?.[g.key] ?? [];
            if (!hits.length) return null;
            return (
              <section key={g.key} className="border-t border-border py-2 first:border-t-0">
                <h3 className="flex items-center gap-2 px-5 py-1 text-2xs font-semibold tracking-[0.08em] text-muted uppercase">
                  <g.icon className="size-3.5 text-primary" aria-hidden="true" />
                  {t(`search.group.${g.key}`)}
                  <span className="rounded-full bg-surface-sunken px-1.5 tracking-normal">{hits.length}</span>
                </h3>
                {hits.map((hit) => {
                  index++;
                  const i = index;
                  const week = g.key === 'weeks' || g.key === 'shopping';
                  return (
                    <button
                      key={`${g.key}-${hit.id}`}
                      type="button"
                      onMouseEnter={() => setCursor(i)}
                      onClick={() => go(flat[i])}
                      className={cn(
                        'flex min-h-11 w-full items-center gap-3 px-5 py-1.5 text-left',
                        cursor === i && 'bg-primary-softer shadow-[inset_3px_0_0_var(--color-primary)]',
                      )}
                    >
                      {g.key === 'recipes' && (
                        <Thumb url={hit.photo ? `/api/photos/${hit.photo}` : ''} className="size-8" />
                      )}
                      <span className="flex min-w-0 flex-col">
                        <span className="flex items-center gap-1.5 text-[15px]">
                          {hit.country && <Flag code={hit.country} />}
                          <span className="truncate">{week ? weekLabel(hit.title) : hit.title}</span>
                        </span>
                        {hit.detail && <span className="truncate text-xs text-muted">{hit.detail}</span>}
                      </span>
                    </button>
                  );
                })}
              </section>
            );
          })}
        </div>
      </div>
    </div>
  );
}
