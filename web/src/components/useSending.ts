import { useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useEffect, useRef } from 'react';
import { errorText, useLang, useT } from '@/i18n';
import { ApiError, api, type Idea, type Recipe, type ShoppingList } from '@/lib/api';
import { fetchPicture, shrink } from '@/lib/image';
import { keep } from '@/lib/kept';
import { type Handlers, startQueue } from '@/lib/queue';
import { readPhoto } from '@/pages/pocket/read';
import { useToast } from './ui/toast';

/** Follows the queue of this device: what the server answers goes on the screen, and what it refuses is said. */
export function useSending() {
  const t = useT();
  const lang = useLang();
  const toast = useToast();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const handlers = useRef<Handlers>(null);
  const added = (r: Recipe) => {
    qc.invalidateQueries({ queryKey: ['recipes'] });
    qc.invalidateQueries({ queryKey: ['ideas'] });
    toast(t('add.recipeRead', { name: r.name }), {
      action: { label: t('common.see'), run: () => navigate({ to: '/cuisine', search: { recipe: r.id } }) },
    });
  };
  handlers.current = {
    done: (op, result) => {
      const { tag } = op;
      if (tag.kind === 'bought' || tag.kind === 'received' || tag.kind === 'line') {
        qc.cancelQueries({ queryKey: ['shopping', tag.week] }); // read before this change
        qc.setQueryData(['shopping', tag.week], result as ShoppingList);
        keep(`/weeks/${tag.week}/shopping`, result);
      } else if (tag.kind === 'next') qc.invalidateQueries({ queryKey: ['shopping'] });
      else if (tag.kind === 'idea') qc.invalidateQueries({ queryKey: ['ideas'] });
      else if (tag.kind === 'photo') {
        qc.invalidateQueries({ queryKey: ['ideas'] });
        readPhoto(result as Idea);
      } else {
        const r = result as Recipe & { image_url?: string };
        added(r);
        if (r.image_url)
          fetchPicture(r.image_url)
            .then(shrink)
            .then((b) => api.put(`/recipes/${r.id}/photo`, b))
            .then(() => qc.invalidateQueries({ queryKey: ['recipes'] }))
            .catch((e) => console.warn('picture of the page not kept', e));
      }
    },
    failed: (op, error) => {
      const { tag } = op;
      if (tag.kind === 'bought' || tag.kind === 'received') {
        // The line is gone from the list meanwhile: the list says it.
        qc.invalidateQueries({ queryKey: ['shopping', tag.week] });
        if (error instanceof ApiError && error.status === 404) return;
      }
      const why = errorText(lang, error);
      toast(
        tag.kind === 'recipe'
          ? t('add.photoKept', { name: tag.name, why })
          : t('add.refused', { name: 'name' in tag ? tag.name : t('nav.shopping'), why }),
        { tone: 'error' },
      );
    },
    unsure: (op) => {
      qc.invalidateQueries({ queryKey: ['recipes'] });
      qc.invalidateQueries({ queryKey: ['ideas'] });
      toast(t('add.unsure', { name: 'name' in op.tag ? op.tag.name : '' }), { tone: 'info' });
    },
  };
  useEffect(() => {
    startQueue({
      done: (op, r) => handlers.current?.done(op, r),
      failed: (op, e) => handlers.current?.failed(op, e),
      unsure: (op) => handlers.current?.unsure(op),
    });
  }, []);
}
