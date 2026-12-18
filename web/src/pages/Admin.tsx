import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Checkbox, Field, Input, Select, Textarea } from '@/components/ui/input';
import { SortableTable } from '@/components/ui/sortable-table';
import { useLang, useT } from '@/i18n';
import {
  type ApiToken,
  type AppConfig,
  api,
  DAY_KEYS,
  type ListItem,
  MEALS,
  type Person,
  type SecretName,
  type SecretsStatus,
  SLOT_KEYS,
} from '@/lib/api';
import { useConfig, useSaveConfig } from '@/lib/hooks';
import { useRowKeys } from '@/lib/rowKeys';
import { formatDate } from '@/lib/utils';

const csv = (xs: string[]) => xs.join(', ');
const fromCsv = (s: string) =>
  s
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean);
const lines = (s: string) =>
  s
    .split('\n')
    .map((x) => x.trim())
    .filter(Boolean);

/** « Administration »: the whole configuration, saved with one button. */
export function AdminPage() {
  const t = useT();
  const config = useConfig();
  const save = useSaveConfig();
  const [draft, setDraft] = useState<AppConfig | null>(null);
  const [saved, setSaved] = useState(false);
  const [resetKey, setResetKey] = useState(0);
  useEffect(() => {
    if (config.data) setDraft(structuredClone(config.data));
  }, [config.data]);
  if (!draft) return <p className="text-muted">{t('common.loading')}</p>;
  const set = (patch: Partial<AppConfig>) => {
    setSaved(false);
    setDraft({ ...draft, ...patch });
  };
  const dirty = JSON.stringify(draft) !== JSON.stringify(config.data);

  return (
    <form
      key={resetKey}
      className="flex flex-col gap-4 pb-24"
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate(draft, { onSuccess: () => setSaved(true) });
      }}
    >
      <h1 className="text-xl font-semibold">{t('nav.admin')}</h1>
      <General draft={draft} set={set} />
      <TypicalWeek draft={draft} set={set} />
      <People draft={draft} set={set} />
      <Constraints draft={draft} set={set} />
      <Engine draft={draft} set={set} />
      <ShoppingSettings draft={draft} set={set} />
      <Prompts draft={draft} set={set} />
      <ApiKeys />
      <Tokens />
      <div className="fixed inset-x-0 bottom-0 flex items-center justify-end gap-3 border-t border-border bg-surface px-4 py-3">
        {save.error && <span className="text-sm text-danger">{save.error.message}</span>}
        {saved && !dirty && <span className="text-sm text-success">{t('admin.saved')}</span>}
        <Button
          onClick={() => {
            if (config.data) setDraft(structuredClone(config.data));
            setResetKey((k) => k + 1);
          }}
          disabled={!dirty}
        >
          {t('common.cancel')}
        </Button>
        <Button type="submit" variant="primary" disabled={!dirty || save.isPending} data-testid="save-config">
          {t('common.save')}
        </Button>
      </div>
    </form>
  );
}

interface SectionProps {
  draft: AppConfig;
  set: (patch: Partial<AppConfig>) => void;
}

function Section({ title, help, children }: { title: string; help?: string; children: React.ReactNode }) {
  return (
    <Card className="flex flex-col gap-4">
      <div>
        <h2 className="font-semibold">{title}</h2>
        {help && <p className="text-sm text-muted">{help}</p>}
      </div>
      {children}
    </Card>
  );
}

function General({ draft, set }: SectionProps) {
  const t = useT();
  return (
    <Section title={t('admin.general')}>
      <div className="grid gap-4 sm:grid-cols-3 lg:grid-cols-5">
        <Field label={t('admin.language')}>
          <Select
            value={draft.language}
            onChange={(e) => set({ language: e.target.value as AppConfig['language'] })}
          >
            <option value="fr">Français</option>
            <option value="en">English</option>
          </Select>
        </Field>
        <Field label={t('admin.city')}>
          <Input value={draft.city} onChange={(e) => set({ city: e.target.value })} />
        </Field>
        <Field label={t('admin.weekStartDay')}>
          <Select
            value={draft.week_start_day}
            onChange={(e) => set({ week_start_day: Number(e.target.value) })}
          >
            {DAY_KEYS.map((d, i) => (
              <option key={d} value={i}>
                {t(`day.${d}`)}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t('admin.weekStartMeal')}>
          <Select
            value={draft.week_start_meal}
            onChange={(e) => set({ week_start_meal: e.target.value as AppConfig['week_start_meal'] })}
          >
            {MEALS.map((m) => (
              <option key={m} value={m}>
                {t(`meal.${m}`)}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t('admin.slotCount')}>
          <Input
            type="number"
            min={1}
            max={14}
            value={draft.slot_count}
            onChange={(e) => set({ slot_count: Number(e.target.value) })}
          />
        </Field>
      </div>
      <p className="text-xs text-muted">{t('admin.slotCountHelp')}</p>
    </Section>
  );
}

function TypicalWeek({ draft, set }: SectionProps) {
  const t = useT();
  const update = (key: string, patch: Partial<AppConfig['typical_week'][number]>) =>
    set({ typical_week: draft.typical_week.map((s) => (s.key === key ? { ...s, ...patch } : s)) });
  return (
    <Section title={t('admin.typicalWeek')} help={t('admin.typicalWeekHelp')}>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[640px] text-sm">
          <thead>
            <tr className="text-left text-muted">
              <th className="w-32 py-1 font-medium" />
              {MEALS.map((m) => (
                <th key={m} className="py-1 font-medium">
                  {t(`meal.${m}`)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {DAY_KEYS.map((d) => (
              <tr key={d}>
                <td className="py-1">{t(`day.${d}`)}</td>
                {MEALS.map((m) => {
                  const slot = draft.typical_week.find((s) => s.key === `${d}-${m}`);
                  if (!slot) return <td key={m} />;
                  return (
                    <td key={m} className="py-1 pr-4">
                      <div className="flex items-center gap-2">
                        <Checkbox
                          checked={slot.covered}
                          aria-label={t('week.covered')}
                          onChange={(e) => update(slot.key, { covered: e.target.checked })}
                        />
                        <Input
                          className="h-8 px-2"
                          placeholder={t('admin.fixedMeal')}
                          value={slot.fixed}
                          disabled={!slot.covered}
                          onChange={(e) => update(slot.key, { fixed: e.target.value })}
                        />
                      </div>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Section>
  );
}

function People({ draft, set }: SectionProps) {
  const t = useT();
  const rows = useRowKeys(draft.people.length);
  const update = (n: number, patch: Partial<Person>) =>
    set({ people: draft.people.map((p, i) => (i === n ? { ...p, ...patch } : p)) });
  return (
    <Section title={t('admin.people')} help={t('admin.peopleHelp')}>
      {draft.people.map((p, n) => (
        <div key={rows.keys[n]} className="flex flex-col gap-2 rounded-md border border-border p-3">
          <div className="grid gap-4 sm:grid-cols-[200px_1fr_40px]">
            <Field label={t('admin.personName')}>
              <Input value={p.name} onChange={(e) => update(n, { name: e.target.value })} required />
            </Field>
            <Field label={t('admin.dislikes')}>
              <Input
                defaultValue={csv(p.dislikes)}
                onBlur={(e) => update(n, { dislikes: fromCsv(e.target.value) })}
              />
            </Field>
            <Button
              size="icon"
              variant="ghost"
              className="self-end"
              aria-label={t('common.delete')}
              onClick={() => {
                if (!window.confirm(t('admin.confirmDeletePerson', { name: p.name }))) return;
                rows.remove(n);
                set({ people: draft.people.filter((_, i) => i !== n) });
              }}
            >
              <Trash2 className="size-4" />
            </Button>
          </div>
          <div className="overflow-x-auto">
            <table className="text-xs">
              <thead>
                <tr>
                  <th />
                  {DAY_KEYS.map((d) => (
                    <th key={d} className="px-1 font-medium text-muted">
                      {t(`dayShort.${d}`)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {MEALS.map((m) => (
                  <tr key={m}>
                    <td className="pr-2 text-muted">{t(`meal.${m}`)}</td>
                    {DAY_KEYS.map((d) => {
                      const key = `${d}-${m}`;
                      return (
                        <td key={d} className="px-1 text-center">
                          <Checkbox
                            aria-label={`${p.name} ${t(`day.${d}`)} ${t(`meal.${m}`)}`}
                            checked={p.presence.includes(key)}
                            onChange={(e) =>
                              update(n, {
                                presence: e.target.checked
                                  ? SLOT_KEYS.filter((k) => k === key || p.presence.includes(k))
                                  : p.presence.filter((k) => k !== key),
                              })
                            }
                          />
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ))}
      <Button
        className="self-start"
        onClick={() =>
          set({ people: [...draft.people, { name: '', dislikes: [], presence: [...SLOT_KEYS] }] })
        }
      >
        <Plus className="size-4" />
        {t('admin.addPerson')}
      </Button>
    </Section>
  );
}

function Constraints({ draft, set }: SectionProps) {
  const t = useT();
  const num = (v: string) => (v.trim() === '' ? null : Number(v));
  return (
    <Section title={t('admin.constraints')} help={t('admin.constraintsHelp')}>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t('admin.equipment')}>
          <Input
            defaultValue={csv(draft.equipment)}
            onBlur={(e) => set({ equipment: fromCsv(e.target.value) })}
          />
        </Field>
        <Field label={t('admin.allergies')}>
          <Input
            defaultValue={csv(draft.allergies)}
            onBlur={(e) => set({ allergies: fromCsv(e.target.value) })}
          />
        </Field>
      </div>
      <div className="grid gap-4 sm:grid-cols-3">
        <Field label={t('admin.diet')}>
          <Input value={draft.diet} onChange={(e) => set({ diet: e.target.value })} />
        </Field>
        <Field label={t('admin.budget')}>
          <Input
            type="number"
            min={0}
            value={draft.budget_per_week ?? ''}
            onChange={(e) => set({ budget_per_week: num(e.target.value) })}
          />
        </Field>
        <Field label={t('admin.kcal')}>
          <Input
            type="number"
            min={0}
            value={draft.max_kcal_per_portion ?? ''}
            onChange={(e) => set({ max_kcal_per_portion: num(e.target.value) })}
          />
        </Field>
      </div>
    </Section>
  );
}

function Engine({ draft, set }: SectionProps) {
  const t = useT();
  return (
    <Section title={t('admin.engine')}>
      <div className="grid gap-4 sm:grid-cols-4">
        <Field label={t('admin.knownRatio')}>
          <Input
            type="number"
            min={0}
            max={100}
            value={draft.known_ratio}
            onChange={(e) => set({ known_ratio: Number(e.target.value) })}
          />
        </Field>
        <Field label={t('admin.newPerWeek')}>
          <Input
            type="number"
            min={0}
            max={14}
            value={draft.new_per_week}
            onChange={(e) => set({ new_per_week: Number(e.target.value) })}
          />
        </Field>
        <Field label={t('admin.bonus')}>
          <Input
            type="number"
            min={0}
            max={14}
            value={draft.bonus_count}
            onChange={(e) => set({ bonus_count: Number(e.target.value) })}
          />
        </Field>
        <Field label={t('admin.iterations')}>
          <Input
            type="number"
            min={1}
            max={10}
            value={draft.max_iterations}
            onChange={(e) => set({ max_iterations: Number(e.target.value) })}
          />
        </Field>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t('admin.model')}>
          <Input value={draft.llm_model} onChange={(e) => set({ llm_model: e.target.value })} />
        </Field>
        <Field label={t('admin.webSearch')}>
          <Select
            value={draft.web_search}
            onChange={(e) => set({ web_search: e.target.value as AppConfig['web_search'] })}
          >
            {(['claude', 'tavily', 'searxng', 'none'] as const).map((w) => (
              <option key={w} value={w}>
                {t(`webSearch.${w}`)}
              </option>
            ))}
          </Select>
        </Field>
        {draft.web_search === 'searxng' && (
          <Field label={t('admin.searxngUrl')}>
            <Input
              type="url"
              placeholder="https://search.example.test"
              value={draft.searxng_url}
              onChange={(e) => set({ searxng_url: e.target.value })}
            />
          </Field>
        )}
      </div>
    </Section>
  );
}

function ListItems({
  title,
  items,
  categories,
  onChange,
}: {
  title: string;
  items: ListItem[];
  categories: string[];
  onChange: (items: ListItem[]) => void;
}) {
  const t = useT();
  const rows = useRowKeys(items.length);
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="mb-1 text-sm text-muted">{title}</legend>
      {items.map((item, n) => (
        <div key={rows.keys[n]} className="grid grid-cols-[1fr_200px_40px] gap-2">
          <Input
            aria-label={t('shopping.item')}
            value={item.name}
            onChange={(e) => onChange(items.map((x, i) => (i === n ? { ...x, name: e.target.value } : x)))}
          />
          <Select
            aria-label={t('shopping.category')}
            value={item.category}
            onChange={(e) =>
              onChange(items.map((x, i) => (i === n ? { ...x, category: e.target.value } : x)))
            }
          >
            <option value="">—</option>
            {categories.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </Select>
          <Button
            size="icon"
            variant="ghost"
            aria-label={t('common.delete')}
            onClick={() => {
              rows.remove(n);
              onChange(items.filter((_, i) => i !== n));
            }}
          >
            <Trash2 className="size-4" />
          </Button>
        </div>
      ))}
      <Button className="self-start" onClick={() => onChange([...items, { name: '', category: '' }])}>
        <Plus className="size-4" />
        {t('common.add')}
      </Button>
    </fieldset>
  );
}

function ShoppingSettings({ draft, set }: SectionProps) {
  const t = useT();
  return (
    <Section title={t('admin.shopping')}>
      <Field label={t('admin.categories')}>
        <Textarea
          rows={6}
          defaultValue={draft.shopping_categories.join('\n')}
          onBlur={(e) => set({ shopping_categories: lines(e.target.value) })}
        />
      </Field>
      <div className="grid gap-6 lg:grid-cols-2">
        <ListItems
          title={t('shopping.habits')}
          items={draft.habits}
          categories={draft.shopping_categories}
          onChange={(habits) => set({ habits })}
        />
        <ListItems
          title={t('shopping.consumables')}
          items={draft.consumables}
          categories={draft.shopping_categories}
          onChange={(consumables) => set({ consumables })}
        />
      </div>
    </Section>
  );
}

function Prompts({ draft, set }: SectionProps) {
  const t = useT();
  const defaults = useQuery({
    queryKey: ['prompt-defaults'],
    queryFn: () => api.get<Record<string, string>>('/prompts/defaults'),
  });
  if (!defaults.data) return null;
  return (
    <Section title={t('admin.prompts')} help={t('admin.promptsHelp')}>
      {Object.entries(defaults.data).map(([key, text]) => (
        <Field key={key} label={t(`prompt.${key}`)}>
          <Textarea
            rows={5}
            placeholder={text}
            value={draft.prompts[key] ?? ''}
            onChange={(e) => {
              const prompts = { ...draft.prompts, [key]: e.target.value };
              if (!e.target.value.trim()) delete prompts[key];
              set({ prompts });
            }}
          />
        </Field>
      ))}
    </Section>
  );
}

/** R-SEC-01: keys of external tools. Saved on their own (not with the form), never shown back. */
function ApiKeys() {
  const t = useT();
  const qc = useQueryClient();
  const status = useQuery({ queryKey: ['secrets'], queryFn: () => api.get<SecretsStatus>('/secrets') });
  const [values, setValues] = useState<Partial<Record<SecretName, string>>>({});
  const save = useMutation({
    mutationFn: (body: Partial<Record<SecretName, string>>) => api.put<SecretsStatus>('/secrets', body),
    onSuccess: (data) => {
      qc.setQueryData(['secrets'], data);
      setValues({});
    },
  });
  const names: SecretName[] = ['anthropic_api_key', 'tavily_api_key'];
  return (
    <Section title={t('admin.apiKeys')} help={t('admin.apiKeysHelp')}>
      {names.map((name) => {
        const s = status.data?.[name];
        return (
          <div key={name} className="flex flex-wrap items-end gap-2">
            <Field label={t(`secret.${name}`)} className="min-w-64 flex-1">
              <Input
                type="password"
                autoComplete="off"
                placeholder={s?.set ? t('admin.keySet', { hint: s.hint }) : t('admin.keyNotSet')}
                value={values[name] ?? ''}
                onChange={(e) => setValues({ ...values, [name]: e.target.value })}
              />
            </Field>
            <Button
              disabled={!values[name]?.trim() || save.isPending}
              onClick={() => save.mutate({ [name]: values[name] })}
            >
              {t('common.save')}
            </Button>
            {s?.set && (
              <Button
                variant="outline"
                onClick={() =>
                  window.confirm(t('admin.confirmDeleteKey', { name: t(`secret.${name}`) })) &&
                  save.mutate({ [name]: '' })
                }
              >
                {t('common.delete')}
              </Button>
            )}
          </div>
        );
      })}
      {save.error && <p className="text-sm text-danger">{save.error.message}</p>}
    </Section>
  );
}

function Tokens() {
  const t = useT();
  const lang = useLang();
  const qc = useQueryClient();
  const tokens = useQuery({ queryKey: ['tokens'], queryFn: () => api.get<ApiToken[]>('/tokens') });
  const [name, setName] = useState('');
  const [scope, setScope] = useState<'read' | 'write'>('read');
  const [created, setCreated] = useState<string | null>(null);
  const create = useMutation({
    mutationFn: () => api.post<ApiToken>('/tokens', { name, scope }),
    onSuccess: (tok) => {
      setCreated(tok.token ?? null);
      setName('');
      qc.invalidateQueries({ queryKey: ['tokens'] });
    },
  });
  const remove = useMutation({
    mutationFn: (id: number) => api.del(`/tokens/${id}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['tokens'] }),
  });
  return (
    <Section title={t('admin.tokens')} help={t('admin.tokensHelp')}>
      <div className="flex flex-wrap items-end gap-2">
        <Field label={t('admin.tokenName')} className="w-64">
          <Input value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label={t('admin.tokenScope')} className="w-40">
          <Select value={scope} onChange={(e) => setScope(e.target.value as 'read' | 'write')}>
            <option value="read">{t('scope.read')}</option>
            <option value="write">{t('scope.write')}</option>
          </Select>
        </Field>
        <Button disabled={!name.trim()} onClick={() => create.mutate()}>
          {t('admin.createToken')}
        </Button>
      </div>
      {created && (
        <p className="rounded-md bg-success-soft p-3 text-sm text-success">
          {t('admin.tokenOnce')} <code className="break-all font-mono">{created}</code>
        </p>
      )}
      <SortableTable<ApiToken>
        rows={tokens.data ?? []}
        rowKey={(r) => r.id}
        columns={[
          { key: 'name', label: t('admin.tokenName'), value: (r) => r.name },
          {
            key: 'scope',
            label: t('admin.tokenScope'),
            value: (r) => r.scope,
            render: (r) => t(`scope.${r.scope}`),
          },
          {
            key: 'created',
            label: t('admin.tokenCreated'),
            value: (r) => r.created_at,
            render: (r) => formatDate(r.created_at, lang),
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
                  window.confirm(t('admin.confirmDeleteToken', { name: r.name })) && remove.mutate(r.id)
                }
              >
                <Trash2 className="size-4" />
              </Button>
            ),
          },
        ]}
      />
    </Section>
  );
}
