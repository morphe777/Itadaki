import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { UtensilsCrossed } from 'lucide-react';
import { useState } from 'react';
import { type PhotoChange, PhotoPicker, savePhoto } from '@/components/RecipePhoto';
import { Button } from '@/components/ui/button';
import { deleteAsk, useConfirm } from '@/components/ui/confirm';
import { Field, Select } from '@/components/ui/input';
import { useToast } from '@/components/ui/toast';
import { errorText, useLang, useT } from '@/i18n';
import { api, type KnownPlate } from '@/lib/api';
import { PlateDialog } from '../week/Plate';
import { DishList, plateDish } from './DishList';

const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/** R-PLATE-04: the plates rated « à refaire »; the failed ones, never proposed again, behind the filter. */
export function PlateList() {
  const t = useT();
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<KnownPlate | null>(null);
  const plates = useQuery({ queryKey: ['plates'], queryFn: () => api.get<KnownPlate[]>('/plates') });
  const found = (plates.data ?? []).filter((p) => fold(p.name).includes(fold(q.trim())));
  return (
    <>
      <p className="text-sm text-muted">{t('plates.help')}</p>
      <DishList
        dishes={found.map(plateDish)}
        statuses={['again']}
        q={q}
        onSearch={setQ}
        onOpen={(d) => setOpen(found.find((p) => p.id === d.id) ?? null)}
        empty={{
          icon: <UtensilsCrossed />,
          text: q.trim() ? t('plates.noResult', { q: q.trim() }) : t('plates.empty'),
        }}
      />
      {open && <KnownPlateDialog key={open.id} plate={open} onClose={() => setOpen(null)} />}
    </>
  );
}

function KnownPlateDialog({ plate, onClose }: { plate: KnownPlate; onClose: () => void }) {
  const t = useT();
  const lang = useLang();
  const qc = useQueryClient();
  const toast = useToast();
  const confirm = useConfirm();
  const [status, setStatus] = useState(plate.status);
  const [photo, setPhoto] = useState<PhotoChange>(null);
  const done = () => {
    qc.invalidateQueries({ queryKey: ['plates'] });
    qc.invalidateQueries({ queryKey: ['week'] });
    onClose();
  };
  const onError = (e: Error) => toast(errorText(lang, e), { tone: 'error' });
  const save = useMutation({
    mutationFn: async (component_ids: number[]) => {
      await api.patch(`/plates/${plate.id}`, { component_ids, status });
      await savePhoto(`/plates/${plate.id}`, photo);
    },
    onSuccess: done,
    onError,
  });
  const forget = useMutation({ mutationFn: () => api.del(`/plates/${plate.id}`), onSuccess: done, onError });
  return (
    <PlateDialog
      current={plate.component_ids}
      busy={save.isPending || forget.isPending}
      touched={status !== plate.status || photo !== null}
      onSave={(ids) => save.mutate(ids)}
      onClose={onClose}
    >
      <PhotoPicker name={plate.name} current={plate.photo_url} change={photo} onChange={setPhoto} />
      <div className="flex items-end gap-2">
        <Field label={t('recipes.status')} className="flex-1">
          <Select value={status} onChange={(e) => setStatus(e.target.value as KnownPlate['status'])}>
            {(['again', 'failed'] as const).map((s) => (
              <option key={s} value={s}>
                {t(`status.${s}`)}
              </option>
            ))}
          </Select>
        </Field>
        <Button
          variant="danger-ghost"
          onClick={async () => {
            if (await confirm(deleteAsk(t, t('plates.confirmForget', { name: plate.name })))) forget.mutate();
          }}
        >
          {t('plates.forget')}
        </Button>
      </div>
    </PlateDialog>
  );
}
