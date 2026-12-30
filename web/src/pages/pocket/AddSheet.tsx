import {
  ArrowLeft,
  Camera,
  ClipboardPaste,
  Lightbulb,
  Link2,
  Loader2,
  ShoppingBasket,
  X,
} from 'lucide-react';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { SheetRow, sheet } from '@/components/DisplaySheet';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Field, Input } from '@/components/ui/input';
import { useToast } from '@/components/ui/toast';
import { useLang, useT } from '@/i18n';
import { shrink } from '@/lib/image';
import { enqueue } from '@/lib/queue';

type What = '' | 'idea' | 'photo' | 'link' | 'product';

/** « + »: what one wants to keep before it is forgotten. Kept on the phone until the server has it (R-OFF-01). */
export function AddSheet({ onClose }: { onClose: () => void }) {
  const t = useT();
  const [what, setWhat] = useState<What>('');
  const [photo, setPhoto] = useState<Blob | null>(null);
  const camera = useRef<HTMLInputElement>(null);
  return (
    <Dialog
      open
      onClose={onClose}
      title={t(what ? `plus.${what}` : 'common.add')}
      className={sheet(what !== '')}
    >
      <input
        ref={camera}
        type="file"
        accept="image/*"
        className="sr-only"
        tabIndex={-1}
        aria-label={t('plus.photo')}
        data-testid="recipe-photo"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (!f) return;
          setPhoto(f);
          setWhat('photo');
        }}
      />
      {what === '' ? (
        <div className="-my-2">
          <SheetRow
            icon={<Lightbulb />}
            title={t('plus.idea')}
            hint={t('plus.ideaHint')}
            onClick={() => setWhat('idea')}
          />
          <SheetRow
            icon={<Camera />}
            title={t('plus.photo')}
            hint={t('plus.photoHint')}
            onClick={() => camera.current?.click()}
          />
          <SheetRow
            icon={<Link2 />}
            title={t('plus.link')}
            hint={t('plus.linkHint')}
            onClick={() => setWhat('link')}
          />
          <SheetRow
            icon={<ShoppingBasket />}
            title={t('plus.product')}
            hint={t('plus.productHint')}
            onClick={() => setWhat('product')}
          />
        </div>
      ) : (
        <>
          <Button className="mb-2" variant="ghost" onClick={() => setWhat('')}>
            <ArrowLeft />
            {t('common.back')}
          </Button>
          {what === 'idea' && <IdeaForm onClose={onClose} />}
          {what === 'photo' && photo && <PhotoForm photo={photo} onClose={onClose} />}
          {what === 'link' && <LinkForm onClose={onClose} />}
          {what === 'product' && <ProductForm />}
        </>
      )}
    </Dialog>
  );
}

function Form({ children, onSend }: { children: ReactNode; onSend: () => void }) {
  return (
    <form
      className="flex flex-col gap-3.5"
      onSubmit={(e) => {
        e.preventDefault();
        onSend();
      }}
    >
      {children}
    </form>
  );
}

/** A picture as it will be sent: small enough, and kept whole even if the app is closed. */
async function toSend(picture: Blob) {
  const blob = await shrink(picture);
  return { type: blob.type || 'image/jpeg', data: await blob.arrayBuffer() };
}

function usePreview(photo: Blob | null): string {
  const [url, setUrl] = useState('');
  useEffect(() => {
    if (!photo) return setUrl('');
    const made = URL.createObjectURL(photo);
    setUrl(made);
    return () => URL.revokeObjectURL(made);
  }, [photo]);
  return url;
}

function IdeaForm({ onClose }: { onClose: () => void }) {
  const t = useT();
  const toast = useToast();
  const [name, setName] = useState('');
  const [note, setNote] = useState('');
  const [photo, setPhoto] = useState<Blob | null>(null);
  const [busy, setBusy] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const preview = usePreview(photo);
  const send = async () => {
    const said = name.trim();
    if (!said || busy) return;
    setBusy(true);
    try {
      const words = new URLSearchParams({ name: said, note: note.trim(), once: 'true' });
      enqueue({
        slow: false,
        method: 'POST',
        ...(photo
          ? { path: `/ideas/photo?${words}`, photo: await toSend(photo) }
          : { path: '/ideas', json: { name: said, note: note.trim(), once: true } }),
        tag: { kind: 'idea', name: said },
      });
      toast(t('plus.ideaKept', { name: said }));
      onClose();
    } catch (e) {
      console.warn('picture not read', e);
      setBusy(false);
      toast(t('photo.unreadable'), { tone: 'error' });
    }
  };
  return (
    <Form onSend={send}>
      <Field label={t('plus.ideaName')}>
        <Input autoFocus required maxLength={200} value={name} onChange={(e) => setName(e.target.value)} />
      </Field>
      <Field label={t('plus.ideaNote')}>
        <Input maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
      </Field>
      <input
        ref={file}
        type="file"
        accept="image/*"
        className="sr-only"
        tabIndex={-1}
        aria-label={t('photo.add')}
        data-testid="idea-photo"
        onChange={(e) => {
          setPhoto(e.target.files?.[0] ?? null);
          e.target.value = '';
        }}
      />
      {photo ? (
        <div className="flex items-center gap-3">
          <img src={preview || undefined} alt="" className="size-20 rounded-xl object-cover" />
          <Button variant="danger-ghost" onClick={() => setPhoto(null)}>
            <X />
            {t('photo.remove')}
          </Button>
        </div>
      ) : (
        <Button className="self-start" onClick={() => file.current?.click()}>
          <Camera />
          {t('photo.add')}
        </Button>
      )}
      <Button type="submit" variant="primary" className="h-13! text-[17px]!" disabled={!name.trim() || busy}>
        {busy && <Loader2 className="animate-spin" />}
        {t('common.save')}
      </Button>
    </Form>
  );
}

/** R-IMPORT-03: the photo goes to the ideas first; only then does the AI read it. */
function PhotoForm({ photo, onClose }: { photo: Blob; onClose: () => void }) {
  const t = useT();
  const lang = useLang();
  const toast = useToast();
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const preview = usePreview(photo);
  const send = async () => {
    if (busy) return;
    setBusy(true);
    const when = new Date().toLocaleString(lang === 'en' ? 'en-GB' : 'fr-FR', {
      day: 'numeric',
      month: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    const said = name.trim() || t('plus.photoName', { when });
    try {
      const words = new URLSearchParams({ name: said, once: 'true' });
      enqueue({
        slow: false,
        method: 'POST',
        path: `/ideas/photo?${words}`,
        photo: await toSend(photo),
        tag: { kind: 'photo', name: said },
      });
      onClose();
    } catch (e) {
      console.warn('picture not read', e);
      setBusy(false);
      toast(t('photo.unreadable'), { tone: 'error' });
    }
  };
  return (
    <Form onSend={send}>
      {preview && (
        <img
          src={preview}
          alt=""
          className="max-h-[34vh] w-full rounded-xl bg-surface-sunken object-contain"
        />
      )}
      <Field label={t('plus.photoNameLabel')}>
        <Input maxLength={200} value={name} onChange={(e) => setName(e.target.value)} />
      </Field>
      <p className="text-[14px] leading-5 text-muted">{t('plus.photoHelp')}</p>
      <Button type="submit" variant="primary" className="h-13! text-[17px]!" disabled={busy}>
        {busy && <Loader2 className="animate-spin" />}
        {t('plus.photoRead')}
      </Button>
    </Form>
  );
}

function LinkForm({ onClose }: { onClose: () => void }) {
  const t = useT();
  const [url, setUrl] = useState('');
  const paste = async () => {
    try {
      setUrl((await navigator.clipboard.readText()).trim());
    } catch (e) {
      console.warn('nothing to paste', e); // refused on the phone: the field is there
    }
  };
  return (
    <Form
      onSend={() => {
        const said = url.trim();
        if (!/^https?:\/\/\S+\.\S+/.test(said)) return;
        enqueue({
          slow: true,
          method: 'POST',
          path: '/recipes/import',
          json: { url: said },
          tag: { kind: 'link', name: said },
        });
        onClose();
      }}
    >
      <Field label={t('recipes.importUrl')}>
        <Input
          type="url"
          required
          autoFocus
          placeholder="https://"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
        />
      </Field>
      {'clipboard' in navigator && (
        <Button className="self-start" onClick={paste}>
          <ClipboardPaste />
          {t('plus.paste')}
        </Button>
      )}
      <Button type="submit" variant="primary" className="h-13! text-[17px]!" disabled={!url.trim()}>
        {t('recipes.importGo')}
      </Button>
    </Form>
  );
}

/** R-SHOP-10: several in a row: the window stays open. */
function ProductForm() {
  const t = useT();
  const [name, setName] = useState('');
  const [added, setAdded] = useState<string[]>([]);
  const field = useRef<HTMLInputElement>(null);
  return (
    <Form
      onSend={() => {
        const said = name.trim();
        if (!said) return;
        enqueue({
          slow: false,
          method: 'POST',
          path: '/shopping/next',
          json: { name: said },
          tag: { kind: 'next', name: said },
        });
        setAdded([said, ...added]);
        setName('');
        field.current?.focus();
      }}
    >
      <Field label={t('plus.productName')}>
        <Input
          ref={field}
          autoFocus
          autoComplete="off"
          enterKeyHint="done"
          maxLength={160}
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
      </Field>
      <Button type="submit" variant="primary" className="h-13! text-[17px]!" disabled={!name.trim()}>
        {t('common.add')}
      </Button>
      {added.length > 0 && (
        <p role="status" className="text-[15px] leading-6 text-success">
          {t('plus.productAdded', { names: added.join(', ') })}
        </p>
      )}
    </Form>
  );
}
