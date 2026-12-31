import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useToast } from '@/components/ui/toast';
import { errorText, useLang, useT } from '@/i18n';
import { api, type RestockProduct, type ShoppingItem, type ShoppingList, type Week } from '@/lib/api';
import { useSayHome } from './shared';

/** What one does to the list of a week, on the computer and in the kitchen. */
export function useListActions(week: Week | undefined, start: string | undefined) {
  const t = useT();
  const lang = useLang();
  const toast = useToast();
  const qc = useQueryClient();
  const wid = week?.id;
  const onError = (e: Error) => toast(errorText(lang, e), { tone: 'error' });
  const setList = (l: ShoppingList) => qc.setQueryData(['shopping', wid], l);
  const generate = useMutation({
    mutationFn: (afresh: boolean) =>
      api.post<ShoppingList>(`/weeks/${wid}/shopping${afresh ? '?afresh=true' : ''}`),
    onSuccess: (l) => {
      setList(l);
      toast(t('shopping.generated', { count: l.items.length }));
    },
    onError,
  });
  const patch = useMutation({
    mutationFn: ({ id, data }: { id: number; data: Partial<ShoppingItem> }) =>
      api.patch<ShoppingList>(`/weeks/${wid}/shopping/items/${id}`, data),
    onSuccess: setList,
    onError,
  });
  const remove = useMutation({
    mutationFn: (id: number) => api.del<ShoppingList>(`/weeks/${wid}/shopping/items/${id}`),
    onSuccess: (l) => {
      setList(l);
      qc.invalidateQueries({ queryKey: ['week', start] }); // a habit is unticked
    },
    onError,
  });
  const answer = useMutation({
    mutationFn: ({ id, left }: { id: number; left: boolean }) =>
      api.put<ShoppingList>(`/weeks/${wid}/shopping/items/${id}/stock`, { left }),
    onSuccess: setList,
    onError,
  });
  const restock = useMutation({
    mutationFn: ({
      product,
      left,
    }: {
      product: Pick<RestockProduct, 'product_id' | 'name'>;
      left: boolean | null;
    }) => api.put<ShoppingList>(`/weeks/${wid}/shopping/restock/${product.product_id}`, { left }),
    onSuccess: (l, { product, left }) => {
      setList(l);
      if (left)
        toast(t('restock.hidden', { product: product.name }), {
          action: { label: t('common.undo'), run: () => restock.mutate({ product, left: null }) },
        });
    },
    onError,
  });
  const checkHabits = useMutation({
    mutationFn: (checked: string[]) => api.patch<Week>(`/weeks/${wid}`, { checked_habits: checked }),
    // Ticked at once: a second box ticked meanwhile does not undo the first one.
    onMutate: (checked) => {
      qc.cancelQueries({ queryKey: ['week', start] }); // a reading on its way does not know of it
      qc.setQueryData<Week>(['week', start], (w) => w && { ...w, checked_habits: checked });
    },
    onSettled: () => {
      if (qc.isMutating({ mutationKey: ['habits', wid] }) > 1) return; // the last answer decides
      qc.invalidateQueries({ queryKey: ['week', start] });
      qc.invalidateQueries({ queryKey: ['shopping', wid] }); // on the list at once
    },
    mutationKey: ['habits', wid],
    scope: { id: `habits-${wid}` }, // one after the other
    onError,
  });
  const never = useSayHome(({ names, home }) => {
    if (home === 'never')
      toast(t('home.neverSaid', { name: names[0] }), {
        action: { label: t('common.undo'), run: () => never.mutate({ names, home: 'need' }) },
      });
  });
  const tick = (name: string, on: boolean) => {
    const next = new Set(week?.checked_habits);
    if (on) next.add(name);
    else next.delete(name);
    checkHabits.mutate([...next]);
  };
  return { setList, generate, patch, remove, answer, restock, never, tick };
}
