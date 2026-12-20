import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocation, useNavigate } from '@tanstack/react-router';
import {
  Check,
  ChevronRight,
  Copy,
  Globe,
  Loader2,
  Plus,
  RefreshCw,
  RotateCcw,
  Trash2,
  X,
} from 'lucide-react';
import { Fragment, useEffect, useState } from 'react';
import { EquipmentListEditor } from '@/components/Equipment';
import { countryName, countryOptions, Flag } from '@/components/Flag';
import { PageHeader } from '@/components/PageHeader';
import { Button } from '@/components/ui/button';
import { Badge, Card, EmptyState } from '@/components/ui/card';
import { deleteAsk, useConfirm } from '@/components/ui/confirm';
import { Checkbox, compactField, Field, GroupField, Input, Select, Textarea } from '@/components/ui/input';
import { SortableTable } from '@/components/ui/sortable-table';
import { useToast } from '@/components/ui/toast';
import { WordListEditor } from '@/components/WordListEditor';
import { errorText, useLang, useT } from '@/i18n';
import {
  type AiKind,
  type AiProvider,
  type ApiToken,
  type AppConfig,
  api,
  DAY_KEYS,
  type ListItem,
  MEALS,
  type MealProfile,
  type MissingEquipment,
  type Person,
  PROFILES,
  SEASONS,
  type SearchKind,
  type SearchProvider,
  type SecretsStatus,
  SLOT_KEYS,
} from '@/lib/api';
import { useConfig, useSaveConfig } from '@/lib/hooks';
import { useRowKeys } from '@/lib/rowKeys';
import { cn, formatDate } from '@/lib/utils';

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

/** Two kinds of settings: the life of the house, and what makes the app run. */
const TABS = {
  home: ['general', 'typicalWeek', 'people', 'constraints', 'engine', 'discovery', 'shopping'],
  technical: ['ai', 'search', 'prompts', 'notifications', 'tokens'],
} as const;
type AdminTab = keyof typeof TABS;

/** « Administration »: the whole configuration, saved with one button; keys and tokens are saved at once. */
export function AdminPage() {
  const t = useT();
  const toast = useToast();
  const lang = useLang();
  const config = useConfig();
  const save = useSaveConfig();
  const [draft, setDraft] = useState<AppConfig | null>(null);
  const [resetKey, setResetKey] = useState(0);
  // The address says the tab (#technical) or the section (#tokens), which opens its own tab.
  const navigate = useNavigate();
  const hash = useLocation({ select: (l) => l.hash });
  const tab: AdminTab =
    hash === 'technical' || (TABS.technical as readonly string[]).includes(hash) ? 'technical' : 'home';
  const ready = !!draft;
  useEffect(() => {
    if (ready && hash) document.getElementById(hash)?.scrollIntoView();
  }, [ready, hash]);
  useEffect(() => {
    if (config.data) setDraft(structuredClone(config.data));
  }, [config.data]);
  const dirty = !!draft && JSON.stringify(draft) !== JSON.stringify(config.data);
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);
  if (!draft || !config.data) return <p className="text-muted">{t('common.loading')}</p>;
  const set = (patch: Partial<AppConfig>) => setDraft({ ...draft, ...patch });
  const submit = () =>
    save.mutate(draft, {
      onSuccess: () => toast(t('admin.saved')),
      onError: (e) => toast(errorText(lang, e), { tone: 'error' }),
    });

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title={t('nav.admin')}
        tabs={(['home', 'technical'] as const).map((key) => ({ key, label: t(`admin.tab.${key}`) }))}
        value={tab}
        onChange={(key) => navigate({ to: '/administration', hash: key })}
      />
      <div className="grid gap-8 xl:grid-cols-[180px_minmax(0,1fr)]">
        <nav aria-label={t('nav.admin')} className="hidden xl:block">
          <ul className="sticky top-20 flex flex-col gap-0.5">
            {TABS[tab].map((k) => (
              <li key={k}>
                <a
                  href={`#${k}`}
                  className="flex h-8 items-center rounded-md px-3 text-sm text-muted hover:bg-primary-soft/50 hover:text-foreground"
                >
                  {t(`admin.${k}`)}
                </a>
              </li>
            ))}
          </ul>
        </nav>
        <form
          key={resetKey}
          className="mx-auto flex w-full max-w-[1000px] min-w-0 flex-col"
          onKeyDown={(e) => {
            if ((e.ctrlKey || e.metaKey) && e.key === 's') {
              e.preventDefault();
              if (dirty) submit();
            }
          }}
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          {tab === 'home' ? (
            <>
              <General draft={draft} set={set} />
              <TypicalWeek draft={draft} set={set} />
              <People draft={draft} set={set} />
              <Constraints draft={draft} set={set} />
              <Engine draft={draft} set={set} />
              <DiscoverySettings draft={draft} set={set} />
              <ShoppingSettings draft={draft} set={set} />
            </>
          ) : (
            <>
              <AiSection
                draft={draft}
                set={set}
                saved={config.data}
                saveConfig={() => save.mutateAsync(draft)}
              />
              <SearchSection
                draft={draft}
                set={set}
                saved={config.data}
                saveConfig={() => save.mutateAsync(draft)}
              />
              <Prompts draft={draft} set={set} />
              <Notifications draft={draft} set={set} />
              <Tokens />
            </>
          )}
          <div
            className={cn(
              'sticky bottom-4 z-30 mt-6 flex items-center gap-2 self-center rounded-lg border border-border bg-surface-raised px-4 py-2.5 shadow-lg transition-all duration-200',
              dirty ? 'translate-y-0 opacity-100' : 'pointer-events-none translate-y-4 opacity-0',
            )}
          >
            <span className="mr-4 flex items-center gap-2 text-sm text-muted">
              <span className="size-2 rounded-full bg-primary" aria-hidden="true" />
              {t('admin.unsaved')}
            </span>
            <Button
              variant="ghost"
              disabled={!dirty}
              onClick={() => {
                setDraft(structuredClone(config.data));
                setResetKey((k) => k + 1);
              }}
            >
              {t('common.cancel')}
            </Button>
            <Button
              type="submit"
              variant="primary"
              disabled={!dirty || save.isPending}
              data-testid="save-config"
            >
              {t('common.save')}
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}

interface SectionProps {
  draft: AppConfig;
  set: (patch: Partial<AppConfig>) => void;
}

interface ProviderSectionProps extends SectionProps {
  saved: AppConfig;
  saveConfig: () => Promise<unknown>;
}

/** One section: title and help on the left, fields on the right (stacked on narrow screens). */
function Section({
  id,
  title,
  help,
  note,
  children,
}: {
  id: string;
  title: string;
  help?: string;
  note?: string;
  children: React.ReactNode;
}) {
  return (
    <section
      id={id}
      className="grid scroll-mt-20 gap-4 border-t border-border py-7 md:grid-cols-[220px_minmax(0,1fr)] md:gap-8"
    >
      <div className="md:sticky md:top-20 md:self-start">
        <h2 className="text-lg font-semibold tracking-[-0.01em]">{title}</h2>
        {help && <p className="mt-1 text-sm leading-5 text-muted">{help}</p>}
        {note && <p className="mt-2 text-xs text-subtle">{note}</p>}
      </div>
      <Card className="flex min-w-0 flex-col gap-4">{children}</Card>
    </section>
  );
}

function General({ draft, set }: SectionProps) {
  const t = useT();
  return (
    <Section id="general" title={t('admin.general')}>
      <div className="grid gap-x-4 gap-y-3 sm:grid-cols-2 lg:grid-cols-3">
        <Field label={t('admin.language')} hint={t('hint.language')}>
          <Select
            value={draft.language}
            onChange={(e) => set({ language: e.target.value as AppConfig['language'] })}
          >
            <option value="fr">Français</option>
            <option value="en">English</option>
          </Select>
        </Field>
        <Field label={t('admin.city')} hint={t('hint.city')}>
          <Input value={draft.city} onChange={(e) => set({ city: e.target.value })} />
        </Field>
        <Field label={t('admin.weekStartDay')} hint={t('hint.weekStartDay')}>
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
        <Field label={t('admin.weekStartMeal')} hint={t('hint.weekStartMeal')}>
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
        <Field label={t('admin.slotCount')} hint={t('admin.slotCountHelp')}>
          <Input
            type="number"
            inputMode="numeric"
            min={1}
            max={14}
            value={draft.slot_count}
            onChange={(e) => set({ slot_count: Number(e.target.value) })}
          />
        </Field>
      </div>
    </Section>
  );
}

/** The key of the server, as the browser wants it (bytes of the base64url text). */
const keyBytes = (b64: string) => {
  const raw = atob(b64.replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
};

/** R-PUSH-01: the morning rating reminder, and the devices that receive it (iPhone: app on the Home Screen). */
function Notifications({ draft, set }: SectionProps) {
  const t = useT();
  const lang = useLang();
  const toast = useToast();
  const qc = useQueryClient();
  const status = useQuery({
    queryKey: ['push-status'],
    queryFn: () =>
      api.get<{ devices: number; reminder: { last_sent: string | null; last_error: string } }>(
        '/push/status',
      ),
  });
  const supported = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  const refresh = () => qc.invalidateQueries({ queryKey: ['push-status'] });
  const enable = useMutation({
    mutationFn: async () => {
      if ((await Notification.requestPermission()) !== 'granted') throw new Error('notifications refused');
      const { public_key } = await api.get<{ public_key: string }>('/push/key');
      const reg = await navigator.serviceWorker.ready;
      const sub =
        (await reg.pushManager.getSubscription()) ??
        (await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: keyBytes(public_key),
        }));
      return api.post('/push/subscriptions', sub.toJSON());
    },
    onSuccess: () => {
      refresh();
      toast(t('notif.enabled'));
    },
    onError: (e: Error) => toast(errorText(lang, e), { tone: 'error' }),
  });
  const test = useMutation({
    mutationFn: () => api.post<{ delivered: number }>('/push/test'),
    onSuccess: (r) => {
      refresh();
      toast(t('notif.testSent', { n: r.delivered }));
    },
    onError: (e: Error) => toast(errorText(lang, e), { tone: 'error' }),
  });
  const error = status.data?.reminder.last_error;
  return (
    <Section id="notifications" title={t('admin.notifications')} help={t('admin.notificationsHelp')}>
      <div className="grid gap-x-4 gap-y-3 sm:grid-cols-2">
        <Field label={t('notif.hour')} hint={t('notif.hourHint')}>
          <Input
            type="time"
            value={draft.rating_reminder}
            onChange={(e) => set({ rating_reminder: e.target.value })}
          />
        </Field>
        <div className="flex flex-col justify-end gap-1 text-sm">
          <span>{t('notif.devices', { n: status.data?.devices ?? 0 })}</span>
          {error && <span className="text-danger">{t('notif.lastError', { error })}</span>}
        </div>
      </div>
      {!supported && <p className="text-sm text-muted">{t('notif.unsupported')}</p>}
      <div className="flex flex-wrap gap-2">
        <Button disabled={!supported || enable.isPending} onClick={() => enable.mutate()}>
          {enable.isPending && <Loader2 className="animate-spin" />}
          {t('notif.enable')}
        </Button>
        <Button disabled={!status.data?.devices || test.isPending} onClick={() => test.mutate()}>
          {t('notif.test')}
        </Button>
      </div>
    </Section>
  );
}

function TypicalWeek({ draft, set }: SectionProps) {
  const t = useT();
  const update = (key: string, patch: Partial<AppConfig['typical_week'][number]>) =>
    set({ typical_week: draft.typical_week.map((s) => (s.key === key ? { ...s, ...patch } : s)) });
  return (
    <Section id="typicalWeek" title={t('admin.typicalWeek')} help={t('admin.typicalWeekHelp')}>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[640px] text-sm">
          <thead>
            <tr className="text-left text-muted">
              <th className="w-28 py-1" />
              {MEALS.map((m) => (
                <th key={m} className="py-1 text-2xs font-semibold tracking-[0.08em] uppercase">
                  {t(`meal.${m}`)} · {t('admin.fixedMeal')} · {t('admin.maxMinutes')}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {DAY_KEYS.map((d) => (
              <tr key={d}>
                <td className="py-1 font-medium">{t(`day.${d}`)}</td>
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
                          className={cn(compactField, 'min-w-0')}
                          aria-label={`${t(`day.${d}`)} ${t(`meal.${m}`)} : ${t('admin.fixedMeal')}`}
                          placeholder="—"
                          value={slot.fixed}
                          disabled={!slot.covered}
                          onChange={(e) => update(slot.key, { fixed: e.target.value })}
                        />
                        <Input
                          type="number"
                          min={1}
                          max={1440}
                          className={cn(compactField, 'w-16 shrink-0 px-2')}
                          aria-label={`${t(`day.${d}`)} ${t(`meal.${m}`)} : ${t('admin.maxMinutes')}`}
                          title={t('hint.maxMinutes')}
                          placeholder="∞"
                          value={slot.max_minutes ?? ''}
                          disabled={!slot.covered || (!!slot.fixed && slot.fixed_seasons.length === 0)}
                          onChange={(e) =>
                            update(slot.key, {
                              max_minutes:
                                e.target.value === ''
                                  ? null
                                  : Math.max(1, Math.round(Number(e.target.value))),
                            })
                          }
                        />
                      </div>
                      {slot.covered && (
                        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 pl-6 text-xs text-muted">
                          {slot.fixed && (
                            <fieldset
                              className="flex flex-wrap gap-x-2 gap-y-1"
                              title={t('hint.seasons')}
                              aria-label={`${t(`day.${d}`)} ${t(`meal.${m}`)} : ${t('admin.seasons')}`}
                            >
                              {SEASONS.map((s) => (
                                <label key={s} className="flex items-center gap-1">
                                  <Checkbox
                                    checked={slot.fixed_seasons.includes(s)}
                                    onChange={(e) =>
                                      update(slot.key, {
                                        fixed_seasons: e.target.checked
                                          ? [...slot.fixed_seasons, s]
                                          : slot.fixed_seasons.filter((x) => x !== s),
                                      })
                                    }
                                  />
                                  {t(`season.${s}`)}
                                </label>
                              ))}
                            </fieldset>
                          )}
                          {(!slot.fixed || slot.fixed_seasons.length > 0) && (
                            <Select
                              className={cn(compactField, 'w-36 text-xs')}
                              aria-label={`${t(`day.${d}`)} ${t(`meal.${m}`)} : ${t('admin.profile')}`}
                              value={slot.profile}
                              onChange={(e) => update(slot.key, { profile: e.target.value as MealProfile })}
                            >
                              {PROFILES.map((p) => (
                                <option key={p} value={p}>
                                  {t(`profile.${p || 'none'}`)}
                                </option>
                              ))}
                            </Select>
                          )}
                        </div>
                      )}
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
  const confirm = useConfirm();
  const rows = useRowKeys(draft.people.length);
  const update = (n: number, patch: Partial<Person>) =>
    set({ people: draft.people.map((p, i) => (i === n ? { ...p, ...patch } : p)) });
  return (
    <Section id="people" title={t('admin.people')} help={t('admin.peopleHelp')}>
      {draft.people.map((p, n) => (
        <div key={rows.keys[n]} className="flex flex-col gap-3 rounded-lg border border-border p-3">
          <div className="grid items-end gap-3 sm:grid-cols-[180px_1fr_auto]">
            <Field label={t('admin.personName')} hint={t('hint.personName')}>
              <Input value={p.name} onChange={(e) => update(n, { name: e.target.value })} required />
            </Field>
            <Field label={t('admin.dislikes')} hint={t('hint.dislikes')}>
              <Input
                defaultValue={csv(p.dislikes)}
                onBlur={(e) => update(n, { dislikes: fromCsv(e.target.value) })}
              />
            </Field>
            <Button
              size="icon"
              variant="danger-ghost"
              aria-label={t('common.delete')}
              onClick={async () => {
                if (!(await confirm(deleteAsk(t, t('admin.confirmDeletePerson', { name: p.name }))))) return;
                rows.remove(n);
                set({ people: draft.people.filter((_, i) => i !== n) });
              }}
            >
              <Trash2 />
            </Button>
          </div>
          <PresenceGrid
            name={p.name}
            presence={p.presence}
            onChange={(presence) => update(n, { presence })}
          />
        </div>
      ))}
      <Button
        size="sm"
        variant="ghost"
        className="self-start text-primary"
        onClick={() =>
          set({ people: [...draft.people, { name: '', dislikes: [], presence: [...SLOT_KEYS] }] })
        }
      >
        <Plus />
        {t('admin.addPerson')}
      </Button>
    </Section>
  );
}

/** R-EQUIP-05: what the discovery engine had to leave out, to help decide what to buy. */
function MissingAppliances() {
  const t = useT();
  const { data } = useQuery({
    queryKey: ['equipment-missing'],
    queryFn: () => api.get<MissingEquipment[]>('/equipment/missing'),
  });
  if (!data) return null;
  return (
    <GroupField label={t('equipment.missingTitle')} hint={t('equipment.missingHint')}>
      {data.length === 0 ? (
        <p className="text-sm text-muted">{t('equipment.missingNone')}</p>
      ) : (
        <SortableTable<MissingEquipment>
          rows={data}
          rowKey={(r) => r.name}
          initialSort="count"
          initialDir={-1}
          columns={[
            { key: 'name', label: t('equipment.name'), value: (r) => r.name, className: 'w-44' },
            { key: 'count', label: t('equipment.count'), value: (r) => r.count, className: 'w-48 tabular' },
            {
              key: 'dishes',
              label: t('disc.dishes'),
              value: (r) => r.dishes.join(', '),
              render: (r) => (
                <span className="block truncate text-muted" title={r.dishes.join(', ')}>
                  {r.dishes.join(', ')}
                </span>
              ),
            },
          ]}
        />
      )}
    </GroupField>
  );
}

function Constraints({ draft, set }: SectionProps) {
  const t = useT();
  const num = (v: string) => (v.trim() === '' ? null : Number(v));
  return (
    <Section id="constraints" title={t('admin.constraints')} help={t('admin.constraintsHelp')}>
      <GroupField label={t('admin.equipment')} hint={t('hint.equipment')}>
        <EquipmentListEditor items={draft.equipment} onChange={(equipment) => set({ equipment })} />
      </GroupField>
      <MissingAppliances />
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t('admin.allergies')} hint={t('hint.allergies')}>
          <Input
            defaultValue={csv(draft.allergies)}
            onBlur={(e) => set({ allergies: fromCsv(e.target.value) })}
          />
        </Field>
      </div>
      <div className="grid gap-4 sm:grid-cols-3">
        <Field label={t('admin.diet')} hint={t('hint.diet')}>
          <Input value={draft.diet} onChange={(e) => set({ diet: e.target.value })} />
        </Field>
        <Field label={t('admin.budget')} hint={t('hint.budget')}>
          <Input
            type="number"
            min={0}
            value={draft.budget_per_week ?? ''}
            onChange={(e) => set({ budget_per_week: num(e.target.value) })}
          />
        </Field>
        <Field label={t('admin.kcal')} hint={t('hint.kcal')}>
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
    <Section id="engine" title={t('admin.engine')} help={t('admin.engineHelp')}>
      <div className="grid gap-x-4 gap-y-3 sm:grid-cols-2">
        <NumberField
          label={t('admin.newPerWeek')}
          hint={t('hint.newPerWeek')}
          min={0}
          max={14}
          value={draft.new_per_week}
          onChange={(new_per_week) => set({ new_per_week })}
        />
        <NumberField
          label={t('admin.platesPerWeek')}
          hint={t('hint.platesPerWeek')}
          min={0}
          max={14}
          value={draft.plates_per_week}
          onChange={(plates_per_week) => set({ plates_per_week })}
        />
        <NumberField
          label={t('admin.starchPerWeek')}
          hint={t('hint.starchPerWeek')}
          min={0}
          max={14}
          value={draft.starch_per_week}
          onChange={(starch_per_week) => set({ starch_per_week })}
        />
        <NumberField
          label={t('admin.proteinPerWeek')}
          hint={t('hint.proteinPerWeek')}
          min={0}
          max={14}
          value={draft.protein_per_week}
          onChange={(protein_per_week) => set({ protein_per_week })}
        />
        <NumberField
          label={t('admin.componentPerWeek')}
          hint={t('hint.componentPerWeek')}
          min={0}
          max={14}
          value={draft.component_per_week}
          onChange={(component_per_week) => set({ component_per_week })}
        />
        <NumberField
          label={t('admin.recentWeeks')}
          hint={t('hint.recentWeeks')}
          min={0}
          max={26}
          value={draft.recent_weeks}
          onChange={(recent_weeks) => set({ recent_weeks })}
        />
        <NumberField
          label={t('admin.ideasTotal')}
          hint={t('hint.ideasTotal')}
          min={0}
          max={30}
          value={draft.ideas_total}
          onChange={(ideas_total) => set({ ideas_total })}
        />
        <NumberField
          label={t('admin.bonus')}
          hint={t('hint.bonus')}
          min={0}
          max={14}
          value={draft.bonus_count}
          onChange={(bonus_count) => set({ bonus_count })}
        />
        <NumberField
          label={t('admin.shortlist')}
          hint={t('hint.shortlist')}
          min={10}
          max={300}
          value={draft.shortlist_size}
          onChange={(shortlist_size) => set({ shortlist_size })}
        />
        <NumberField
          label={t('admin.iterations')}
          hint={t('hint.iterations')}
          min={1}
          max={10}
          value={draft.max_iterations}
          onChange={(max_iterations) => set({ max_iterations })}
        />
      </div>
      <label className="flex items-center gap-2 text-sm font-medium">
        <Checkbox
          checked={draft.no_starch_in_a_row}
          onChange={(e) => set({ no_starch_in_a_row: e.target.checked })}
        />
        {t('admin.noStarchRow')}
      </label>
      <label className="flex items-center gap-2 text-sm font-medium">
        <Checkbox checked={draft.in_season} onChange={(e) => set({ in_season: e.target.checked })} />
        {t('admin.inSeason')}
      </label>
    </Section>
  );
}

/** One number of the configuration, with its name and its « i ». */
function NumberField({
  label,
  hint,
  value,
  min,
  max,
  step,
  onChange,
}: {
  label: string;
  hint: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange: (n: number) => void;
}) {
  return (
    <Field label={label} hint={hint}>
      <Input
        type="number"
        required
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
      />
    </Field>
  );
}

/** R-DISC-01..05: every variable of the discovery engine. */
function DiscoverySettings({ draft, set }: SectionProps) {
  const t = useT();
  const lang = useLang();
  const countries = draft.discovery_countries;
  return (
    <Section id="discovery" title={t('admin.discovery')} help={t('admin.discoveryHelp')}>
      <label className="flex items-center gap-2 text-sm font-medium">
        <Checkbox
          checked={draft.discovery_enabled}
          onChange={(e) => set({ discovery_enabled: e.target.checked })}
        />
        {t('admin.discoveryEnabled')}
      </label>
      <div className="grid gap-x-4 gap-y-3 sm:grid-cols-2">
        <NumberField
          label={t('admin.discoveryStock')}
          hint={t('hint.discoveryStock')}
          min={0}
          max={300}
          value={draft.discovery_stock}
          onChange={(discovery_stock) => set({ discovery_stock })}
        />
        <NumberField
          label={t('admin.discoveryPerDay')}
          hint={t('hint.discoveryPerDay')}
          min={1}
          max={30}
          value={draft.discovery_per_day}
          onChange={(discovery_per_day) => set({ discovery_per_day })}
        />
        <Field label={t('admin.discoveryHour')} hint={t('hint.discoveryHour')}>
          <Input
            type="time"
            required
            value={draft.discovery_hour}
            onChange={(e) => set({ discovery_hour: e.target.value })}
          />
        </Field>
        <NumberField
          label={t('admin.discoveryPages')}
          hint={t('hint.discoveryPages')}
          min={1}
          max={15}
          value={draft.discovery_pages}
          onChange={(discovery_pages) => set({ discovery_pages })}
        />
        <NumberField
          label={t('admin.discoveryMinRating')}
          hint={t('hint.discoveryMinRating')}
          min={0}
          max={5}
          step={0.1}
          value={draft.discovery_min_rating}
          onChange={(discovery_min_rating) => set({ discovery_min_rating })}
        />
        <NumberField
          label={t('admin.discoveryMinReviews')}
          hint={t('hint.discoveryMinReviews')}
          min={0}
          max={1000}
          value={draft.discovery_min_reviews}
          onChange={(discovery_min_reviews) => set({ discovery_min_reviews })}
        />
        <NumberField
          label={t('admin.discoveryIdeas')}
          hint={t('hint.discoveryIdeas')}
          min={0}
          max={100}
          value={draft.discovery_ideas_share}
          onChange={(discovery_ideas_share) => set({ discovery_ideas_share })}
        />
      </div>
      <div className="grid gap-x-4 gap-y-3 sm:grid-cols-2">
        <GroupField label={t('admin.discoveryKeywords')} hint={t('hint.discoveryKeywords')}>
          <WordListEditor
            spelling
            label={t('disc.keywordNew')}
            items={draft.discovery_keywords}
            onChange={(discovery_keywords) => set({ discovery_keywords })}
          />
        </GroupField>
        <GroupField label={t('admin.discoveryExcluded')} hint={t('hint.discoveryExcluded')}>
          <WordListEditor
            spelling
            label={t('disc.excludedNew')}
            items={draft.discovery_excluded}
            onChange={(discovery_excluded) => set({ discovery_excluded })}
          />
        </GroupField>
      </div>
      <GroupField label={t('admin.discoveryCountries')} hint={t('hint.discoveryCountries')}>
        <div className="flex flex-wrap items-center gap-2">
          {countries.map((c) => (
            <span
              key={c}
              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border bg-surface-sunken pr-1 pl-2.5 text-sm"
            >
              <Flag code={c} />
              {countryName(c, lang)}
              <Button
                size="icon-sm"
                variant="danger-ghost"
                aria-label={`${t('common.delete')} ${countryName(c, lang)}`}
                onClick={() => set({ discovery_countries: countries.filter((x) => x !== c) })}
              >
                <X />
              </Button>
            </span>
          ))}
          <Select
            className="w-52"
            aria-label={t('admin.addCountry')}
            value=""
            onChange={(e) => e.target.value && set({ discovery_countries: [...countries, e.target.value] })}
          >
            <option value="">{t('admin.addCountry')}</option>
            {countryOptions(lang)
              .filter((o) => !countries.includes(o.code))
              .map((o) => (
                <option key={o.code} value={o.code}>
                  {o.name}
                </option>
              ))}
          </Select>
        </div>
      </GroupField>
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
      <legend className="mb-1 text-sm font-medium text-muted">{title}</legend>
      {items.map((item, n) => (
        <div key={rows.keys[n]} className="grid grid-cols-[minmax(0,1fr)_170px_auto] items-center gap-2">
          <Input
            className={compactField}
            aria-label={t('shopping.item')}
            value={item.name}
            onChange={(e) => onChange(items.map((x, i) => (i === n ? { ...x, name: e.target.value } : x)))}
          />
          <Select
            className={compactField}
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
            size="icon-sm"
            variant="danger-ghost"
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
      <Button
        size="sm"
        variant="ghost"
        className="self-start text-primary"
        onClick={() => onChange([...items, { name: '', category: '' }])}
      >
        <Plus />
        {t('common.add')}
      </Button>
    </fieldset>
  );
}

function ShoppingSettings({ draft, set }: SectionProps) {
  const t = useT();
  return (
    <Section id="shopping" title={t('admin.shopping')} help={t('admin.shoppingHelp')}>
      <Field label={t('admin.categories')} hint={t('hint.categories')}>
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
    <Section id="prompts" title={t('admin.prompts')} help={t('admin.promptsHelp')}>
      {Object.entries(defaults.data).map(([key, text]) => {
        const custom = (draft.prompts[key] ?? '').trim() !== '';
        return (
          <details key={key} className="group rounded-lg border border-border open:bg-surface-sunken/30">
            <summary className="flex h-10 cursor-pointer list-none items-center gap-2 px-3 text-sm font-medium">
              <ChevronRight className="size-4 text-muted transition-transform group-open:rotate-90" />
              {t(`prompt.${key}`)}
              <Badge tone={custom ? 'primary' : 'neutral'} className="ml-auto">
                {custom ? t('admin.promptCustom') : t('admin.promptDefault')}
              </Badge>
            </summary>
            <div className="flex flex-col gap-2 px-3 pb-3">
              <Textarea
                rows={8}
                aria-label={t(`prompt.${key}`)}
                className="font-mono text-xs leading-5"
                placeholder={text}
                value={draft.prompts[key] ?? ''}
                onChange={(e) => {
                  const prompts = { ...draft.prompts, [key]: e.target.value };
                  if (!e.target.value.trim()) delete prompts[key];
                  set({ prompts });
                }}
              />
              {custom && (
                <Button
                  size="sm"
                  variant="ghost"
                  className="self-start"
                  onClick={() => {
                    const prompts = { ...draft.prompts };
                    delete prompts[key];
                    set({ prompts });
                  }}
                >
                  <RotateCcw />
                  {t('admin.promptReset')}
                </Button>
              )}
            </div>
          </details>
        );
      })}
    </Section>
  );
}

/** Per-person presence: 7 days × 2 meals as toggle chips (green = eats at home). */
function PresenceGrid({
  name,
  presence,
  onChange,
}: {
  name: string;
  presence: string[];
  onChange: (presence: string[]) => void;
}) {
  const t = useT();
  const toggle = (keys: string[], on: boolean) =>
    onChange(SLOT_KEYS.filter((k) => (keys.includes(k) ? on : presence.includes(k))));
  return (
    <div className="grid w-fit grid-cols-[auto_repeat(7,auto)] items-center gap-1 text-2xs">
      <span />
      {DAY_KEYS.map((d) => (
        <span key={d} className="text-center font-semibold text-muted uppercase">
          {t(`dayShort.${d}`)}
        </span>
      ))}
      {MEALS.map((m) => {
        const rowKeys = DAY_KEYS.map((d) => `${d}-${m}`);
        const all = rowKeys.every((k) => presence.includes(k));
        return (
          <Fragment key={m}>
            <button
              type="button"
              className="pr-2 text-left text-xs text-muted hover:text-primary"
              title={t('admin.toggleRow')}
              onClick={() => toggle(rowKeys, !all)}
            >
              {t(`meal.${m}`)}
            </button>
            {DAY_KEYS.map((d) => {
              const key = `${d}-${m}`;
              const on = presence.includes(key);
              return (
                <button
                  key={key}
                  type="button"
                  aria-pressed={on}
                  aria-label={`${name} ${t(`day.${d}`)} ${t(`meal.${m}`)}`}
                  onClick={() => toggle([key], !on)}
                  className={cn(
                    'inline-flex size-7 items-center justify-center rounded-md border transition-colors pointer-coarse:size-10',
                    on
                      ? 'border-success-border bg-success-soft text-success'
                      : 'border-border-strong bg-surface text-subtle hover:border-border-hover',
                  )}
                >
                  {on && <Check className="size-3.5" />}
                </button>
              );
            })}
          </Fragment>
        );
      })}
    </div>
  );
}

/** R-SEC-01: the key of one provider. Saved at once (not with the form), never shown back. The key of a provider
 * not saved yet: its button saves the configuration first, then the key. */
function KeyField({
  name,
  label,
  saved,
  saveConfig,
}: {
  name: string;
  label: string;
  saved: boolean;
  saveConfig: () => Promise<unknown>;
}) {
  const t = useT();
  const confirm = useConfirm();
  const lang = useLang();
  const toast = useToast();
  const qc = useQueryClient();
  const status = useQuery({ queryKey: ['secrets'], queryFn: () => api.get<SecretsStatus>('/secrets') });
  const [value, setValue] = useState('');
  const save = useMutation({
    mutationFn: async (v: string) => {
      if (!saved) await saveConfig();
      return api.put<SecretsStatus>('/secrets', { [name]: v });
    },
    onSuccess: (data, v) => {
      qc.setQueryData(['secrets'], data);
      setValue('');
      toast(v ? t('admin.keySaved', { name: label }) : t('admin.keyDeleted', { name: label }));
    },
    onError: (e) => toast(errorText(lang, e), { tone: 'error' }),
  });
  const s = status.data?.[name];
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center gap-2">
        <span className="text-sm font-medium text-muted">{t('admin.apiKey')}</span>
        {s?.set ? (
          <Badge tone="success">{t('admin.keySet', { hint: s.hint })}</Badge>
        ) : (
          <Badge>{t('admin.keyNotSet')}</Badge>
        )}
      </div>
      <div className="flex gap-2">
        <Input
          type="password"
          autoComplete="off"
          aria-label={`${t('admin.apiKey')} ${label}`}
          placeholder={s?.set ? t('admin.keyReplace') : t('admin.keyPaste')}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              if (value.trim()) save.mutate(value);
            }
          }}
        />
        <Button
          disabled={!value.trim() || save.isPending}
          title={value.trim() ? undefined : t('admin.keyPasteFirst')}
          onClick={() => save.mutate(value)}
        >
          {t('common.save')}
        </Button>
        {saved && s?.set && (
          <Button
            size="icon"
            variant="danger-ghost"
            aria-label={t('admin.keyDelete')}
            title={t('admin.keyDelete')}
            onClick={async () => {
              if (await confirm(deleteAsk(t, t('admin.confirmDeleteKey', { name: label })))) save.mutate('');
            }}
          >
            <Trash2 />
          </Button>
        )}
      </div>
      {!saved && <p className="text-xs text-subtle">{t('admin.keyAlsoSavesConfig')}</p>}
    </div>
  );
}

const AI_KINDS: AiKind[] = ['anthropic', 'openai', 'openrouter', 'openai_compatible'];
const SEARCH_KINDS: SearchKind[] = ['tavily', 'brave', 'searxng'];

/** A new provider id: its kind, then -2, -3… when taken (lowercase letters, digits and dashes). */
function newId(kind: string, taken: string[]): string {
  const base = kind.replace(/_/g, '-');
  let id = base;
  for (let n = 2; taken.includes(id); n++) id = `${base}-${n}`;
  return id;
}

function ProviderAvatar({ name }: { name: string }) {
  return (
    <span className="inline-flex size-8 shrink-0 items-center justify-center rounded-md bg-primary-soft text-sm font-semibold text-primary">
      {(name.trim()[0] ?? '?').toUpperCase()}
    </span>
  );
}

/** R-AI-01 / R-AI-02: AI providers (each with its key), and the model used by the engine. */
function AiSection({ draft, set, saved, saveConfig }: ProviderSectionProps) {
  const t = useT();
  const confirm = useConfirm();
  const lang = useLang();
  const toast = useToast();
  const savedIds = new Set(saved.ai_providers.map((p) => p.id));
  const provider = draft.ai_providers.find((p) => p.id === draft.ai_model.provider_id);
  const models = useMutation({
    mutationFn: (id: string) => api.get<{ id: string; name: string }[]>(`/ai/providers/${id}/models`),
    onSuccess: (list) => toast(t('admin.modelsLoaded', { count: list.length })),
    onError: (e) => toast(errorText(lang, e), { tone: 'error' }),
  });
  const update = (id: string, patch: Partial<AiProvider>) =>
    set({ ai_providers: draft.ai_providers.map((p) => (p.id === id ? { ...p, ...patch } : p)) });
  const add = (kind: AiKind) => {
    const id = newId(
      kind,
      draft.ai_providers.map((p) => p.id),
    );
    set({ ai_providers: [...draft.ai_providers, { id, kind, name: t(`aiKind.${kind}`), base_url: '' }] });
  };
  const loaded = models.data && models.variables === draft.ai_model.provider_id ? models.data : [];
  return (
    <Section id="ai" title={t('admin.ai')} help={t('admin.aiHelp')}>
      <div className="grid gap-x-4 gap-y-3 rounded-lg bg-surface-sunken/50 p-3 sm:grid-cols-[200px_minmax(0,1fr)]">
        <Field label={t('admin.aiProvider')} hint={t('hint.aiProvider')}>
          <Select
            value={draft.ai_model.provider_id}
            onChange={(e) => set({ ai_model: { provider_id: e.target.value, model: '' } })}
          >
            {!provider && <option value="">—</option>}
            {draft.ai_providers.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t('admin.model')} hint={t('hint.model')}>
          <div className="flex gap-2">
            <Input
              list="ai-models"
              value={draft.ai_model.model}
              placeholder={provider?.kind === 'anthropic' ? 'claude-opus-5-5' : t('admin.modelPlaceholder')}
              onChange={(e) => set({ ai_model: { ...draft.ai_model, model: e.target.value } })}
            />
            <datalist id="ai-models">
              {loaded.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </datalist>
            <Button
              disabled={!provider || !savedIds.has(provider.id) || models.isPending}
              title={t('admin.loadModelsHint')}
              onClick={() => provider && models.mutate(provider.id)}
            >
              {models.isPending ? <Loader2 className="animate-spin" /> : <RefreshCw />}
              {t('admin.loadModels')}
            </Button>
          </div>
        </Field>
      </div>
      <ul className="flex flex-col gap-3">
        {draft.ai_providers.map((p) => (
          <li key={p.id} className="flex flex-col gap-3 rounded-lg border border-border p-3">
            <div className="flex items-center gap-3">
              <ProviderAvatar name={p.name} />
              <div className="grid min-w-0 flex-1 gap-x-3 gap-y-2 sm:grid-cols-2">
                <Field label={t('admin.providerName')} hint={t('hint.providerName')}>
                  <Input value={p.name} onChange={(e) => update(p.id, { name: e.target.value })} required />
                </Field>
                <div className="flex flex-col gap-1">
                  <span className="text-sm font-medium text-muted">{t('admin.providerKind')}</span>
                  <span className="flex h-9 items-center gap-2 text-sm">
                    {t(`aiKind.${p.kind}`)}
                    {p.id === draft.ai_model.provider_id && <Badge tone="primary">{t('admin.inUse')}</Badge>}
                  </span>
                </div>
              </div>
              <Button
                size="icon"
                variant="danger-ghost"
                className="self-start"
                aria-label={t('common.delete')}
                disabled={p.id === draft.ai_model.provider_id}
                title={p.id === draft.ai_model.provider_id ? t('admin.providerInUse') : t('common.delete')}
                onClick={async () => {
                  if (await confirm(deleteAsk(t, t('admin.confirmDeleteProvider', { name: p.name }))))
                    set({ ai_providers: draft.ai_providers.filter((x) => x.id !== p.id) });
                }}
              >
                <Trash2 />
              </Button>
            </div>
            {p.kind === 'openai_compatible' && (
              <Field label={t('admin.baseUrl')} hint={t('hint.baseUrl')}>
                <Input
                  type="url"
                  required
                  placeholder="https://llm.example.test/v1"
                  value={p.base_url}
                  onChange={(e) => update(p.id, { base_url: e.target.value })}
                />
              </Field>
            )}
            <KeyField name={`ai:${p.id}`} label={p.name} saved={savedIds.has(p.id)} saveConfig={saveConfig} />
          </li>
        ))}
      </ul>
      <AddMenu kinds={AI_KINDS} label={(k) => t(`aiKind.${k}`)} onAdd={add} />
      <label className="flex items-start gap-2 text-sm">
        <Checkbox
          className="mt-0.5"
          checked={draft.claude_web_search}
          onChange={(e) => set({ claude_web_search: e.target.checked })}
        />
        <span>
          {t('admin.claudeWebSearch')}
          <span className="block text-xs text-muted">{t('hint.claudeWebSearch')}</span>
        </span>
      </label>
    </Section>
  );
}

/** « + OpenAI », « + OpenRouter »… one small button per kind. */
function AddMenu<K extends string>({
  kinds,
  label,
  onAdd,
}: {
  kinds: K[];
  label: (k: K) => string;
  onAdd: (k: K) => void;
}) {
  const t = useT();
  return (
    <div className="flex flex-wrap items-center gap-1">
      <span className="mr-1 text-sm text-muted">{t('common.add')} :</span>
      {kinds.map((k) => (
        <Button key={k} size="sm" variant="ghost" className="text-primary" onClick={() => onAdd(k)}>
          <Plus />
          {label(k)}
        </Button>
      ))}
    </div>
  );
}

/** R-SEARCH-01: internet search providers; every enabled one is queried by the engine. */
function SearchSection({ draft, set, saved, saveConfig }: ProviderSectionProps) {
  const t = useT();
  const confirm = useConfirm();
  const savedIds = new Set(saved.search_providers.map((p) => p.id));
  const update = (id: string, patch: Partial<SearchProvider>) =>
    set({ search_providers: draft.search_providers.map((p) => (p.id === id ? { ...p, ...patch } : p)) });
  const add = (kind: SearchKind) => {
    const id = newId(
      kind,
      draft.search_providers.map((p) => p.id),
    );
    set({
      search_providers: [
        ...draft.search_providers,
        { id, kind, name: t(`searchKind.${kind}`), url: '', enabled: true },
      ],
    });
  };
  return (
    <Section id="search" title={t('admin.search')} help={t('admin.searchHelp')}>
      {draft.search_providers.length === 0 && (
        <EmptyState icon={<Globe />}>{t('admin.searchEmpty')}</EmptyState>
      )}
      <ul className="flex flex-col gap-3">
        {draft.search_providers.map((p) => (
          <li
            key={p.id}
            className={cn(
              'flex flex-col gap-3 rounded-lg border border-border p-3',
              !p.enabled && 'opacity-70',
            )}
          >
            <div className="flex items-center gap-3">
              <ProviderAvatar name={p.name} />
              <div className="min-w-0 flex-1">
                <Input
                  aria-label={t('admin.providerName')}
                  className={cn(compactField, 'max-w-72 font-medium')}
                  value={p.name}
                  onChange={(e) => update(p.id, { name: e.target.value })}
                  required
                />
                <span className="mt-0.5 block text-xs text-muted">{t(`searchKind.${p.kind}`)}</span>
              </div>
              <label className="flex items-center gap-2 text-sm">
                <Checkbox checked={p.enabled} onChange={(e) => update(p.id, { enabled: e.target.checked })} />
                {t('admin.enabled')}
              </label>
              <Button
                size="icon"
                variant="danger-ghost"
                aria-label={t('common.delete')}
                onClick={async () => {
                  if (await confirm(deleteAsk(t, t('admin.confirmDeleteProvider', { name: p.name }))))
                    set({ search_providers: draft.search_providers.filter((x) => x.id !== p.id) });
                }}
              >
                <Trash2 />
              </Button>
            </div>
            {p.kind === 'searxng' ? (
              <Field label={t('admin.searxngUrl')} hint={t('hint.searxngUrl')}>
                <Input
                  type="url"
                  required
                  placeholder="https://search.example.test"
                  value={p.url}
                  onChange={(e) => update(p.id, { url: e.target.value })}
                />
              </Field>
            ) : (
              <KeyField
                name={`search:${p.id}`}
                label={p.name}
                saved={savedIds.has(p.id)}
                saveConfig={saveConfig}
              />
            )}
          </li>
        ))}
      </ul>
      <AddMenu kinds={SEARCH_KINDS} label={(k) => t(`searchKind.${k}`)} onAdd={add} />
    </Section>
  );
}

function Tokens() {
  const t = useT();
  const confirm = useConfirm();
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
    <Section id="tokens" title={t('admin.tokens')} help={t('admin.tokensHelp')} note={t('admin.savedAtOnce')}>
      <div className="flex flex-wrap items-end gap-2">
        <Field label={t('admin.tokenName')} hint={t('hint.tokenName')} className="w-56">
          <Input value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label={t('admin.tokenScope')} hint={t('hint.tokenScope')} className="w-44">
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
        <div className="flex items-start gap-2 rounded-lg border border-success-border bg-success-soft p-3 text-sm text-success">
          <p className="flex-1">
            {t('admin.tokenOnce')} <code className="font-mono break-all">{created}</code>
          </p>
          <CopyButton text={created} />
        </div>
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
            className: 'w-14 text-right',
            render: (r) => (
              <Button
                size="icon-sm"
                variant="danger-ghost"
                aria-label={t('common.delete')}
                onClick={async () => {
                  if (await confirm(deleteAsk(t, t('admin.confirmDeleteToken', { name: r.name }))))
                    remove.mutate(r.id);
                }}
              >
                <Trash2 />
              </Button>
            ),
          },
        ]}
      />
    </Section>
  );
}

function CopyButton({ text }: { text: string }) {
  const t = useT();
  const [copied, setCopied] = useState(false);
  return (
    <Button
      size="sm"
      variant="success-outline"
      onClick={async () => {
        await navigator.clipboard.writeText(text);
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
      }}
    >
      {copied ? <Check /> : <Copy />}
      {copied ? t('common.copied') : t('common.copy')}
    </Button>
  );
}
