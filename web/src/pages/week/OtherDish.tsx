import { RefreshCw, Sparkles } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Popover, PopoverAnchor, PopoverContent } from '@/components/ui/popover';
import { Tip } from '@/components/ui/tooltip';
import { useT } from '@/i18n';
import { cn } from '@/lib/utils';

const WISHES = ['lighter', 'lessFat', 'faster', 'greens', 'meatless', 'comfort'];

/** What one feels like, in words or with the usual ones. large: under a finger. */
export function WishField({
  wish,
  onWish,
  large = false,
}: {
  wish: string;
  onWish: (wish: string) => void;
  large?: boolean;
}) {
  const t = useT();
  const words = wish
    .split(',')
    .map((w) => w.trim())
    .filter(Boolean);
  const toggle = (word: string) =>
    onWish((words.includes(word) ? words.filter((w) => w !== word) : [...words, word]).join(', '));
  return (
    <>
      <Input
        aria-label={t('wk.wish')}
        placeholder={t('wk.wish')}
        maxLength={500}
        value={wish}
        onChange={(e) => onWish(e.target.value)}
      />
      <div className="flex flex-wrap gap-1.5">
        {WISHES.map((k) => {
          const word = t(`wish.${k}`);
          const on = words.includes(word);
          return (
            <button
              key={k}
              type="button"
              aria-pressed={on}
              onClick={() => toggle(word)}
              className={cn(
                'inline-flex items-center rounded-full border transition-colors',
                large ? 'h-[44px] px-4 text-[16px]' : 'h-7 px-2.5 text-[13px] pointer-coarse:h-10',
                on
                  ? 'border-primary-border bg-primary-soft text-primary'
                  : 'border-border-strong text-muted hover:border-border-hover hover:text-foreground',
              )}
            >
              {word}
            </button>
          );
        })}
      </div>
    </>
  );
}

/** R-PROP-02, R-PROP-04: ↻ « Other dish ». Nothing said: at once, without AI. A few words: the AI looks for a dish for
 * this meal alone, knowing which one was refused and why. */
export function OtherDish({ busy, onOther }: { busy: boolean; onOther: (wish: string) => void }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [wish, setWish] = useState('');
  return (
    <Popover
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (o) setWish('');
      }}
    >
      <Tip title={t('wk.other')} label={t('tip.other')}>
        <PopoverAnchor asChild>
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label={t('wk.other')}
            aria-expanded={open}
            onClick={() => {
              setWish('');
              setOpen(true);
            }}
          >
            <RefreshCw />
          </Button>
        </PopoverAnchor>
      </Tip>
      <PopoverContent className="w-80" data-testid="other-dish">
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (wish.trim() && busy) return;
            setOpen(false);
            onOther(wish.trim());
          }}
        >
          <WishField wish={wish} onWish={setWish} />
          <div className="flex items-center gap-3">
            <p className="flex-1 text-xs text-muted">{t(wish.trim() ? 'wk.wishAi' : 'wk.wishNone')}</p>
            <Button type="submit" size="sm" variant="primary" disabled={!!wish.trim() && busy}>
              {wish.trim() ? <Sparkles /> : <RefreshCw />}
              {t('wk.redoGo')}
            </Button>
          </div>
        </form>
      </PopoverContent>
    </Popover>
  );
}
