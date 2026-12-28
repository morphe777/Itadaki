import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocation, useNavigate } from '@tanstack/react-router';
import { Check, ChevronRight, Copy, Download, Loader2, Plus, RotateCcw, Trash2, X } from 'lucide-react';
import { Fragment, useEffect, useRef, useState } from 'react';
import { EquipmentListEditor } from '@/components/Equipment';
import { countryName, countryOptions, Flag } from '@/components/Flag';
import { PageHeader } from '@/components/PageHeader';
import { PROFILE_ICONS, ProfileIcon } from '@/components/ProfileIcon';
import { TagMerge } from '@/components/TagMerge';
import { TypicalWeekTable } from '@/components/TypicalWeekTable';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/card';
import { deleteAsk, useConfirm } from '@/components/ui/confirm';
import { Checkbox, compactField, Field, GroupField, Input, Select, Textarea } from '@/components/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { SortableTable } from '@/components/ui/sortable-table';
import { useToast } from '@/components/ui/toast';
import { Tip } from '@/components/ui/tooltip';
import { WordListEditor } from '@/components/WordListEditor';
import { errorText, useLang, useT } from '@/i18n';
import {
  type ApiToken,
  type AppConfig,
  api,
  DAY_KEYS,
  type ListItem,
  MEALS,
  type MissingEquipment,
  type Person,
  type Profile,
  SLOT_KEYS,
  type Store,
} from '@/lib/api';
import { useConfig, useSaveConfig } from '@/lib/hooks';
import { useRowKeys } from '@/lib/rowKeys';
import { bullets, cn, formatDate } from '@/lib/utils';
import extension from '../../../extension/manifest.json';
import { AiSection, SearchSection } from './admin/Providers';
import { Section } from './admin/Section';
import { SecuritySection } from './admin/Security';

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
  home: [
    'general',
    'typicalWeek',
    'profiles',
    'people',
    'constraints',
    'engine',
    'discovery',
    'shopping',
    'stores',
  ],
  technical: ['ai', 'search', 'prompts', 'notifications', 'security', 'tokens', 'extension'],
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
  // What the draft started from. The AI and search blocks save at once: the other changes of the page stay unsaved.
  const base = useRef<AppConfig | null>(null);
  useEffect(() => {
    const next = config.data;
    if (!next) return;
    const from = base.current;
    base.current = next;
    setDraft((d) => {
      if (!d || !from) return structuredClone(next);
      const kept = (Object.keys(next) as (keyof AppConfig)[]).filter(
        (k) => JSON.stringify(d[k]) !== JSON.stringify(from[k]),
      );
      return { ...structuredClone(next), ...Object.fromEntries(kept.map((k) => [k, d[k]])) };
    });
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
  const submit = () => {
    const before = base.current;
    base.current = draft; // all of it is sent: what comes back replaces it
    save.mutate(draft, {
      onSuccess: () => toast(t('admin.saved')),
      onError: (e) => {
        base.current = before;
        toast(errorText(lang, e), { tone: 'error' });
      },
    });
  };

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
          className="flex w-full min-w-0 flex-col"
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
              <Profiles draft={draft} set={set} />
              <People draft={draft} set={set} />
              <Constraints draft={draft} set={set} />
              <Engine draft={draft} set={set} />
              <DiscoverySettings draft={draft} set={set} />
              <ShoppingSettings draft={draft} set={set} />
              <Stores draft={draft} set={set} />
            </>
          ) : (
            <>
              <AiSection saved={config.data} />
              <SearchSection saved={config.data} />
              <Prompts draft={draft} set={set} />
              <Notifications draft={draft} set={set} />
              <SecuritySection />
              <Tokens />
              <ExtensionSection />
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
  return (
    <Section id="typicalWeek" title={t('admin.typicalWeek')} help={t('admin.typicalWeekHelp')}>
      <TypicalWeekTable
        value={draft.typical_week}
        people={draft.people}
        profiles={draft.profiles}
        onChange={(typical_week) => set({ typical_week })}
      />
    </Section>
  );
}

/** R-WEEK-07: the profiles of the meals, and what the menu AI is told about each. */
function Profiles({ draft, set }: SectionProps) {
  const t = useT();
  const confirm = useConfirm();
  const update = (id: string, patch: Partial<Profile>) =>
    set({ profiles: draft.profiles.map((p) => (p.id === id ? { ...p, ...patch } : p)) });
  return (
    <Section id="profiles" title={t('admin.profiles')} help={t('admin.profilesHelp')}>
      {draft.profiles.map((p) => (
        <div
          key={p.id}
          className="grid items-end gap-3 sm:grid-cols-[auto_160px_minmax(0,1fr)_auto]"
          data-testid="profile-row"
        >
          <Popover>
            <PopoverTrigger asChild>
              <Button size="icon" aria-label={t('admin.profileIcon', { name: p.name })}>
                <ProfileIcon icon={p.icon} />
              </Button>
            </PopoverTrigger>
            <PopoverContent align="start" className="grid w-auto grid-cols-5 gap-1 p-2">
              {Object.keys(PROFILE_ICONS).map((icon) => (
                <Button
                  key={icon}
                  size="icon"
                  variant={icon === p.icon ? 'primary' : 'ghost'}
                  aria-label={icon}
                  aria-pressed={icon === p.icon}
                  onClick={() => update(p.id, { icon })}
                >
                  <ProfileIcon icon={icon} />
                </Button>
              ))}
            </PopoverContent>
          </Popover>
          <Field label={t('admin.profileName')}>
            <Input
              value={p.name}
              maxLength={40}
              required
              onChange={(e) => update(p.id, { name: e.target.value })}
            />
          </Field>
          <Field label={t('admin.profileInstruction')} hint={t('hint.profileInstruction')}>
            <Input
              value={p.instruction}
              maxLength={500}
              onChange={(e) => update(p.id, { instruction: e.target.value })}
            />
          </Field>
          <Button
            size="icon"
            variant="danger-ghost"
            aria-label={`${t('common.delete')} : ${p.name}`}
            onClick={async () => {
              if (!(await confirm(deleteAsk(t, t('admin.confirmDeleteProfile', { name: p.name }))))) return;
              set({ profiles: draft.profiles.filter((x) => x.id !== p.id) });
            }}
          >
            <Trash2 />
          </Button>
        </div>
      ))}
      <Button
        size="sm"
        variant="ghost"
        className="self-start text-primary"
        disabled={draft.profiles.length >= 20}
        onClick={() =>
          set({
            profiles: [
              ...draft.profiles,
              { id: `p-${Date.now().toString(36)}`, name: '', icon: 'heart', instruction: '' },
            ],
          })
        }
      >
        <Plus />
        {t('admin.addProfile')}
      </Button>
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
                <Tip title={r.name} label={bullets(r.dishes, (n) => t('tip.more', { n }))}>
                  <span className="block truncate text-muted">{r.dishes.join(', ')}</span>
                </Tip>
              ),
            },
          ]}
        />
      )}
    </GroupField>
  );
}

/** An empty field is « no value ». */
const num = (v: string) => (v.trim() === '' ? null : Number(v));

function Constraints({ draft, set }: SectionProps) {
  const t = useT();
  return (
    <Section id="constraints" title={t('admin.constraints')} help={t('admin.constraintsHelp')}>
      <GroupField label={t('admin.equipment')} hint={t('hint.equipment')}>
        <EquipmentListEditor items={draft.equipment} onChange={(equipment) => set({ equipment })} />
      </GroupField>
      <MissingAppliances />
      <GroupField label={t('recipes.tags')} hint={t('hint.tagMerge')}>
        <TagMerge />
      </GroupField>
      <div className="grid gap-x-4 gap-y-3 sm:grid-cols-2">
        <Field label={t('admin.allergies')} hint={t('hint.allergies')}>
          <Input
            defaultValue={csv(draft.allergies)}
            onBlur={(e) => set({ allergies: fromCsv(e.target.value) })}
          />
        </Field>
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
        <Field label={t('admin.platesPercent')} hint={t('hint.platesPercent')}>
          <Input
            type="number"
            min={0}
            max={100}
            placeholder={t('admin.platesFree')}
            value={draft.plates_percent ?? ''}
            onChange={(e) => set({ plates_percent: num(e.target.value) })}
          />
        </Field>
        <NumberField
          label={t('admin.newPlatesPerWeek')}
          hint={t('hint.newPlatesPerWeek')}
          min={0}
          max={14}
          value={draft.new_plates_per_week}
          onChange={(new_plates_per_week) => set({ new_plates_per_week })}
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
  step?: number | 'any';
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

/** R-STORE-01, R-ORDER-01, R-PACK-01, R-AUDIT-01: the stores, and the settings of the products. */
function Stores({ draft, set }: SectionProps) {
  const t = useT();
  const rows = useRowKeys(draft.stores.length);
  const change = (n: number, patch: Partial<Store>) =>
    set({ stores: draft.stores.map((s, i) => (i === n ? { ...s, ...patch } : s)) });
  const add = () => {
    let n = draft.stores.length + 1;
    while (draft.stores.some((s) => s.id === `store-${n}`)) n += 1;
    const blank = {
      id: `store-${n}`,
      name: '',
      domain: '',
      search_url: '',
      enabled: true,
      min_order: 0,
      fee: 0,
    };
    set({ stores: [...draft.stores, blank] });
  };
  return (
    <Section id="stores" title={t('admin.stores')} help={t('admin.storesHelp')}>
      {draft.stores.map((s, n) => (
        <fieldset
          key={rows.keys[n]}
          className="grid items-end gap-3 border-b border-border pb-4 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_110px_110px_auto]"
        >
          <legend className="sr-only">{s.name || t('admin.storeNew')}</legend>
          <Field label={t('recipes.name')}>
            <Input
              value={s.name}
              required
              maxLength={60}
              onChange={(e) => change(n, { name: e.target.value })}
            />
          </Field>
          <Field label={t('admin.storeDomain')} hint={t('hint.storeDomain')}>
            <Input
              value={s.domain}
              placeholder="magasin.fr"
              onChange={(e) =>
                change(n, {
                  domain: e.target.value
                    .trim()
                    .toLowerCase()
                    .replace(/^https?:\/\/(www\.)?|\/.*$/g, ''),
                })
              }
            />
          </Field>
          <Field label={t('admin.storeMin')} hint={t('hint.storeMin')}>
            <Input
              type="number"
              min={0}
              step="any"
              value={s.min_order}
              onChange={(e) => change(n, { min_order: Number(e.target.value) })}
            />
          </Field>
          <Field label={t('admin.storeFee')} hint={t('hint.storeFee')}>
            <Input
              type="number"
              min={0}
              step="any"
              value={s.fee}
              onChange={(e) => change(n, { fee: Number(e.target.value) })}
            />
          </Field>
          <div className="flex h-9 items-center gap-3">
            <label className="flex items-center gap-2 text-sm">
              <Checkbox checked={s.enabled} onChange={(e) => change(n, { enabled: e.target.checked })} />
              {t('admin.storeUsed')}
            </label>
            <Button
              size="icon-sm"
              variant="danger-ghost"
              aria-label={`${t('common.delete')} ${s.name}`}
              onClick={() => {
                rows.remove(n);
                set({ stores: draft.stores.filter((_, i) => i !== n) });
              }}
            >
              <Trash2 />
            </Button>
          </div>
        </fieldset>
      ))}
      <Button size="sm" variant="ghost" className="self-start text-primary" onClick={add}>
        <Plus />
        {t('common.add')}
      </Button>
      <div className="grid gap-4 sm:grid-cols-3">
        <NumberField
          label={t('admin.secondOrder')}
          hint={t('hint.secondOrder')}
          min={0}
          max={500}
          step="any"
          value={draft.second_order_saving}
          onChange={(second_order_saving) => set({ second_order_saving })}
        />
        <NumberField
          label={t('admin.packMissing')}
          hint={t('hint.packMissing')}
          min={0}
          max={50}
          value={draft.pack_missing}
          onChange={(pack_missing) => set({ pack_missing })}
        />
        <NumberField
          label={t('admin.auditProducts')}
          hint={t('hint.auditProducts')}
          min={1}
          max={100}
          value={draft.audit_products}
          onChange={(audit_products) => set({ audit_products })}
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
            <Tip title={t(`meal.${m}`)} label={t('admin.toggleRow')}>
              <button
                type="button"
                className="pr-2 text-left text-xs text-muted hover:text-primary"
                onClick={() => toggle(rowKeys, !all)}
              >
                {t(`meal.${m}`)}
              </button>
            </Tip>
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

/** R-EXT-01: installed once from here; it then updates itself. */
function ExtensionSection() {
  const t = useT();
  const steps = ['Unzip', 'Open', 'Load', 'Settings'] as const;
  return (
    <Section id="extension" title={t('admin.extension')} help={t('admin.extensionHelp')}>
      <div>
        <Button onClick={() => location.assign('/api/extension.zip')}>
          <Download />
          {t('admin.extensionDownload', { version: extension.version })}
        </Button>
      </div>
      <ol className="flex list-decimal flex-col gap-2 pl-5 text-sm">
        {steps.map((s) => (
          <li key={s}>
            {t(`admin.extension${s}`)}
            {s === 'Open' && (
              <span className="ml-2 inline-flex items-center gap-1 align-middle">
                <code className="font-mono">chrome://extensions</code>
                <CopyButton text="chrome://extensions" />
              </span>
            )}
          </li>
        ))}
      </ol>
      <p className="text-sm text-muted">{t('admin.extensionUpdate')}</p>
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
