import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useSearch } from '@tanstack/react-router';
import { RefreshCw, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Badge, Card } from '@/components/ui/card';
import { Checkbox, Field, Input, Select } from '@/components/ui/input';
import { SortableTable } from '@/components/ui/sortable-table';
import { useT } from '@/i18n';
import { type AppConfig, api, type ShoppingItem, type ShoppingList, type Week } from '@/lib/api';
import { formatQty } from '@/lib/utils';
import { useWeek } from './Week';

export function ShoppingPage() {
  const t = useT();
  const qc = useQueryClient();
  const search = useSearch({ strict: false }) as { start?: string };
  const current = useQuery({
    queryKey: ['current-week'],
    queryFn: () => api.get<{ start_date: string }>('/weeks/current'),
    enabled: !search.start,
  });
  const start = search.start ?? current.data?.start_date;
  const week = useWeek(start);
  const config = useQuery({ queryKey: ['config'], queryFn: () => api.get<AppConfig>('/config') });
  const wid = week.data?.id;
  const list = useQuery({
    queryKey: ['shopping', wid],
    queryFn: () => api.get<ShoppingList>(`/weeks/${wid}/shopping`),
    enabled: !!wid,
  });
  const setList = (l: ShoppingList) => qc.setQueryData(['shopping', wid], l);
  const generate = useMutation({
    mutationFn: () => api.post<ShoppingList>(`/weeks/${wid}/shopping`),
    onSuccess: setList,
  });
  const patch = useMutation({
    mutationFn: ({ id, data }: { id: number; data: Partial<ShoppingItem> }) =>
      api.patch<ShoppingList>(`/weeks/${wid}/shopping/items/${id}`, data),
    onSuccess: setList,
  });
  const remove = useMutation({
    mutationFn: (id: number) => api.del<ShoppingList>(`/weeks/${wid}/shopping/items/${id}`),
    onSuccess: setList,
  });
  const add = useMutation({
    mutationFn: (name: string) => api.post<ShoppingList>(`/weeks/${wid}/shopping/items`, { name }),
    onSuccess: setList,
  });
  const checkHabits = useMutation({
    mutationFn: (checked: string[]) => api.patch<Week>(`/weeks/${wid}`, { checked_habits: checked }),
    onSuccess: (w) => qc.setQueryData(['week', start], w),
  });
  const [notepad, setNotepad] = useState('');

  if (!week.data || !list.data || !config.data) return <p className="text-muted">{t('common.loading')}</p>;
  const cfg = config.data;
  const checked = new Set(week.data.checked_habits);
  const toggle = (name: string, on: boolean) => {
    const next = new Set(checked);
    if (on) next.add(name);
    else next.delete(name);
    checkHabits.mutate([...next]);
  };
  const categories = [...cfg.shopping_categories];
  const order = (c: string) => {
    const i = categories.indexOf(c);
    return i === -1 ? categories.length : i;
  };
  const confirmRegenerate = () => {
    if (!list.data.generated_at || window.confirm(t('shopping.confirmRegenerate'))) generate.mutate();
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="text-xl font-semibold">{t('shopping.title')}</h1>
        <Button variant="primary" className="ml-auto" onClick={confirmRegenerate} data-testid="generate-list">
          <RefreshCw className="size-4" />
          {list.data.generated_at ? t('shopping.regenerate') : t('shopping.generate')}
        </Button>
      </div>
      <div className="grid gap-4 xl:grid-cols-[1fr_320px]">
        <Card>
          <SortableTable<ShoppingItem>
            rows={list.data.items}
            rowKey={(r) => r.id}
            initialSort="category"
            columns={[
              {
                key: 'category',
                label: t('shopping.category'),
                value: (r) => order(r.category),
                className: 'w-44',
                render: (r) => (
                  <Select
                    className="h-8 px-2"
                    value={r.category}
                    aria-label={t('shopping.category')}
                    onChange={(e) => patch.mutate({ id: r.id, data: { category: e.target.value } })}
                  >
                    <option value="">—</option>
                    {[...new Set([...categories, r.category].filter(Boolean))].map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </Select>
                ),
              },
              {
                key: 'name',
                label: t('shopping.item'),
                value: (r) => r.name,
                render: (r) => (
                  <div>
                    <EditText value={r.name} onSave={(name) => patch.mutate({ id: r.id, data: { name } })} />
                    {r.detail && <p className="mt-1 text-xs text-muted">{r.detail}</p>}
                  </div>
                ),
              },
              {
                key: 'quantity',
                label: t('shopping.quantity'),
                value: (r) => r.quantity,
                className: 'w-28',
                render: (r) => (
                  <EditText
                    value={formatQty(r.quantity)}
                    inputMode="decimal"
                    onSave={(v) =>
                      patch.mutate({
                        id: r.id,
                        data: { quantity: v.trim() === '' ? null : Number(v.replace(',', '.')) },
                      })
                    }
                  />
                ),
              },
              {
                key: 'unit',
                label: t('shopping.unit'),
                value: (r) => r.unit,
                className: 'w-24',
                render: (r) => (
                  <EditText value={r.unit} onSave={(unit) => patch.mutate({ id: r.id, data: { unit } })} />
                ),
              },
              {
                key: 'origin',
                label: t('shopping.origin'),
                value: (r) => r.origin,
                className: 'w-32',
                render: (r) => <Badge>{t(`origin.${r.origin}`)}</Badge>,
              },
              {
                key: 'actions',
                label: '',
                value: () => null,
                className: 'w-14',
                render: (r) => (
                  <Button
                    size="icon"
                    variant="ghost"
                    aria-label={t('common.delete')}
                    onClick={() =>
                      window.confirm(t('shopping.confirmDelete', { item: r.name })) && remove.mutate(r.id)
                    }
                  >
                    <Trash2 className="size-4" />
                  </Button>
                ),
              },
            ]}
          />
          {list.data.items.length === 0 && <p className="p-2 text-sm text-muted">{t('shopping.empty')}</p>}
        </Card>
        <div className="flex flex-col gap-4">
          <Card>
            <form
              className="flex items-end gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                if (notepad.trim()) add.mutate(notepad.trim());
                setNotepad('');
              }}
            >
              <Field label={t('shopping.notepad')} className="flex-1">
                <Input value={notepad} onChange={(e) => setNotepad(e.target.value)} data-testid="notepad" />
              </Field>
              <Button type="submit">{t('common.add')}</Button>
            </form>
          </Card>
          {[
            { key: 'shopping.habits', items: cfg.habits },
            { key: 'shopping.consumables', items: cfg.consumables },
          ].map((g) => (
            <Card key={g.key} className="flex flex-col gap-2">
              <h2 className="text-sm font-semibold">{t(g.key)}</h2>
              {g.items.length === 0 && <p className="text-sm text-muted">{t('shopping.noneConfigured')}</p>}
              {g.items.map((h) => (
                <label key={h.name} className="flex items-center gap-2 text-sm">
                  <Checkbox
                    checked={checked.has(h.name)}
                    onChange={(e) => toggle(h.name, e.target.checked)}
                  />
                  {h.name}
                </label>
              ))}
            </Card>
          ))}
          <p className="text-xs text-muted">{t('shopping.habitsHelp')}</p>
        </div>
      </div>
    </div>
  );
}

function EditText({
  value,
  onSave,
  inputMode,
}: {
  value: string;
  onSave: (v: string) => void;
  inputMode?: 'decimal' | 'text';
}) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  return (
    <Input
      className="h-8 px-2"
      value={text}
      inputMode={inputMode}
      onChange={(e) => setText(e.target.value)}
      onBlur={() => text !== value && onSave(text)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
        if (e.key === 'Escape') setText(value);
      }}
    />
  );
}
