import { useMutation } from '@tanstack/react-query';
import {
  Globe,
  ImagePlus,
  Loader2,
  type LucideIcon,
  Package,
  Trash2,
  UtensilsCrossed,
  X,
} from 'lucide-react';
import { type ReactNode, useRef, useState } from 'react';
import { Tip } from '@/components/ui/tooltip';
import { errorText, useLang, useT } from '@/i18n';
import { api, type Product } from '@/lib/api';
import { fetchPicture, shrink } from '@/lib/image';
import { cn } from '@/lib/utils';
import { Button } from './ui/button';

/** A recipe photo, small and square; a neutral icon when there is none. */
export function Thumb({
  url,
  className,
  icon: Icon = UtensilsCrossed,
}: {
  url: string;
  className?: string;
  icon?: LucideIcon;
}) {
  return url ? (
    <img src={url} alt="" loading="lazy" className={cn('shrink-0 rounded-md object-cover', className)} />
  ) : (
    <span
      aria-hidden="true"
      className={cn(
        'inline-flex shrink-0 items-center justify-center rounded-md bg-surface-sunken text-placeholder',
        className,
      )}
    >
      <Icon className="size-1/2" />
    </span>
  );
}

/** What the recipe form will do with the photo when it is saved: nothing, a new picture, or remove it. */
export type PhotoChange = null | 'remove' | { blob: Blob; preview: string };

interface PhotoForm {
  name: string;
  current: string;
  change: PhotoChange;
  onChange: (c: PhotoChange) => void;
  /** R-PHOTO-05: shown whole, with the photo of Open Food Facts while it has none of its own. */
  product?: Product;
}

/** R-PHOTO-01..03: a photo taken from a file or from the internet, to be saved with its form. */
function usePhoto({ name, current, change, onChange, product }: PhotoForm) {
  const lang = useLang();
  const t = useT();
  const file = useRef<HTMLInputElement>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const own = change === 'remove' ? '' : change ? change.preview : current;
  const shown = own || product?.image || '';
  const path = product ? `/products/${product.id}/photo-search` : '/photo-search';

  const use = async (picture: Blob, key: string) => {
    setError('');
    setBusy(key);
    try {
      const blob = await shrink(picture);
      onChange({ blob, preview: URL.createObjectURL(blob) });
      search.reset();
    } catch {
      setError(t('photo.unreadable'));
    } finally {
      setBusy('');
    }
  };
  const search = useMutation({
    mutationFn: () =>
      api.get<{ thumbnail: string; url: string }[]>(`${path}?q=${encodeURIComponent(name.trim())}`),
    onError: (e) => setError(errorText(lang, e)),
    onMutate: () => setError(''),
  });
  const remove = own ? () => onChange(current ? 'remove' : null) : undefined;
  const pick = (url: string) => {
    setBusy(url);
    fetchPicture(url)
      .then((b) => use(b, url))
      .catch(() => {
        setBusy('');
        setError(t('photo.unavailable'));
      });
  };
  return { name, own, shown, file, use, busy, error, search, remove, pick, product };
}
type Photo = ReturnType<typeof usePhoto>;

function PhotoFile({ photo }: { photo: Photo }) {
  return (
    <input
      ref={photo.file}
      type="file"
      accept="image/*"
      className="sr-only"
      tabIndex={-1}
      aria-hidden="true"
      onChange={(e) => {
        const f = e.target.files?.[0];
        if (f) photo.use(f, 'file');
        e.target.value = '';
      }}
    />
  );
}

/** What was found on the internet, one photo to choose; and what went wrong. */
function PhotoFound({ photo }: { photo: Photo }) {
  const t = useT();
  const { search, error, product, busy, pick, name } = photo;
  return (
    <>
      {error && <p className="text-sm text-danger">{error}</p>}
      {search.data && (
        <div className="rounded-lg border border-border bg-surface-sunken p-2">
          <div className="mb-2 flex items-center justify-between gap-2">
            <span className="text-xs text-muted">
              {search.data.length
                ? t(product ? 'prod.photoPick' : 'photo.pick')
                : t('photo.noneFound', { name: name.trim() })}
            </span>
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label={t('common.close')}
              onClick={() => search.reset()}
            >
              <X />
            </Button>
          </div>
          <ul className="grid grid-cols-[repeat(auto-fill,minmax(96px,1fr))] gap-2">
            {search.data.map((p, n) => (
              <li key={p.url}>
                <button
                  type="button"
                  aria-label={t('photo.pickN', { n: n + 1 })}
                  disabled={!!busy}
                  onClick={() => pick(p.url)}
                  className="relative block aspect-square w-full overflow-hidden rounded-md border border-border bg-surface hover:border-primary focus-visible:border-primary"
                >
                  <img
                    src={p.thumbnail}
                    alt=""
                    loading="lazy"
                    referrerPolicy="no-referrer"
                    className={cn('size-full', product ? 'bg-white object-contain' : 'object-cover')}
                    onError={(e) => {
                      (e.currentTarget.closest('li') as HTMLElement).hidden = true;
                    }}
                  />
                  {busy === p.url && (
                    <span className="absolute inset-0 grid place-items-center bg-background/60">
                      <Loader2 className="size-5 animate-spin text-primary" />
                    </span>
                  )}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </>
  );
}

/** The photo of the recipe card: what can be done with it shows over it, under the mouse, from the keyboard, or after a
 * tap. Without a photo, always shown. children: the rest of the card, which gets what was found on the internet. */
export function PhotoTile({
  children,
  ...form
}: Omit<PhotoForm, 'product'> & { children: (tile: ReactNode, found: ReactNode) => ReactNode }) {
  const t = useT();
  const photo = usePhoto(form);
  const { own, busy, search, remove } = photo;
  const [open, setOpen] = useState(false);
  const action =
    'flex h-[44px] w-full items-center gap-[9px] rounded-lg px-2 text-left text-sm font-medium disabled:opacity-45 [&_svg]:size-[18px] [&_svg]:shrink-0';
  const colors = own ? 'text-bar-active hover:bg-white/10' : 'text-band-foreground hover:bg-surface-raised';
  const tile = (
    // biome-ignore lint/a11y/useKeyWithClickEvents: the tap shows buttons that the keyboard reaches by itself
    // biome-ignore lint/a11y/noStaticElementInteractions: same
    <div
      data-testid="recipe-photo"
      className="group/photo relative size-[176px] shrink-0 overflow-hidden rounded-2xl bg-surface-sunken"
      onClick={() => setOpen(!open)}
    >
      <PhotoFile photo={photo} />
      {own && <img src={own} alt="" className="size-full object-cover" />}
      <div
        className={cn(
          'absolute inset-0 flex flex-col justify-center gap-0.5 p-2',
          own &&
            'bg-bar/72 opacity-0 transition-opacity group-hover/photo:opacity-100 group-has-[:focus-visible]/photo:opacity-100',
          own && (open ? 'pointer-coarse:opacity-100' : 'pointer-coarse:pointer-events-none'),
        )}
      >
        {!own && <UtensilsCrossed className="mx-auto mb-1 size-8 text-placeholder" aria-hidden="true" />}
        <button
          type="button"
          aria-label={t(own ? 'photo.replace' : 'photo.add')}
          className={cn(action, colors)}
          onClick={() => photo.file.current?.click()}
        >
          {busy === 'file' ? <Loader2 className="animate-spin" /> : <ImagePlus />}
          {t(own ? 'card.photoReplace' : 'card.photoAdd')}
        </button>
        <Tip
          title={t('photo.search')}
          label={t(form.name.trim() ? 'photo.searchHint' : 'photo.nameFirst')}
          side="right"
        >
          <span>
            <button
              type="button"
              className={cn(action, colors)}
              disabled={!form.name.trim() || search.isPending}
              onClick={() => search.mutate()}
            >
              {search.isPending ? <Loader2 className="animate-spin" /> : <Globe />}
              {t('card.photoSearch')}
            </button>
          </span>
        </Tip>
        {remove && (
          <button
            type="button"
            aria-label={t('photo.remove')}
            className={cn(action, colors)}
            onClick={remove}
          >
            <Trash2 />
            {t('card.photoRemove')}
          </button>
        )}
      </div>
    </div>
  );
  return children(tile, <PhotoFound photo={photo} />);
}

/** The photo block of the form of a product or of a known plate. */
export function PhotoPicker(form: PhotoForm) {
  const t = useT();
  const photo = usePhoto(form);
  const { name, product } = form;
  const { own, shown, file, busy, search, remove } = photo;
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-4">
        {product && shown ? (
          <img
            src={shown}
            // Open Food Facts keeps each photo in several sizes: the sharper one for a fine screen.
            srcSet={own ? undefined : `${shown} 1x, ${shown.replace('.200.', '.400.')} 2x`}
            alt={t('prod.photo', { name: product.name })}
            className="size-36 shrink-0 rounded-xl border border-border bg-white object-contain p-1.5"
          />
        ) : (
          <Thumb url={shown} className="size-24" icon={product && Package} />
        )}
        <div className="flex flex-col items-start gap-1">
          <PhotoFile photo={photo} />
          <Button size="sm" variant="ghost" className="text-primary" onClick={() => file.current?.click()}>
            {busy === 'file' ? <Loader2 className="animate-spin" /> : <ImagePlus />}
            {shown ? t('photo.replace') : t('photo.add')}
          </Button>
          <Tip
            title={t('photo.search')}
            label={t(!name.trim() ? 'photo.nameFirst' : product ? 'prod.photoHint' : 'photo.searchHint')}
          >
            <span>
              <Button
                size="sm"
                variant="ghost"
                className="text-primary"
                disabled={!name.trim() || search.isPending}
                onClick={() => search.mutate()}
              >
                {search.isPending ? <Loader2 className="animate-spin" /> : <Globe />}
                {t('photo.search')}
              </Button>
            </span>
          </Tip>
          {remove && (
            <Button size="sm" variant="danger-ghost" onClick={remove}>
              <Trash2 />
              {t('photo.remove')}
            </Button>
          )}
        </div>
      </div>
      <PhotoFound photo={photo} />
    </div>
  );
}

/** Applies the photo change after the dish is saved. path: /recipes/3 or /plates/3. */
export function savePhoto(path: string, change: PhotoChange): Promise<unknown> {
  if (change === 'remove') return api.del(`${path}/photo`);
  if (change) return api.put(`${path}/photo`, change.blob);
  return Promise.resolve();
}
