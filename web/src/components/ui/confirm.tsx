import { createContext, useCallback, useContext, useRef, useState } from 'react';
import { useT } from '@/i18n';
import { Button } from './button';
import { Dialog } from './dialog';

interface Ask {
  title: string;
  text: string;
  /** Label of the button that goes ahead (« Régénérer »), not a plain « OK ». */
  confirm: string;
  danger?: boolean;
}
type Confirm = (ask: Ask) => Promise<boolean>;

const ConfirmContext = createContext<Confirm>(async () => false);

/** A question before an action, in the app's own dialog instead of the browser's: Escape or Cancel says no. */
export function ConfirmProvider({ children }: { children: React.ReactNode }) {
  const t = useT();
  const [ask, setAsk] = useState<Ask | null>(null);
  const answer = useRef<(yes: boolean) => void>(() => undefined);
  const confirm = useCallback<Confirm>(
    (next) =>
      new Promise<boolean>((resolve) => {
        answer.current(false); // a question still open is answered no
        answer.current = resolve;
        setAsk(next);
      }),
    [],
  );
  const close = (yes: boolean) => {
    answer.current(yes);
    answer.current = () => undefined;
    setAsk(null);
  };
  return (
    <ConfirmContext.Provider value={confirm}>
      {children}
      <Dialog
        open={!!ask}
        onClose={() => close(false)}
        onOutside={() => close(false)}
        title={ask?.title ?? ''}
        className="w-[min(480px,calc(100vw-32px))]"
        footer={
          <>
            <Button variant="ghost" onClick={() => close(false)}>
              {t('common.cancel')}
            </Button>
            <Button variant={ask?.danger ? 'danger' : 'primary'} autoFocus onClick={() => close(true)}>
              {ask?.confirm}
            </Button>
          </>
        }
      >
        <p className="text-sm leading-6">{ask?.text}</p>
      </Dialog>
    </ConfirmContext.Provider>
  );
}

export const useConfirm = () => useContext(ConfirmContext);

/** Making the shopping list again replaces its generated lines (not the notepad): asked from Week and Shopping. */
export const regenerateAsk = (t: ReturnType<typeof useT>): Ask => ({
  title: t('shopping.regenerateTitle'),
  text: t('shopping.confirmRegenerate'),
  confirm: t('shopping.regenerate'),
});

/** Any deletion: the question names what goes away, the red button says « Supprimer ». */
export const deleteAsk = (t: ReturnType<typeof useT>, text: string): Ask => ({
  title: t('common.delete'),
  text,
  confirm: t('common.delete'),
  danger: true,
});
