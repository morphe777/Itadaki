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
import { useId, useRef, useState } from 'react';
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

/** R-PHOTO-01..03: the photo block of the form of a recipe or of a known plate. Changes are saved with the form.
 * product (R-PHOTO-05): shown whole, with the photo of Open Food Facts while it has none of its own. */
export function PhotoPicker({
  name,
  current,
  change,
  onChange,
  product,
}: {
  name: string;
  current: string;
  change: PhotoChange;
  onChange: (c: PhotoChange) => void;
  product?: Product;
}) {
  const t = useT();
  const lang = useLang();
  const fileId = useId();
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
          <input
            ref={file}
            id={fileId}
            type="file"
            accept="image/*"
            className="sr-only"
            tabIndex={-1}
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) use(f, 'file');
              e.target.value = '';
            }}
          />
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
          {own && (
            <Button size="sm" variant="danger-ghost" onClick={() => onChange(current ? 'remove' : null)}>
              <Trash2 />
              {t('photo.remove')}
            </Button>
          )}
        </div>
      </div>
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
                  onClick={() => {
                    setBusy(p.url);
                    fetchPicture(p.url)
                      .then((b) => use(b, p.url))
                      .catch(() => {
                        setBusy('');
                        setError(t('photo.unavailable'));
                      });
                  }}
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
    </div>
  );
}

/** Applies the photo change after the dish is saved. path: /recipes/3 or /plates/3. */
export function savePhoto(path: string, change: PhotoChange): Promise<unknown> {
  if (change === 'remove') return api.del(`${path}/photo`);
  if (change) return api.put(`${path}/photo`, change.blob);
  return Promise.resolve();
}
