import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { BareFooter } from '@/components/Footer';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Field, Input } from '@/components/ui/input';
import { useT } from '@/i18n';
import { ApiError, api } from '@/lib/api';

/** Login, or « Create the password » on first launch (protected by the one-time code of the logs). */
export function AuthPage({ hasPassword }: { hasPassword: boolean }) {
  const t = useT();
  const qc = useQueryClient();
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (!hasPassword && password !== confirm) {
      setError(t('auth.mismatch'));
      return;
    }
    setBusy(true);
    try {
      if (hasPassword) await api.post('/auth/login', { password });
      else await api.post('/auth/setup', { code, password });
      await qc.invalidateQueries();
    } catch (err) {
      const status = err instanceof ApiError ? err.status : 0;
      const known: Record<number, string> = {
        403: 'auth.badCode',
        422: hasPassword ? 'auth.wrong' : 'auth.tooShort',
        429: 'auth.tooMany',
      };
      setError(t(known[status] ?? 'auth.wrong'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-screen flex-col">
      <main className="grid flex-1 place-items-center bg-[radial-gradient(60%_50%_at_50%_0%,var(--color-primary-soft)_0%,transparent_70%)] px-4 py-10">
        <Card className="w-full max-w-[380px] rounded-xl bg-surface-raised p-8 shadow-lg">
          <form onSubmit={submit} className="flex flex-col gap-4">
            <div className="mb-2 flex flex-col items-center text-center">
              <img src="/icon.svg" alt="" className="size-14 rounded-2xl shadow-md" />
              <p className="mt-4 text-2xl font-bold tracking-[-0.02em]">Itadaki</p>
              <p className="mt-1 text-sm text-muted">{t('auth.tagline')}</p>
              <h1 className="sr-only">{hasPassword ? t('auth.login') : t('auth.create')}</h1>
            </div>
            {!hasPassword && (
              <>
                <p className="text-sm text-muted">{t('auth.codeHelp')}</p>
                <Field label={t('auth.code')}>
                  <Input value={code} onChange={(e) => setCode(e.target.value)} autoComplete="off" required />
                </Field>
              </>
            )}
            <Field label={t('auth.password')}>
              <Input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete={hasPassword ? 'current-password' : 'new-password'}
                required
                autoFocus={hasPassword}
              />
            </Field>
            {!hasPassword && (
              <Field label={t('auth.confirm')}>
                <Input
                  type="password"
                  value={confirm}
                  onChange={(e) => setConfirm(e.target.value)}
                  autoComplete="new-password"
                  required
                />
              </Field>
            )}
            {error && (
              <p role="alert" className="text-sm text-danger">
                {error}
              </p>
            )}
            <Button type="submit" variant="primary" className="w-full" disabled={busy}>
              {hasPassword ? t('auth.submitLogin') : t('auth.submitCreate')}
            </Button>
          </form>
        </Card>
      </main>
      <BareFooter />
    </div>
  );
}
