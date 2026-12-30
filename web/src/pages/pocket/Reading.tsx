import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, Navigate, useSearch } from '@tanstack/react-router';
import { BookOpen, ChevronRight, Lightbulb, Loader2, Sparkles, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { Thumb } from '@/components/RecipePhoto';
import { Segments } from '@/components/Segments';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/card';
import { deleteAsk, useConfirm } from '@/components/ui/confirm';
import { PageTitle } from '@/components/ui/heading';
import { Input } from '@/components/ui/input';
import { useToast } from '@/components/ui/toast';
import { errorText, useLang, useT } from '@/i18n';
import { api, type Idea } from '@/lib/api';
import { useDisplay } from '@/lib/display';
import { useQueue } from '@/lib/queue';
import { cn, found } from '@/lib/utils';
import { RecipesPage } from '../Recipes';
import { useRecipes } from '../recipes/DishList';
import { readPhoto } from './read';

type Tab = 'recipes' | 'discoveries' | 'ideas';

/** « Itinérant » and « Cuisine »: the recipes to be read. They are written and corrected on « Complet ». */
export function ReadingPage() {
  const search = useSearch({ strict: false }) as { tab?: string; open?: number };
  // R-VIEW-01: the address of a page that has no place here still opens it.
  if (search.tab === 'components' || search.tab === 'plates') return <RecipesPage />;
  if (search.open) return <Navigate to="/cuisine" search={{ recipe: search.open }} replace />;
  return <Shelves key={search.tab} first={(search.tab as Tab | undefined) ?? 'recipes'} />;
}

function Shelves({ first }: { first: Tab }) {
  const t = useT();
  const kitchen = useDisplay() === 'kitchen';
  const [tab, setTab] = useState<Tab>(first);
  const [q, setQ] = useState('');
  return (
    <div className="flex flex-col gap-3">
      <PageTitle
        className={cn('pr-14', kitchen ? 'text-[42px] leading-[52px]' : 'text-[30px] leading-[48px]')}
      >
        {t('nav.recipes')}
      </PageTitle>
      <div className={cn('flex flex-col gap-3', kitchen && 'md:flex-row')}>
        <Segments
          className={kitchen ? 'md:flex-1' : ''}
          label={t('nav.recipes')}
          value={tab}
          onChange={setTab}
          options={(['recipes', 'discoveries', 'ideas'] as const).map((key) => ({
            key,
            label: t(`recipes.tab.${key}`),
          }))}
        />
        <Input
          type="search"
          className={cn('h-[48px]! rounded-[14px]', kitchen && 'md:flex-1')}
          aria-label={t('recipes.search')}
          placeholder={t('recipes.search')}
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
      </div>
      {tab === 'ideas' ? <Ideas q={q} /> : <Dishes q={q} discoveries={tab === 'discoveries'} />}
    </div>
  );
}

function Dishes({ q, discoveries }: { q: string; discoveries: boolean }) {
  const t = useT();
  const kitchen = useDisplay() === 'kitchen';
  // Read once and searched here: it goes on without network.
  const all = useRecipes('');
  const rows = all
    .filter((r) => (discoveries ? r.status === 'discovery' : r.status === 'again' || r.status === 'improve'))
    .filter((r) => found(q, [r.name, ...r.tags, ...r.ingredients.map((i) => i.name)].join(' ')))
    .sort((a, b) => a.name.localeCompare(b.name));
  if (!rows.length)
    return (
      <EmptyState icon={<BookOpen />}>
        {t(q.trim() ? 'recipes.noResult' : 'recipes.emptyBase', { q: q.trim() })}
      </EmptyState>
    );
  return (
    <ul className={kitchen ? 'grid grid-cols-2 gap-4 lg:grid-cols-3' : 'flex flex-col'}>
      {rows.map((r) => (
        <li key={r.id} data-testid="read-card" className={kitchen ? '' : 'border-t border-border'}>
          <Link
            to="/cuisine"
            search={{ recipe: r.id }}
            className={cn(
              'flex items-center gap-3.5',
              kitchen ? 'min-h-24 rounded-[20px] border border-border bg-surface p-3' : 'min-h-18 py-2',
            )}
          >
            <Thumb url={r.photo_url} className={cn('rounded-xl', kitchen ? 'size-20' : 'size-14')} />
            <span className="flex min-w-0 flex-1 flex-col">
              <span
                className={cn(
                  'line-clamp-2 font-semibold break-words',
                  kitchen ? 'text-[20px] leading-6' : 'text-[17px] leading-[22px]',
                )}
              >
                {r.name}
              </span>
              <span className={cn('text-muted', kitchen ? 'text-[16px]' : 'text-[14px] leading-5')}>
                {[r.minutes && t('recipes.minutes', { n: r.minutes }), r.effort && t(`effort.${r.effort}`)]
                  .filter(Boolean)
                  .join(' · ')}
              </span>
            </span>
            {!kitchen && <ChevronRight className="size-5 shrink-0 text-subtle" aria-hidden="true" />}
          </Link>
        </li>
      ))}
    </ul>
  );
}

function Ideas({ q }: { q: string }) {
  const t = useT();
  const lang = useLang();
  const toast = useToast();
  const confirm = useConfirm();
  const qc = useQueryClient();
  const waiting = useQueue();
  const ideas = useQuery({ queryKey: ['ideas'], queryFn: () => api.get<Idea[]>('/ideas') });
  const remove = useMutation({
    mutationFn: (id: number) => api.del(`/ideas/${id}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['ideas'] }),
    onError: (e: Error) => toast(errorText(lang, e), { tone: 'error' }),
  });
  const rows = (ideas.data ?? []).filter((i) => found(q, `${i.name} ${i.note}`));
  if (ideas.data && !rows.length)
    return <EmptyState icon={<Lightbulb />}>{t(q.trim() ? 'shopping.noMatch' : 'plus.noIdea')}</EmptyState>;
  return (
    <ul className="flex flex-col gap-3">
      {rows.map((i) => {
        const writing = waiting.some((o) => o.path === `/ideas/${i.id}/recipe`);
        return (
          <li
            key={i.id}
            aria-label={i.name}
            className="flex flex-col gap-2 rounded-[20px] border border-border bg-surface p-3.5"
          >
            <div className="flex items-start gap-3.5">
              {i.photo_url && (
                <a
                  href={i.photo_url}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label={t('plus.seePhoto')}
                >
                  <Thumb url={i.photo_url} className="size-20 rounded-xl" />
                </a>
              )}
              <div className="min-w-0 flex-1">
                <h2 className="text-[17px] leading-6 font-semibold break-words">{i.name}</h2>
                {i.note && <p className="text-[15px] leading-5 text-muted">{i.note}</p>}
              </div>
            </div>
            <div className="flex items-center gap-2">
              {i.recipe_id ? (
                <Link
                  to="/cuisine"
                  search={{ recipe: i.recipe_id }}
                  className="inline-flex h-[44px] items-center gap-1.5 rounded-xl border border-border-strong px-4 text-[15px] font-medium"
                >
                  <BookOpen className="size-4" aria-hidden="true" />
                  {t('meal.recipe')}
                </Link>
              ) : (
                <Button disabled={writing} onClick={() => readPhoto(i)}>
                  {writing ? <Loader2 className="animate-spin" /> : <Sparkles />}
                  {t(writing ? 'ideas.writing' : 'ideas.toRecipe')}
                </Button>
              )}
              <Button
                variant="danger-ghost"
                className="ml-auto size-[44px]! px-0!"
                aria-label={`${t('common.delete')} ${i.name}`}
                onClick={async () => {
                  if (await confirm(deleteAsk(t, t('ideas.confirmDelete', { name: i.name }))))
                    remove.mutate(i.id);
                }}
              >
                <Trash2 />
              </Button>
            </div>
          </li>
        );
      })}
    </ul>
  );
}
