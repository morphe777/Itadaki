import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, Globe, Loader2, Pencil, Plus, RefreshCw, Trash2 } from 'lucide-react';
import { useId, useState } from 'react';
import { createPortal } from 'react-dom';
import { Button } from '@/components/ui/button';
import { Badge, EmptyState } from '@/components/ui/card';
import { deleteAsk, useConfirm } from '@/components/ui/confirm';
import { Dialog } from '@/components/ui/dialog';
import { Checkbox, Field, Input, Select } from '@/components/ui/input';
import { type Column, SortableTable } from '@/components/ui/sortable-table';
import { useToast } from '@/components/ui/toast';
import { Tip } from '@/components/ui/tooltip';
import { errorText, useLang, useT } from '@/i18n';
import {
  type AiKind,
  type AiProvider,
  type AppConfig,
  api,
  type SearchKind,
  type SearchMode,
  type SearchProvider,
  type SecretsStatus,
} from '@/lib/api';
import { useChanged, useSaveConfig } from '@/lib/hooks';
import { Section } from './Section';

const AI_KINDS: AiKind[] = ['anthropic', 'openai', 'openrouter', 'openai_compatible'];
const SEARCH_KINDS: SearchKind[] = ['tavily', 'brave', 'searxng'];
const SEARCH_MODES: SearchMode[] = ['all', 'rotate', 'first'];

/** A new provider id: its kind, then -2, -3… when taken (lowercase letters, digits and dashes). */
function newId(kind: string, taken: string[]): string {
  const base = kind.replace(/_/g, '-');
  let id = base;
  for (let n = 2; taken.includes(id); n++) id = `${base}-${n}`;
  return id;
}

/** The item with its new values, at its place; at the end when it is new. */
const put = <T extends { id: string }>(list: T[], item: T): T[] =>
  list.some((x) => x.id === item.id) ? list.map((x) => (x.id === item.id ? item : x)) : [...list, item];

const useSecrets = () =>
  useQuery({ queryKey: ['secrets'], queryFn: () => api.get<SecretsStatus>('/secrets') });

/** Both blocks save at once: a change of the configuration, then the key when one was typed (R-SEC-01). */
function useSaveProviders(saved: AppConfig) {
  const t = useT();
  const lang = useLang();
  const toast = useToast();
  const qc = useQueryClient();
  const config = useSaveConfig();
  return useMutation({
    mutationFn: async ({
      patch,
      key,
    }: {
      patch?: Partial<AppConfig>;
      key?: { name: string; value: string };
    }) => {
      if (patch) await config.mutateAsync({ ...saved, ...patch });
      if (key) await api.put<SecretsStatus>('/secrets', { [key.name]: key.value });
    },
    onSuccess: () => toast(t('admin.saved')),
    onError: (e) => toast(errorText(lang, e), { tone: 'error' }),
    onSettled: () => {
      qc.invalidateQueries({ queryKey: ['secrets'] });
      qc.invalidateQueries({ queryKey: ['meta'] });
    },
  });
}
type Save = ReturnType<typeof useSaveProviders>;

function KeyBadge({ status }: { status?: { set: boolean; hint: string } }) {
  const t = useT();
  if (!status) return null;
  return status.set ? <Badge tone="success">{status.hint}</Badge> : <Badge>{t('admin.keyNotSet')}</Badge>;
}

function RowActions({
  name,
  locked,
  onEdit,
  onDelete,
}: {
  name: string;
  /** Why it cannot be deleted. */
  locked?: string;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const t = useT();
  const confirm = useConfirm();
  return (
    <span className="inline-flex gap-1">
      <Button size="icon-sm" variant="ghost" aria-label={t('admin.editProvider', { name })} onClick={onEdit}>
        <Pencil />
      </Button>
      <Tip title={t('common.delete')} label={locked ?? t('tip.providerDelete')}>
        <span>
          <Button
            size="icon-sm"
            variant="danger-ghost"
            aria-label={t('admin.deleteProvider', { name })}
            disabled={!!locked}
            onClick={async () => {
              if (await confirm(deleteAsk(t, t('admin.confirmDeleteProvider', { name })))) onDelete();
            }}
          >
            <Trash2 />
          </Button>
        </span>
      </Tip>
    </span>
  );
}

/** The window of a provider. Outside the form of the page: its own Enter and its own « Save ». */
function ProviderDialog({
  title,
  changed,
  saving,
  onSave,
  onClose,
  children,
}: {
  title: string;
  changed: boolean;
  saving: boolean;
  onSave: () => void;
  onClose: () => void;
  children: React.ReactNode;
}) {
  const t = useT();
  const id = useId();
  return createPortal(
    <Dialog
      open
      onClose={onClose}
      onOutside={() => {
        // R-DIALOG-01: saves what was changed; a missing field keeps the window open.
        if (changed) (document.getElementById(id) as HTMLFormElement).requestSubmit();
        else onClose();
      }}
      title={title}
      className="w-[min(560px,calc(100vw-32px))]"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" form={id} variant="primary" disabled={saving}>
            {t('common.save')}
          </Button>
        </>
      }
    >
      <form
        id={id}
        className="flex flex-col gap-4"
        onKeyDown={(e) => e.stopPropagation()}
        onSubmit={(e) => {
          e.preventDefault();
          e.stopPropagation(); // React sends it to the form of the page too
          if (!saving) onSave();
        }}
      >
        {children}
      </form>
    </Dialog>,
    document.body,
  );
}

/** Type and name of a provider. The type is chosen once; the name follows it until it is typed. */
function KindAndName<K extends string>({
  kinds,
  kind,
  label,
  name,
  isNew,
  onKind,
  onName,
}: {
  kinds: K[];
  kind: K;
  label: (k: K) => string;
  name: string;
  isNew: boolean;
  onKind: (k: K) => void;
  onName: (name: string) => void;
}) {
  const t = useT();
  return (
    <div className="grid gap-x-4 gap-y-3 sm:grid-cols-2">
      <Field label={t('admin.providerKind')}>
        <Select value={kind} disabled={!isNew} onChange={(e) => onKind(e.target.value as K)}>
          {kinds.map((k) => (
            <option key={k} value={k}>
              {label(k)}
            </option>
          ))}
        </Select>
      </Field>
      <Field label={t('admin.providerName')} hint={t('hint.providerName')}>
        <Input required maxLength={60} value={name} onChange={(e) => onName(e.target.value)} />
      </Field>
    </div>
  );
}

/** R-SEC-01: a stored key is never shown back. Left empty, it stays. */
function KeyInput({
  name,
  label,
  value,
  onChange,
  save,
}: {
  name: string;
  label: string;
  value: string;
  onChange: (v: string) => void;
  save: Save;
}) {
  const t = useT();
  const confirm = useConfirm();
  const status = useSecrets().data?.[name];
  return (
    <div className="flex items-end gap-2">
      <Field label={t('admin.apiKey')} hint={t('hint.apiKey')} className="flex-1">
        <Input
          type="password"
          autoComplete="off"
          placeholder={status?.set ? t('admin.keyKeep', { hint: status.hint }) : t('admin.keyPaste')}
          value={value}
          onChange={(e) => onChange(e.target.value)}
        />
      </Field>
      {status?.set && (
        <Tip title={t('admin.keyDelete')} label={t('tip.keyDelete')}>
          <Button
            size="icon"
            variant="danger-ghost"
            aria-label={t('admin.keyDelete')}
            onClick={async () => {
              if (await confirm(deleteAsk(t, t('admin.confirmDeleteKey', { name: label }))))
                save.mutate({ key: { name, value: '' } });
            }}
          >
            <Trash2 />
          </Button>
        </Tip>
      )}
    </div>
  );
}

const keyOf = (name: string, value: string) => (value.trim() ? { name, value: value.trim() } : undefined);

function AiDialog({
  saved,
  provider,
  onClose,
}: {
  saved: AppConfig;
  provider?: AiProvider;
  onClose: () => void;
}) {
  const t = useT();
  const lang = useLang();
  const toast = useToast();
  const save = useSaveProviders(saved);
  const secrets = useSecrets();
  const blank = (kind: AiKind): AiProvider => ({
    id: newId(
      kind,
      saved.ai_providers.map((p) => p.id),
    ),
    kind,
    name: t(`aiKind.${kind}`),
    base_url: '',
    model: '',
  });
  const [p, setP] = useState<AiProvider>(provider ?? blank('openai_compatible'));
  const [key, setKey] = useState('');
  const changed = useChanged([p, key]);
  const secret = `ai:${p.id}`;
  const models = useMutation({
    mutationFn: () => api.post<{ id: string; name: string }[]>('/ai/models', { provider: p, key }),
    onSuccess: (list) => toast(t('admin.modelsLoaded', { count: list.length })),
    onError: (e) => toast(errorText(lang, e), { tone: 'error' }),
  });
  const hasKey = !!key.trim() || !!secrets.data?.[secret]?.set;
  const ready = hasKey && !!p.name.trim() && (p.kind !== 'openai_compatible' || !!p.base_url.trim());
  const listId = useId();
  return (
    <ProviderDialog
      title={provider ? provider.name : t('admin.addProvider')}
      changed={changed}
      saving={save.isPending}
      onClose={onClose}
      onSave={() =>
        save.mutate(
          {
            patch: {
              ai_providers: put(saved.ai_providers, p),
              ...(saved.ai_model.provider_id === p.id && {
                ai_model: { provider_id: p.id, model: p.model },
              }),
            },
            key: keyOf(secret, key),
          },
          { onSuccess: onClose },
        )
      }
    >
      <KindAndName
        kinds={AI_KINDS}
        kind={p.kind}
        label={(k) => t(`aiKind.${k}`)}
        name={p.name}
        isNew={!provider}
        onKind={(kind) => {
          const next = blank(kind);
          setP(p.name === t(`aiKind.${p.kind}`) ? next : { ...next, name: p.name });
          models.reset();
        }}
        onName={(name) => setP({ ...p, name })}
      />
      {p.kind === 'openai_compatible' && (
        <Field label={t('admin.baseUrl')} hint={t('hint.baseUrl')}>
          <Input
            type="url"
            required
            pattern="https?://.+"
            placeholder="https://llm.example.test/v1"
            value={p.base_url}
            onChange={(e) => setP({ ...p, base_url: e.target.value })}
          />
        </Field>
      )}
      <KeyInput name={secret} label={p.name} value={key} onChange={setKey} save={save} />
      <div className="flex items-end gap-2">
        <Field label={t('admin.model')} hint={t('hint.model')} className="flex-1">
          <Input
            list={listId}
            value={p.model}
            placeholder={t('admin.modelPlaceholder')}
            onChange={(e) => setP({ ...p, model: e.target.value.trim() })}
          />
        </Field>
        <datalist id={listId}>
          {models.data?.map((m) => (
            <option key={m.id} value={m.id}>
              {m.name}
            </option>
          ))}
        </datalist>
        <Tip title={t('admin.loadModels')} label={t('admin.loadModelsHint')}>
          <span className="shrink-0">
            <Button disabled={!ready || models.isPending} onClick={() => models.mutate()}>
              {models.isPending ? <Loader2 className="animate-spin" /> : <RefreshCw />}
              {t('admin.loadModels')}
            </Button>
          </span>
        </Tip>
      </div>
    </ProviderDialog>
  );
}

/** The provider being edited, « new » for one to add. */
type Editing<T> = T | 'new' | null;

/** R-AI-01 / R-AI-02: the AI providers, each with its key and its model, and the one in use. */
export function AiSection({ saved }: { saved: AppConfig }) {
  const t = useT();
  const save = useSaveProviders(saved);
  const secrets = useSecrets().data;
  const [editing, setEditing] = useState<Editing<AiProvider>>(null);
  const used = (p: AiProvider) => p.id === saved.ai_model.provider_id;
  const columns: Column<AiProvider>[] = [
    {
      key: 'used',
      label: t('admin.inUse'),
      value: (p) => (used(p) ? 0 : 1),
      className: 'w-20',
      render: (p) => {
        const ready = !!p.model && !!secrets?.[`ai:${p.id}`]?.set;
        return (
          <Tip title={t('admin.inUse')} label={t(ready || used(p) ? 'hint.aiProvider' : 'admin.useNeeds')}>
            <span className="flex w-fit">
              <input
                type="radio"
                name="ai-in-use"
                className="size-4 cursor-pointer accent-primary disabled:cursor-default pointer-coarse:size-5"
                aria-label={t('admin.useProvider', { name: p.name })}
                checked={used(p)}
                disabled={(!ready && !used(p)) || save.isPending}
                onChange={() => save.mutate({ patch: { ai_model: { provider_id: p.id, model: p.model } } })}
              />
            </span>
          </Tip>
        );
      },
    },
    {
      key: 'name',
      label: t('admin.name'),
      value: (p) => p.name,
      render: (p) => <span className="block truncate font-medium">{p.name}</span>,
    },
    {
      key: 'kind',
      label: t('admin.providerKind'),
      value: (p) => t(`aiKind.${p.kind}`),
      className: 'hidden w-44 lg:table-cell',
    },
    {
      key: 'model',
      label: t('admin.model'),
      value: (p) => p.model || null,
      render: (p) => <span className="block truncate text-muted">{p.model || '—'}</span>,
    },
    {
      key: 'key',
      label: t('admin.key'),
      value: (p) => (secrets?.[`ai:${p.id}`]?.set ? 0 : 1),
      className: 'hidden w-24 sm:table-cell',
      render: (p) => <KeyBadge status={secrets?.[`ai:${p.id}`]} />,
    },
    {
      key: 'actions',
      label: '',
      value: () => null,
      className: 'w-24 text-right',
      render: (p) => (
        <RowActions
          name={p.name}
          locked={used(p) ? t('admin.providerInUse') : undefined}
          onEdit={() => setEditing(p)}
          onDelete={() =>
            save.mutate({ patch: { ai_providers: saved.ai_providers.filter((x) => x.id !== p.id) } })
          }
        />
      ),
    },
  ];
  return (
    <Section id="ai" title={t('admin.ai')} help={t('admin.aiHelp')} note={t('admin.savedAtOnce')}>
      <SortableTable rows={saved.ai_providers} rowKey={(p) => p.id} initialSort="name" columns={columns} />
      <div>
        <Button onClick={() => setEditing('new')}>
          <Plus />
          {t('admin.addProvider')}
        </Button>
      </div>
      {editing && (
        <AiDialog
          saved={saved}
          provider={editing === 'new' ? undefined : editing}
          onClose={() => setEditing(null)}
        />
      )}
    </Section>
  );
}

function SearchDialog({
  saved,
  provider,
  onClose,
}: {
  saved: AppConfig;
  provider?: SearchProvider;
  onClose: () => void;
}) {
  const t = useT();
  const save = useSaveProviders(saved);
  const blank = (kind: SearchKind): SearchProvider => ({
    id: newId(
      kind,
      saved.search_providers.map((p) => p.id),
    ),
    kind,
    name: t(`searchKind.${kind}`),
    url: '',
    enabled: true,
  });
  const [p, setP] = useState<SearchProvider>(provider ?? blank('searxng'));
  const [key, setKey] = useState('');
  const changed = useChanged([p, key]);
  const secret = `search:${p.id}`;
  return (
    <ProviderDialog
      title={provider ? provider.name : t('admin.addSearch')}
      changed={changed}
      saving={save.isPending}
      onClose={onClose}
      onSave={() =>
        save.mutate(
          {
            patch: { search_providers: put(saved.search_providers, p) },
            key: p.kind === 'searxng' ? undefined : keyOf(secret, key),
          },
          { onSuccess: onClose },
        )
      }
    >
      <KindAndName
        kinds={SEARCH_KINDS}
        kind={p.kind}
        label={(k) => t(`searchKind.${k}`)}
        name={p.name}
        isNew={!provider}
        onKind={(kind) => {
          const next = blank(kind);
          setP(p.name === t(`searchKind.${p.kind}`) ? next : { ...next, name: p.name });
        }}
        onName={(name) => setP({ ...p, name })}
      />
      {p.kind === 'searxng' ? (
        <Field label={t('admin.searxngUrl')} hint={t('hint.searxngUrl')}>
          <Input
            type="url"
            required
            pattern="https?://.+"
            placeholder="https://search.example.test"
            value={p.url}
            onChange={(e) => setP({ ...p, url: e.target.value })}
          />
        </Field>
      ) : (
        <KeyInput name={secret} label={p.name} value={key} onChange={setKey} save={save} />
      )}
    </ProviderDialog>
  );
}

/** R-SEARCH-01 / R-SEARCH-04: the internet search providers, their order, and how they are used. */
export function SearchSection({ saved }: { saved: AppConfig }) {
  const t = useT();
  const save = useSaveProviders(saved);
  const secrets = useSecrets().data;
  const [editing, setEditing] = useState<Editing<SearchProvider>>(null);
  const list = saved.search_providers;
  const store = (search_providers: SearchProvider[]) => save.mutate({ patch: { search_providers } });
  const move = (from: number, to: number) => {
    const next = [...list];
    next.splice(to, 0, ...next.splice(from, 1));
    store(next);
  };
  const columns: Column<SearchProvider>[] = [
    {
      key: 'order',
      label: t('admin.order'),
      value: (p) => list.indexOf(p),
      className: 'hidden w-28 sm:table-cell',
      render: (p) => {
        const i = list.indexOf(p);
        return (
          <span className="inline-flex items-center gap-0.5">
            <span className="w-4 tabular text-muted">{i + 1}</span>
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label={t('admin.moveUp', { name: p.name })}
              disabled={i === 0 || save.isPending}
              onClick={() => move(i, i - 1)}
            >
              <ArrowUp />
            </Button>
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label={t('admin.moveDown', { name: p.name })}
              disabled={i === list.length - 1 || save.isPending}
              onClick={() => move(i, i + 1)}
            >
              <ArrowDown />
            </Button>
          </span>
        );
      },
    },
    {
      key: 'name',
      label: t('admin.name'),
      value: (p) => p.name,
      render: (p) => <span className="block truncate font-medium">{p.name}</span>,
    },
    {
      key: 'kind',
      label: t('admin.providerKind'),
      value: (p) => t(`searchKind.${p.kind}`),
      className: 'hidden w-32 lg:table-cell',
    },
    {
      key: 'access',
      label: t('admin.keyOrUrl'),
      value: (p) => (p.kind === 'searxng' ? p.url : (secrets?.[`search:${p.id}`]?.hint ?? '')),
      className: 'hidden sm:table-cell',
      render: (p) =>
        p.kind === 'searxng' ? (
          <span className="block truncate text-muted">{p.url}</span>
        ) : (
          <KeyBadge status={secrets?.[`search:${p.id}`]} />
        ),
    },
    {
      key: 'enabled',
      label: t('admin.enabled'),
      value: (p) => (p.enabled ? 0 : 1),
      className: 'w-20',
      render: (p) => (
        <Checkbox
          className="block"
          aria-label={t('admin.enableProvider', { name: p.name })}
          checked={p.enabled}
          disabled={save.isPending}
          onChange={(e) => store(put(list, { ...p, enabled: e.target.checked }))}
        />
      ),
    },
    {
      key: 'actions',
      label: '',
      value: () => null,
      className: 'w-24 text-right',
      render: (p) => (
        <RowActions
          name={p.name}
          onEdit={() => setEditing(p)}
          onDelete={() => store(list.filter((x) => x.id !== p.id))}
        />
      ),
    },
  ];
  return (
    <Section id="search" title={t('admin.search')} help={t('admin.searchHelp')} note={t('admin.savedAtOnce')}>
      <Field label={t('admin.searchMode')} hint={t('hint.searchMode')} className="max-w-md">
        <Select
          value={saved.search_mode}
          disabled={save.isPending}
          onChange={(e) => save.mutate({ patch: { search_mode: e.target.value as SearchMode } })}
        >
          {SEARCH_MODES.map((m) => (
            <option key={m} value={m}>
              {t(`searchMode.${m}`)}
            </option>
          ))}
        </Select>
      </Field>
      <SortableTable
        rows={list}
        rowKey={(p) => p.id}
        initialSort="order"
        columns={columns}
        empty={<EmptyState icon={<Globe />}>{t('admin.searchEmpty')}</EmptyState>}
      />
      <div>
        <Button onClick={() => setEditing('new')}>
          <Plus />
          {t('admin.addSearch')}
        </Button>
      </div>
      <label className="flex items-start gap-2 text-sm">
        <Checkbox
          className="mt-0.5"
          checked={saved.claude_web_search}
          disabled={save.isPending}
          onChange={(e) => save.mutate({ patch: { claude_web_search: e.target.checked } })}
        />
        <span>
          {t('admin.claudeWebSearch')}
          <span className="block text-xs text-muted">{t('hint.claudeWebSearch')}</span>
        </span>
      </label>
      {editing && (
        <SearchDialog
          saved={saved}
          provider={editing === 'new' ? undefined : editing}
          onClose={() => setEditing(null)}
        />
      )}
    </Section>
  );
}
