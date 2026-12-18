import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useT } from '@/i18n';
import { api, type Meta } from '@/lib/api';
import changelog from '../../../CHANGELOG.md?raw';
import { Button } from './ui/button';
import { Dialog } from './ui/dialog';

const FIVE_MINUTES = 5 * 60 * 1000;

/** One discreet line: « Itadaki <version> · <commit> ». A badge appears when the server runs a newer version. */
export function Footer({ loggedIn }: { loggedIn: boolean }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const meta = useQuery({
    queryKey: ['meta'],
    queryFn: () => api.get<Meta>('/meta'),
    refetchInterval: FIVE_MINUTES,
    refetchOnWindowFocus: true,
  });
  const serverVersion = meta.data?.version;
  const outdated = loggedIn && serverVersion !== undefined && serverVersion !== __APP_VERSION__;
  useEffect(() => {
    if (!loggedIn) setOpen(false);
  }, [loggedIn]);
  if (!loggedIn || !meta.data?.version) {
    return <footer className="px-4 py-3 text-xs text-muted print:hidden">Itadaki</footer>;
  }
  return (
    <footer className="flex flex-wrap items-center gap-2 px-4 py-3 text-xs text-muted print:hidden">
      <span>Itadaki</span>
      <button type="button" className="underline-offset-2 hover:underline" onClick={() => setOpen(true)}>
        {meta.data.version}
      </button>
      <span>· {meta.data.commit}</span>
      {outdated && (
        <Button size="sm" variant="primary" onClick={() => window.location.reload()}>
          {t('footer.reload')}
        </Button>
      )}
      <Dialog open={open} onClose={() => setOpen(false)} title={t('footer.whatsNew')}>
        <pre className="whitespace-pre-wrap font-sans text-sm">{changelog}</pre>
        <p className="mt-4 text-sm">
          <a
            className="text-primary underline"
            href="https://github.com/morphe777/Itadaki/blob/main/CHANGELOG.md"
          >
            {t('footer.fullHistory')}
          </a>
        </p>
      </Dialog>
    </footer>
  );
}
