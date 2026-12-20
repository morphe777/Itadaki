import {
  Clock,
  Dumbbell,
  Feather,
  Flower2,
  House,
  IceCreamCone,
  Leaf,
  Lock,
  type LucideIcon,
  Pencil,
  Snowflake,
  Sun,
  UtensilsCrossed,
} from 'lucide-react';
import { useState } from 'react';
import { Field, GroupField, Input } from '@/components/ui/input';
import { Popover, PopoverAnchor, PopoverContent } from '@/components/ui/popover';
import { Tip } from '@/components/ui/tooltip';
import { useT } from '@/i18n';
import { type AppConfig, DAY_KEYS, MEALS, type MealProfile, PROFILES, SEASONS } from '@/lib/api';
import { cn } from '@/lib/utils';

type TypicalSlot = AppConfig['typical_week'][number];
type Season = (typeof SEASONS)[number];

const SEASON_ICONS: Record<Season, LucideIcon> = {
  winter: Snowflake,
  spring: Flower2,
  summer: Sun,
  autumn: Leaf,
};
const PROFILE_ICONS: Record<MealProfile, LucideIcon> = {
  '': UtensilsCrossed,
  sport: Dumbbell,
  treat: IceCreamCone,
  light: Feather,
};

/** The typical week as a table: one row per day, one cell per meal that sums it up with icons. The house says whether
 * the meal is at home; a click on the cell opens its settings. */
export function TypicalWeekTable({
  value,
  onChange,
}: {
  value: TypicalSlot[];
  onChange: (value: TypicalSlot[]) => void;
}) {
  const t = useT();
  const update = (key: string, patch: Partial<TypicalSlot>) =>
    onChange(value.map((s) => (s.key === key ? { ...s, ...patch } : s)));
  return (
    <div className="overflow-x-auto rounded-xl border border-border">
      <table className="w-full min-w-[560px] table-fixed text-sm">
        <thead>
          <tr className="bg-band text-left text-2xs tracking-[0.08em] text-muted uppercase">
            <th className="w-28 px-3 py-2 font-semibold">{t('admin.day')}</th>
            {MEALS.map((m) => (
              <th key={m} className="px-3 py-2 font-semibold">
                {t(`meal.${m}`)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {DAY_KEYS.map((d) => (
            <tr key={d} className="border-t border-border">
              <th
                scope="row"
                className={cn('px-3 text-left font-semibold', (d === 'sat' || d === 'sun') && 'text-primary')}
              >
                {t(`day.${d}`)}
              </th>
              {MEALS.map((m) => {
                const slot = value.find((s) => s.key === `${d}-${m}`);
                return (
                  <td key={m} className="border-l border-border p-1">
                    {slot && (
                      <MealCell
                        slot={slot}
                        name={`${t(`day.${d}`)} ${t(`meal.${m}`).toLowerCase()}`}
                        onChange={(patch) => update(slot.key, patch)}
                      />
                    )}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function MealCell({
  slot,
  name,
  onChange,
}: {
  slot: TypicalSlot;
  name: string;
  onChange: (patch: Partial<TypicalSlot>) => void;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  // A fixed meal all year round leaves nothing to find: neither a time limit nor a profile.
  const toFind = !slot.fixed || slot.fixed_seasons.length > 0;
  const Profile = PROFILE_ICONS[slot.profile];
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverAnchor asChild>
        <div className="flex items-center gap-1">
          <Tip
            title={t(slot.covered ? 'wk.setHome' : 'wk.setNotHome')}
            label={t(slot.covered ? 'tip.home' : 'tip.notHome')}
          >
            {/* biome-ignore lint/a11y/useSemanticElements: a checkbox drawn as a house */}
            <button
              type="button"
              role="checkbox"
              aria-checked={slot.covered}
              aria-label={`${name} : ${t('week.covered')}`}
              onClick={() => onChange({ covered: !slot.covered })}
              className={cn(
                'inline-flex size-8 shrink-0 items-center justify-center rounded-lg transition-colors pointer-coarse:size-11',
                slot.covered
                  ? 'bg-success-soft text-success hover:bg-success-border'
                  : 'text-border-strong hover:bg-surface-sunken hover:text-muted',
              )}
            >
              <House className="size-4" aria-hidden="true" />
            </button>
          </Tip>
          {slot.covered ? (
            <button
              type="button"
              aria-haspopup="dialog"
              aria-expanded={open}
              aria-label={`${t('common.edit')} : ${name}`}
              onClick={() => setOpen(true)}
              className={cn(
                'group flex h-8 min-w-0 flex-1 items-center gap-2 rounded-lg px-2 text-left hover:bg-primary-softer pointer-coarse:h-11',
                open && 'bg-primary-softer',
              )}
            >
              {slot.fixed ? (
                <>
                  <Lock className="size-3.5 shrink-0 text-primary" aria-hidden="true" />
                  <span className="truncate font-medium">{slot.fixed}</span>
                  {SEASONS.filter((s) => slot.fixed_seasons.includes(s)).map((s) => {
                    const Icon = SEASON_ICONS[s];
                    return (
                      <Icon key={s} className="size-3.5 shrink-0 text-muted" aria-label={t(`season.${s}`)} />
                    );
                  })}
                </>
              ) : (
                <span className="truncate text-muted">{t('admin.toFind')}</span>
              )}
              <span className="ml-auto flex shrink-0 items-center gap-2 text-xs text-muted">
                {toFind && slot.profile && (
                  <span className="flex items-center gap-1">
                    <Profile className="size-3.5" aria-hidden="true" />
                    {t(`profile.${slot.profile}`)}
                  </span>
                )}
                {toFind && slot.max_minutes !== null && (
                  <span className="flex items-center gap-1 tabular">
                    <Clock className="size-3.5" aria-hidden="true" />
                    {slot.max_minutes} min
                  </span>
                )}
                <Pencil
                  className="size-3.5 opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100 pointer-coarse:opacity-100"
                  aria-hidden="true"
                />
              </span>
            </button>
          ) : (
            <span className="px-2 text-subtle">{t('wk.notHome')}</span>
          )}
        </div>
      </PopoverAnchor>
      <PopoverContent
        align="start"
        className="w-[344px] p-4"
        role="dialog"
        aria-label={name}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && e.target instanceof HTMLInputElement) {
            e.preventDefault();
            setOpen(false);
          }
        }}
      >
        <div className="flex flex-col gap-4">
          <p className="font-semibold">{name}</p>
          <Field label={t('admin.fixedMeal')} hint={t('hint.fixedMeal')}>
            <Input
              placeholder={t('admin.toFind')}
              value={slot.fixed}
              onChange={(e) => onChange({ fixed: e.target.value })}
            />
          </Field>
          {slot.fixed && (
            <GroupField label={t('admin.seasons')} hint={t('hint.seasons')}>
              <div className="grid grid-cols-4 gap-1.5">
                {SEASONS.map((s) => (
                  <Choice
                    key={s}
                    icon={SEASON_ICONS[s]}
                    label={t(`season.${s}`)}
                    on={slot.fixed_seasons.includes(s)}
                    onClick={() =>
                      onChange({
                        fixed_seasons: slot.fixed_seasons.includes(s)
                          ? slot.fixed_seasons.filter((x) => x !== s)
                          : [...slot.fixed_seasons, s],
                      })
                    }
                  />
                ))}
              </div>
            </GroupField>
          )}
          {toFind && (
            <>
              <Field label={t('admin.maxMinutes')} hint={t('hint.maxMinutes')}>
                <Input
                  type="number"
                  min={1}
                  max={1440}
                  placeholder="∞"
                  value={slot.max_minutes ?? ''}
                  onChange={(e) =>
                    onChange({
                      max_minutes:
                        e.target.value === '' ? null : Math.max(1, Math.round(Number(e.target.value))),
                    })
                  }
                />
              </Field>
              <GroupField label={t('admin.profile')}>
                <div className="grid grid-cols-4 gap-1.5">
                  {PROFILES.map((p) => (
                    <Choice
                      key={p}
                      icon={PROFILE_ICONS[p]}
                      label={t(`profile.${p || 'none'}`)}
                      on={slot.profile === p}
                      onClick={() => onChange({ profile: p })}
                    />
                  ))}
                </div>
              </GroupField>
            </>
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}

/** One choice drawn as an icon over its name. */
function Choice({
  icon: Icon,
  label,
  on,
  onClick,
}: {
  icon: LucideIcon;
  label: string;
  on: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onClick}
      className={cn(
        'flex h-13 flex-col items-center justify-center gap-1 rounded-lg border text-2xs transition-colors',
        on
          ? 'border-primary bg-primary-soft font-semibold text-primary'
          : 'border-border-strong bg-surface text-muted hover:border-border-hover hover:bg-primary-softer',
      )}
    >
      <Icon className="size-4" aria-hidden="true" />
      {label}
    </button>
  );
}
