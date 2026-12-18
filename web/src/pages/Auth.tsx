import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Footer } from '@/components/Footer';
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
      setError(t(status === 403 ? 'auth.badCode' : status === 422 ? 'auth.tooShort' : 'auth.wrong'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-screen flex-col">
      <main className="flex flex-1 items-center justify-center p-4">
        <Card className="w-full max-w-sm">
          <form onSubmit={submit} className="flex flex-col gap-4">
            <div className="flex items-center gap-3">
              <img src="/icon.svg" alt="" className="size-12" />
              <h1 className="text-xl font-semibold">{hasPassword ? t('auth.login') : t('auth.create')}</h1>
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
            <Button type="submit" variant="primary" disabled={busy}>
              {hasPassword ? t('auth.submitLogin') : t('auth.submitCreate')}
            </Button>
          </form>
        </Card>
      </main>
      <Footer loggedIn={false} />
    </div>
  );
}
