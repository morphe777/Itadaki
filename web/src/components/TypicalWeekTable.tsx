import {
  BriefcaseBusiness,
  ChefHat,
  Clock,
  Flower2,
  House,
  Leaf,
  Lock,
  type LucideIcon,
  Pencil,
  Snowflake,
  Sun,
  Users,
  UtensilsCrossed,
} from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { ProfileIcon } from '@/components/ProfileIcon';
import { Field, GroupField, Input } from '@/components/ui/input';
import { Popover, PopoverAnchor, PopoverContent } from '@/components/ui/popover';
import { Tip } from '@/components/ui/tooltip';
import { useT } from '@/i18n';
import { type AppConfig, DAY_KEYS, EFFORTS, MEALS, type Person, type Profile, SEASONS } from '@/lib/api';
import { cn } from '@/lib/utils';

type TypicalSlot = AppConfig['typical_week'][number];
type Season = (typeof SEASONS)[number];

const SEASON_ICONS: Record<Season, LucideIcon> = {
  winter: Snowflake,
  spring: Flower2,
  summer: Sun,
  autumn: Leaf,
};

/** The typical week as a table: one row per day, one cell per meal that says everything the engine will follow, even
 * the default values. The house says whether the meal is at home; a click on the cell opens its settings. */
export function TypicalWeekTable({
  value,
  people,
  profiles,
  onChange,
}: {
  value: TypicalSlot[];
  people: Person[];
  profiles: Profile[];
  onChange: (value: TypicalSlot[]) => void;
}) {
  const t = useT();
  const update = (key: string, patch: Partial<TypicalSlot>) =>
    onChange(value.map((s) => (s.key === key ? { ...s, ...patch } : s)));
  return (
    <div className="overflow-x-auto rounded-xl border border-border">
      <table className="w-full min-w-[560px] table-fixed text-sm">
        <thead>
          <tr className="bg-band text-left text-2xs tracking-[0.08em] text-band-foreground uppercase">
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
                        guests={people.filter((p) => p.presence.includes(slot.key)).length}
                        profiles={profiles}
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
  guests,
  profiles,
  name,
  onChange,
}: {
  slot: TypicalSlot;
  /** The people present, set in Guests: shown, never changed here. */
  guests: number;
  profiles: Profile[];
  name: string;
  onChange: (patch: Partial<TypicalSlot>) => void;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const lunch = slot.key.endsWith('-lunch');
  // A fixed meal all year round leaves nothing to find: neither a time, nor an effort, nor a profile.
  const toFind = !slot.fixed || slot.fixed_seasons.length > 0;
  const profile = profiles.find((p) => p.id === slot.profile);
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
                'group flex min-w-0 flex-1 items-center gap-2 rounded-lg px-2 py-1 text-left hover:bg-primary-softer pointer-coarse:min-h-11',
                open && 'bg-primary-softer',
              )}
            >
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="flex min-w-0 items-center gap-2">
                  {slot.fixed ? (
                    <>
                      <Lock className="size-3.5 shrink-0 text-primary" aria-hidden="true" />
                      <span className="truncate font-medium">{slot.fixed}</span>
                      {SEASONS.filter((s) => slot.fixed_seasons.includes(s)).map((s) => {
                        const Icon = SEASON_ICONS[s];
                        return (
                          <Icon
                            key={s}
                            className="size-3.5 shrink-0 text-muted"
                            aria-label={t(`season.${s}`)}
                          />
                        );
                      })}
                    </>
                  ) : (
                    <span className="truncate text-muted">{t('admin.toFind')}</span>
                  )}
                </span>
                <span className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-muted">
                  {toFind && (
                    <>
                      <Info icon={<Clock />} set={slot.max_minutes !== null}>
                        {slot.max_minutes === null ? t('admin.noLimit') : `${slot.max_minutes} min`}
                      </Info>
                      <Info icon={<ChefHat />} set={slot.max_effort !== 'elaborate'}>
                        {t(`effort.${slot.max_effort}`)}
                      </Info>
                      <Info
                        icon={profile ? <ProfileIcon icon={profile.icon} /> : <UtensilsCrossed />}
                        set={!!profile}
                      >
                        {profile?.name ?? t('profile.none')}
                      </Info>
                    </>
                  )}
                  <Info icon={<Users />} set={slot.leftovers > 0}>
                    {slot.leftovers > 0
                      ? t('admin.withLeftovers', { n: guests, left: slot.leftovers })
                      : guests}
                  </Info>
                  {slot.lunchboxes > 0 && (
                    <Info icon={<BriefcaseBusiness />} set>
                      {t('work.for', { n: slot.lunchboxes })}
                    </Info>
                  )}
                </span>
              </span>
              <Pencil
                className="size-3.5 shrink-0 text-muted opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100 pointer-coarse:opacity-100"
                aria-hidden="true"
              />
            </button>
          ) : lunch ? (
            <button
              type="button"
              aria-haspopup="dialog"
              aria-expanded={open}
              aria-label={`${t('common.edit')} : ${name}`}
              onClick={() => setOpen(true)}
              className={cn(
                'flex min-w-0 flex-1 flex-col rounded-lg px-2 py-1 text-left text-subtle hover:bg-primary-softer pointer-coarse:min-h-11',
                open && 'bg-primary-softer',
              )}
            >
              {t('wk.notHome')}
              {slot.lunchboxes > 0 && (
                <span className="text-xs">
                  <Info icon={<BriefcaseBusiness />} set>
                    {t('work.for', { n: slot.lunchboxes })}
                  </Info>
                </span>
              )}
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
          {slot.covered && (
            <>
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
                        icon={seasonIcon(s)}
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
                  <GroupField label={t('admin.maxEffort')} hint={t('hint.maxEffort')}>
                    <div className="grid grid-cols-3 gap-1.5">
                      {EFFORTS.map((x) => (
                        <button
                          key={x}
                          type="button"
                          aria-pressed={slot.max_effort === x}
                          onClick={() => onChange({ max_effort: x })}
                          className={cn('h-8 pointer-coarse:h-11', choiceClass(slot.max_effort === x))}
                        >
                          {t(`effort.${x}`)}
                        </button>
                      ))}
                    </div>
                  </GroupField>
                  <GroupField label={t('admin.profile')} hint={t('hint.profile')}>
                    <div className="grid grid-cols-4 gap-1.5">
                      <Choice
                        icon={<UtensilsCrossed />}
                        label={t('profile.none')}
                        on={!profile}
                        onClick={() => onChange({ profile: '' })}
                      />
                      {profiles.map((p) => (
                        <Choice
                          key={p.id}
                          icon={<ProfileIcon icon={p.icon} />}
                          label={p.name}
                          on={slot.profile === p.id}
                          onClick={() => onChange({ profile: p.id })}
                        />
                      ))}
                    </div>
                  </GroupField>
                </>
              )}
              <Field label={t('admin.leftovers')} hint={t('hint.leftovers')}>
                <Input
                  type="number"
                  min={0}
                  max={20}
                  placeholder="0"
                  value={slot.leftovers || ''}
                  onChange={(e) =>
                    onChange({ leftovers: Math.min(20, Math.max(0, Math.round(Number(e.target.value)))) })
                  }
                />
              </Field>
            </>
          )}
          {lunch && (
            <Field label={t('work.admin')} hint={t('work.hint')}>
              <Input
                type="number"
                min={0}
                max={20}
                placeholder="0"
                value={slot.lunchboxes || ''}
                onChange={(e) =>
                  onChange({ lunchboxes: Math.min(20, Math.max(0, Math.round(Number(e.target.value)))) })
                }
              />
            </Field>
          )}
          {slot.covered && (
            <p className="flex items-center gap-2 border-t border-border pt-3 text-xs text-muted">
              <Users className="size-3.5 shrink-0" aria-hidden="true" />
              {t('admin.guestsInfo', { n: guests })}
            </p>
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}

const seasonIcon = (s: Season) => {
  const Icon = SEASON_ICONS[s];
  return <Icon />;
};

/** One value of a meal: quiet when it is the default one. */
function Info({ icon, set, children }: { icon: ReactNode; set: boolean; children: ReactNode }) {
  return (
    <span
      className={cn(
        'flex items-center gap-1 whitespace-nowrap tabular [&_svg]:size-3.5 [&_svg]:shrink-0',
        set && 'font-medium text-foreground',
      )}
    >
      {icon}
      {children}
    </span>
  );
}

const choiceClass = (on: boolean) =>
  cn(
    'rounded-lg border text-2xs transition-colors',
    on
      ? 'border-primary bg-primary-soft font-semibold text-primary'
      : 'border-border-strong bg-surface text-muted hover:border-border-hover hover:bg-primary-softer',
  );

/** One choice drawn as an icon over its name. */
function Choice({
  icon,
  label,
  on,
  onClick,
}: {
  icon: ReactNode;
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
        'flex h-13 min-w-0 flex-col items-center justify-center gap-1 px-1 [&_svg]:size-4',
        choiceClass(on),
      )}
    >
      {icon}
      <span className="max-w-full truncate">{label}</span>
    </button>
  );
}
