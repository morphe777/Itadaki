import { useId } from 'react';
import { createPortal } from 'react-dom';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { useT } from '@/i18n';

/** A window of Administration that saves at once. Outside the form of the page: its own Enter and its own « Save ». */
export function FormDialog({
  title,
  changed,
  saving,
  save,
  onSave,
  onClose,
  children,
}: {
  title: string;
  changed: boolean;
  saving: boolean;
  /** Label of the button, « Save » by default. */
  save?: string;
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
            {save ?? t('common.save')}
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
