import { useMutation, useQueryClient } from '@tanstack/react-query';
import { deleteAsk, useConfirm } from '@/components/ui/confirm';
import { useToast } from '@/components/ui/toast';
import { errorText, useLang, useT } from '@/i18n';
import { api } from '@/lib/api';

/** R-DISC-13: a recipe deleted from a list, once confirmed; unlike a rejected one, it may be found again. */
export function useDeleteRecipe() {
  const t = useT();
  const lang = useLang();
  const qc = useQueryClient();
  const toast = useToast();
  const confirm = useConfirm();
  const remove = useMutation({
    mutationFn: (id: number) => api.del(`/recipes/${id}`),
    onSuccess: () => {
      for (const key of ['recipes', 'discoveries', 'week', 'tags']) qc.invalidateQueries({ queryKey: [key] });
    },
    onError: (e: Error) => toast(errorText(lang, e), { tone: 'error' }),
  });
  return async (d: { id: number; name: string }) => {
    if (await confirm(deleteAsk(t, t('recipes.confirmDeleteBack', { name: d.name })))) remove.mutate(d.id);
  };
}
