import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { KeyRound, LogOut } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { useConfirm } from '@/components/ui/confirm';
import { Field, Input } from '@/components/ui/input';
import { useToast } from '@/components/ui/toast';
import { errorText, useLang, useT } from '@/i18n';
import { ApiError, api } from '@/lib/api';
import { useChanged } from '@/lib/hooks';
import { FormDialog } from './FormDialog';
import { Section } from './Section';

/** R-AUTH-02: the password, and the other browsers that are logged in. */
export function SecuritySection() {
  const t = useT();
  const lang = useLang();
  const toast = useToast();
  const confirm = useConfirm();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const sessions = useQuery({
    queryKey: ['sessions'],
    queryFn: () => api.get<{ others: number }>('/auth/sessions'),
  });
  const others = sessions.data?.others ?? 0;
  const closeOthers = useMutation({
    mutationFn: () => api.del<{ closed: number }>('/auth/sessions'),
    onSuccess: ({ closed }) => toast(t('admin.sessionsClosed', { count: closed })),
    onError: (e) => toast(errorText(lang, e), { tone: 'error' }),
    onSettled: () => qc.invalidateQueries({ queryKey: ['sessions'] }),
  });
  return (
    <Section
      id="security"
      title={t('admin.security')}
      help={t('admin.securityHelp')}
      note={t('admin.savedAtOnce')}
    >
      <p className="text-sm" data-testid="other-sessions">
        {t('admin.otherSessions', { count: others })}
      </p>
      <div className="flex flex-wrap gap-2">
        <Button onClick={() => setOpen(true)}>
          <KeyRound />
          {t('admin.changePassword')}
        </Button>
        <Button
          disabled={!others || closeOthers.isPending}
          onClick={async () => {
            const ask = {
              title: t('admin.closeSessions'),
              text: t('admin.confirmCloseSessions'),
              confirm: t('admin.closeSessions'),
            };
            if (await confirm(ask)) closeOthers.mutate();
          }}
        >
          <LogOut />
          {t('admin.closeSessions')}
        </Button>
      </div>
      {open && <PasswordDialog onClose={() => setOpen(false)} />}
    </Section>
  );
}

function PasswordDialog({ onClose }: { onClose: () => void }) {
  const t = useT();
  const lang = useLang();
  const toast = useToast();
  const qc = useQueryClient();
  const [current, setCurrent] = useState('');
  const [password, setPassword] = useState('');
  const [again, setAgain] = useState('');
  const [error, setError] = useState('');
  const changed = useChanged([current, password, again]);
  const save = useMutation({
    mutationFn: () => api.put<{ closed: number }>('/auth/password', { current, password }),
    onSuccess: () => {
      toast(t('admin.passwordChanged'));
      qc.invalidateQueries({ queryKey: ['sessions'] });
      onClose();
    },
    onError: (e) => {
      const status = e instanceof ApiError ? e.status : 0;
      const known: Record<number, string> = {
        403: 'auth.wrongCurrent',
        422: 'auth.tooShort',
        429: 'auth.tooMany',
      };
      setError(known[status] ? t(known[status]) : errorText(lang, e));
    },
  });
  const fields = [
    ['admin.currentPassword', current, setCurrent, 'current-password'],
    ['admin.newPassword', password, setPassword, 'new-password'],
    ['auth.confirm', again, setAgain, 'new-password'],
  ] as const;
  return (
    <FormDialog
      title={t('admin.changePassword')}
      changed={changed}
      saving={save.isPending}
      onClose={onClose}
      onSave={() => {
        setError(password === again ? '' : t('auth.mismatch'));
        if (password === again) save.mutate();
      }}
    >
      {fields.map(([label, value, set, autoComplete]) => (
        <Field key={label} label={t(label)}>
          <Input
            type="password"
            required
            maxLength={200}
            autoComplete={autoComplete}
            value={value}
            onChange={(e) => set(e.target.value)}
          />
        </Field>
      ))}
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
    </FormDialog>
  );
}
