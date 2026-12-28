import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { deleteAsk, useConfirm } from '@/components/ui/confirm';
import { Field, Input, Select } from '@/components/ui/input';
import { SortableTable } from '@/components/ui/sortable-table';
import { useToast } from '@/components/ui/toast';
import { errorText, useLang, useT } from '@/i18n';
import { type ApiToken, api } from '@/lib/api';
import { useChanged } from '@/lib/hooks';
import { formatDate } from '@/lib/utils';
import { CopyButton } from './CopyButton';
import { FormDialog } from './FormDialog';
import { Section } from './Section';

/** The API tokens: a table and a window, like the providers. A new token is shown once, under the table. */
export function TokensSection() {
  const t = useT();
  const confirm = useConfirm();
  const lang = useLang();
  const toast = useToast();
  const qc = useQueryClient();
  const tokens = useQuery({ queryKey: ['tokens'], queryFn: () => api.get<ApiToken[]>('/tokens') });
  const [adding, setAdding] = useState(false);
  const [created, setCreated] = useState<ApiToken | null>(null);
  const remove = useMutation({
    mutationFn: (id: number) => api.del(`/tokens/${id}`),
    onSuccess: (_, id) => {
      setCreated((c) => (c?.id === id ? null : c));
      qc.invalidateQueries({ queryKey: ['tokens'] });
    },
    onError: (e) => toast(errorText(lang, e), { tone: 'error' }),
  });
  return (
    <Section id="tokens" title={t('admin.tokens')} help={t('admin.tokensHelp')} note={t('admin.savedAtOnce')}>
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
      {created?.token && (
        <div className="flex items-start gap-2 rounded-lg border border-success-border bg-success-soft p-3 text-sm text-success">
          <p className="flex-1">
            {t('admin.tokenOnce')} <code className="font-mono break-all">{created.token}</code>
          </p>
          <CopyButton text={created.token} />
        </div>
      )}
      <div>
        <Button onClick={() => setAdding(true)}>
          <Plus />
          {t('admin.addToken')}
        </Button>
      </div>
      {adding && <TokenDialog onCreated={setCreated} onClose={() => setAdding(false)} />}
    </Section>
  );
}

function TokenDialog({ onCreated, onClose }: { onCreated: (token: ApiToken) => void; onClose: () => void }) {
  const t = useT();
  const lang = useLang();
  const toast = useToast();
  const qc = useQueryClient();
  const [name, setName] = useState('');
  const [scope, setScope] = useState<ApiToken['scope']>('read');
  const create = useMutation({
    mutationFn: () => api.post<ApiToken>('/tokens', { name: name.trim(), scope }),
    onSuccess: (token) => {
      onCreated(token);
      qc.invalidateQueries({ queryKey: ['tokens'] });
      onClose();
    },
    onError: (e) => toast(errorText(lang, e), { tone: 'error' }),
  });
  return (
    <FormDialog
      title={t('admin.addToken')}
      changed={useChanged([name, scope])}
      saving={create.isPending}
      save={t('admin.createToken')}
      onClose={onClose}
      onSave={() => create.mutate()}
    >
      <div className="grid gap-x-4 gap-y-3 sm:grid-cols-2">
        <Field label={t('admin.tokenName')} hint={t('hint.tokenName')}>
          <Input
            required
            maxLength={80}
            pattern=".*\S.*"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </Field>
        <Field label={t('admin.tokenScope')} hint={t('hint.tokenScope')}>
          <Select value={scope} onChange={(e) => setScope(e.target.value as ApiToken['scope'])}>
            <option value="read">{t('scope.read')}</option>
            <option value="write">{t('scope.write')}</option>
          </Select>
        </Field>
      </div>
    </FormDialog>
  );
}
