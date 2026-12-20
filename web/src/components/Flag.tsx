import countries from 'flag-icons/country.json';
import { Tip } from '@/components/ui/tooltip';
import { useLang } from '@/i18n';
import { cn } from '@/lib/utils';

/** R-COUNTRY-01: ISO 3166-1 alpha-2 codes that have a flag (flag-icons). */
const CODES = countries.filter((c) => c.iso).map((c) => c.code.toUpperCase());

function names(lang: string) {
  return new Intl.DisplayNames([lang], { type: 'region' });
}

export function countryName(code: string, lang: string): string {
  return names(lang).of(code) ?? code;
}

/** Every country, sorted by its name in the interface language. */
export function countryOptions(lang: string): { code: string; name: string }[] {
  const n = names(lang);
  return CODES.map((code) => ({ code, name: n.of(code) ?? code })).sort((a, b) =>
    a.name.localeCompare(b.name, lang),
  );
}

/** The small flag of a country; nothing when the recipe has no country. */
export function Flag({
  code,
  className,
  still,
}: {
  code: string;
  className?: string;
  /** No tooltip: inside another one. */
  still?: boolean;
}) {
  const lang = useLang();
  if (!code) return null;
  const name = countryName(code, lang);
  const flag = (
    <span
      role="img"
      aria-label={name}
      className={cn(`fi fi-${code.toLowerCase()} shrink-0 rounded-[2px] shadow-xs`, className)}
    />
  );
  return still ? flag : <Tip title={name}>{flag}</Tip>;
}
