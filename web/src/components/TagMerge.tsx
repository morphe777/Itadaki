import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Merge, Search } from 'lucide-react';
import { useState } from 'react';
import { errorText, useLang, useT } from '@/i18n';
import { api, type TagUse } from '@/lib/api';
import { Button } from './ui/button';
import { useToast } from './ui/toast';

/** R-TAG-02: the tags that look alike, found on request; one name is kept for each group, after seeing what changes. */
export function TagMerge() {
  const t = useT();
  const lang = useLang();
  const toast = useToast();
  const qc = useQueryClient();
  const [kept, setKept] = useState<Record<string, string>>({});
  const onError = (e: Error) => toast(errorText(lang, e), { tone: 'error' });
  const search = useMutation({ mutationFn: () => api.get<TagUse[][]>('/tags/alike'), onError });
  const merge = useMutation({
    mutationFn: ({ tags, keep }: { tags: string[]; keep: string }) =>
      api.post<{ changed: number }>('/tags/merge', { tags, keep }),
    onSuccess: ({ changed }, { keep }) => {
      toast(t('tags.merged', { n: changed, tag: keep }));
      for (const key of ['tags', 'recipes', 'components', 'plates', 'discoveries'])
        qc.invalidateQueries({ queryKey: [key] });
      search.mutate();
    },
    onError,
  });
  return (
    <div className="flex flex-col gap-3">
      <Button className="self-start" disabled={search.isPending} onClick={() => search.mutate()}>
        <Search />
        {t('tags.search')}
      </Button>
      {search.data?.length === 0 && (
        <p role="status" className="text-sm text-muted">
          {t('tags.none')}
        </p>
      )}
      {search.data?.map((group) => {
        const id = group
          .map((x) => x.name)
          .sort()
          .join('|');
        const keep = kept[id] ?? group[0].name;
        const gone = group.filter((x) => x.name !== keep);
        const touched = [...new Set(gone.flatMap((x) => [...x.recipes, ...x.components]))];
        return (
          <fieldset
            key={id}
            data-testid="tag-group"
            className="flex flex-col gap-2 rounded-xl border border-border bg-surface-sunken/40 p-3"
          >
            <legend className="sr-only">{t('tags.keep')}</legend>
            <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
              <span aria-hidden="true" className="text-sm font-medium text-muted">
                {t('tags.keep')}
              </span>
              {group.map((x) => (
                <label key={x.name} className="flex cursor-pointer items-center gap-1.5 text-sm">
                  <input
                    type="radio"
                    name={id}
                    className="size-4 accent-primary pointer-coarse:size-5"
                    checked={x.name === keep}
                    onChange={() => setKept({ ...kept, [id]: x.name })}
                  />
                  {x.name}
                  <span className="text-xs text-muted tabular">
                    ({x.recipes.length + x.components.length})
                  </span>
                </label>
              ))}
              <Button
                size="sm"
                variant="primary"
                className="ml-auto"
                disabled={merge.isPending}
                onClick={() => merge.mutate({ tags: gone.map((x) => x.name), keep })}
              >
                <Merge />
                {t('tags.merge')}
              </Button>
            </div>
            <p className="text-xs text-muted">
              {t('tags.touched', { n: touched.length, dishes: touched.join(', ') })}
            </p>
          </fieldset>
        );
      })}
    </div>
  );
}
