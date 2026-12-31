import { TrendingDown, TrendingUp } from 'lucide-react';
import { Tip } from '@/components/ui/tooltip';
import { useLang, useT } from '@/i18n';
import { cn, formatDate } from '@/lib/utils';

/** Whole euros: what compares two weeks. */
export function useEuros() {
  const lang = useLang();
  return (v: number) =>
    v.toLocaleString(lang, { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 });
}

export function usePercent() {
  const lang = useLang();
  return (n: number, digits = 1) =>
    `${n > 0 ? '+' : ''}${n.toLocaleString(lang, { maximumFractionDigits: digits })} %`.replace('-', '−');
}

/** « 22/12 » */
export function useDay() {
  const lang = useLang();
  return (iso: string) => formatDate(iso, lang).slice(0, 5);
}

/** « 48 € de plus que la moyenne »: red above, green under (R-SPEND-04). */
export function Gap({ value, average, say }: { value: number; average: number; say: (v: number) => string }) {
  const t = useT();
  const gap = Math.round((value - average) * 100) / 100;
  const text = say(Math.abs(gap));
  if (text === say(0)) return <span className="text-muted">{t('spend.same')}</span>;
  return (
    <span className={gap > 0 ? 'text-danger' : 'text-success'}>
      {t(gap > 0 ? 'spend.more' : 'spend.less', { gap: text })}
    </span>
  );
}

/** Dearer or cheaper: the arrow and the sign say it, the colour helps. from: the first price, in the tooltip. */
export function Change({ percent, from }: { percent: number; from?: string }) {
  const t = useT();
  const say = usePercent();
  const Icon = percent > 0 ? TrendingUp : TrendingDown;
  const mark = (
    <span
      className={cn(
        'inline-flex items-center gap-1 whitespace-nowrap',
        percent > 0 ? 'text-danger' : percent < 0 ? 'text-success' : 'text-muted',
      )}
    >
      {percent !== 0 && <Icon className="size-3.5" aria-hidden="true" />}
      {percent === 0 ? t('spend.steady') : say(percent)}
    </span>
  );
  return from ? (
    <Tip label={from}>
      <button type="button" className="cursor-default rounded-sm" aria-label={`${say(percent)}, ${from}`}>
        {mark}
      </button>
    </Tip>
  ) : (
    mark
  );
}
