import { useQuery } from '@tanstack/react-query';
import { CalendarPlus, Clock, LayoutGrid, Pencil, Search, Table, Trash2, X } from 'lucide-react';
import { type MouseEvent, type ReactNode, useMemo, useState } from 'react';
import { AddToWeekItems, type WeekDish } from '@/components/AddToWeek';
import { countryName, Flag } from '@/components/Flag';
import { Thumb } from '@/components/RecipePhoto';
import { Button } from '@/components/ui/button';
import { Badge, EmptyState } from '@/components/ui/card';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input, Select } from '@/components/ui/input';
import { type Column, SortableTable } from '@/components/ui/sortable-table';
import { Tip } from '@/components/ui/tooltip';
import { useLang, useT } from '@/i18n';
import { api, EFFORTS, type KnownPlate, type Recipe, type Status } from '@/lib/api';
import { cn, formatDate } from '@/lib/utils';
import { type Filters, keep, NO_FILTER, TIMES } from './filters';

/** What the lists show of a recipe, a discovery or a known plate. */
export interface Dish {
  id: number;
  name: string;
  original_name: string;
  photo_url: string;
  country: string;
  status: Status;
  tags: string[];
  equipment: string[];
  minutes: number | null;
  timeDetail: { prep: number | string; cook: number | string } | null;
  effort: Recipe['effort'];
  /** null for a plate, always per person. */
  servings: number | null;
  /** null for a plate. */
  created_at: string | null;
  updated_at: string;
  week: WeekDish;
}

export const recipeDish = (r: Recipe): Dish => ({
  ...r,
  timeDetail: { prep: r.prep_minutes ?? '?', cook: r.cook_minutes ?? '?' },
  servings: r.base_servings,
  week: { name: r.name, recipe_id: r.id },
});
export const plateDish = (p: KnownPlate): Dish => ({
  ...p,
  original_name: '',
  created_at: null,
  country: '',
  timeDetail: null,
  servings: null,
  week: { name: p.name, component_ids: p.component_ids },
});

/** One reading of the recipes for the tabs « Recettes » and « Découvertes ». */
const NONE: Recipe[] = [];
export const useRecipes = (q: string): Recipe[] =>
  useQuery({
    queryKey: ['recipes', q.trim()],
    queryFn: () => api.get<Recipe[]>(`/recipes?q=${encodeURIComponent(q.trim())}`),
    placeholderData: (before) => before,
  }).data ?? NONE;

const STATUS_TONE = { again: 'success', improve: 'primary', discovery: 'neutral', failed: 'danger' } as const;

type View = 'table' | 'cards';
const VIEW_KEY = 'itadaki-dish-view';

/** Table or thumbnails, the same in every tab, kept on this device. */
function useView(): [View, (v: View) => void] {
  const [view, setView] = useState<View>(() =>
    localStorage.getItem(VIEW_KEY) === 'cards' ? 'cards' : 'table',
  );
  return [
    view,
    (v) => {
      localStorage.setItem(VIEW_KEY, v);
      setView(v);
    },
  ];
}

/** Each filter is as wide as its name: they all hold on the line of the search. */
const WIDTH: Record<keyof Filters, string> = {
  country: 'w-24',
  status: 'w-26',
  tag: 'w-24',
  equipment: 'w-32',
  minutes: 'w-34',
  effort: 'w-34',
};

const sorted = (values: string[], lang: string) =>
  [...new Set(values.filter(Boolean))].sort((a, b) => a.localeCompare(b, lang));

/** The list of a tab: search, filters that add up, table or thumbnails, « Add to my week ». */
export function DishList({
  dishes,
  statuses,
  q,
  onSearch,
  onOpen,
  onReject,
  onDelete,
  details,
  foundOn = false,
  empty,
  actions,
  footer,
}: {
  dishes: Dish[];
  /** Shown when no status is asked for. */
  statuses: Status[];
  q: string;
  onSearch: (q: string) => void;
  onOpen: (d: Dish) => void;
  /** Never proposed again. */
  onReject?: (d: Dish) => void;
  /** Gone, but may be found again. */
  onDelete?: (d: Dish) => void;
  /** One more line on a thumbnail (rating of the source page). */
  details?: (d: Dish) => ReactNode;
  /** R-DISC-15: the day each dish was found, to see those that have waited for long. */
  foundOn?: boolean;
  empty: { icon: ReactNode; text: string };
  actions?: ReactNode;
  footer?: ReactNode;
}) {
  const t = useT();
  const lang = useLang();
  const [view, setView] = useView();
  const [filters, setFilters] = useState<Filters>(NO_FILTER);
  const [menu, setMenu] = useState<{ dish: Dish; x: number; y: number } | null>(null);
  const rows = useMemo(() => dishes.filter((d) => keep(d, filters, statuses)), [dishes, filters, statuses]);
  const filtered = Object.values(filters).some(Boolean);
  const none = filtered && !rows.length ? t('filter.none') : empty.text;
  const select = (key: keyof Filters, options: { value: string; label: string }[]) =>
    (options.length > 0 || filters[key]) && (
      <Select
        key={key}
        aria-label={t(`filter.${key}`)}
        wrapperClassName={WIDTH[key]}
        className={cn(filters[key] && 'border-primary text-primary')}
        value={filters[key]}
        onChange={(e) => setFilters({ ...filters, [key]: e.target.value })}
      >
        <option value="">{t(`filter.${key}`)}</option>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </Select>
    );
  const same = (values: string[]) => sorted(values, lang).map((v) => ({ value: v, label: v }));
  const found = new Set(dishes.map((d) => d.status));
  const context = (dish: Dish) => (e: MouseEvent) => {
    e.preventDefault();
    setMenu({ dish, x: e.clientX, y: e.clientY });
  };
  const time = (d: Dish) =>
    d.minutes === null ? (
      <span className="text-subtle">—</span>
    ) : d.timeDetail ? (
      <Tip title={t('recipes.time')} label={t('recipes.timeDetail', d.timeDetail)}>
        <span>{t('recipes.minutes', { n: d.minutes })}</span>
      </Tip>
    ) : (
      t('recipes.minutes', { n: d.minutes })
    );
  const columns: Column<Dish>[] = [
    {
      key: 'name',
      label: t('recipes.name'),
      value: (d) => d.name,
      render: (d) => (
        <span className="flex min-w-0 items-center gap-2">
          <Thumb url={d.photo_url} className="size-8" />
          <Flag code={d.country} />
          <button
            type="button"
            className="truncate text-left font-medium group-hover/row:text-primary"
            onClick={(e) => {
              e.stopPropagation();
              onOpen(d);
            }}
          >
            {d.name}
          </button>
          {d.original_name && (
            <span className="hidden truncate text-xs text-muted lg:inline">{d.original_name}</span>
          )}
        </span>
      ),
    },
    {
      key: 'status',
      label: t('recipes.status'),
      value: (d) => Object.keys(STATUS_TONE).indexOf(d.status),
      className: 'w-32',
      render: (d) => <Badge tone={STATUS_TONE[d.status]}>{t(`status.${d.status}`)}</Badge>,
    },
    {
      key: 'tags',
      label: t('recipes.tags'),
      value: (d) => d.tags.join(', '),
      className: 'w-48',
      render: (d) => <span className="block truncate text-muted">{d.tags.join(', ')}</span>,
    },
    {
      key: 'equipment',
      label: t('recipes.equipment'),
      value: (d) => d.equipment.join(', '),
      className: 'w-40',
      render: (d) => <span className="block truncate text-muted">{d.equipment.join(', ')}</span>,
    },
    {
      key: 'time',
      label: t('recipes.time'),
      value: (d) => d.minutes ?? -1,
      className: 'w-24 text-right tabular',
      render: time,
    },
    {
      key: 'effort',
      label: t('recipes.effort'),
      value: (d) => (d.effort ? EFFORTS.indexOf(d.effort) : -1),
      className: 'w-24',
      render: (d) => (d.effort ? t(`effort.${d.effort}`) : <span className="text-subtle">—</span>),
    },
    ...(dishes.some((d) => d.servings !== null)
      ? [
          {
            key: 'servings',
            label: t('recipes.servings'),
            value: (d: Dish) => d.servings,
            className: 'w-28 text-right tabular',
          },
        ]
      : []),
    ...(foundOn
      ? [
          {
            key: 'found',
            label: t('disc.foundOn'),
            value: (d: Dish) => d.created_at,
            className: 'w-32 tabular text-muted',
            render: (d: Dish) => d.created_at && formatDate(d.created_at, lang),
          },
        ]
      : []),
    {
      key: 'updated',
      label: t('recipes.updated'),
      value: (d) => d.updated_at,
      className: 'w-32 tabular text-muted',
      render: (d) => formatDate(d.updated_at, lang),
    },
  ];
  return (
    <div className="flex flex-col gap-3">
      {/* One line, the height is what is missing on a wide screen; it wraps on a narrow one. */}
      <div className="flex flex-wrap items-center gap-2" data-testid="filters">
        <div className="relative min-w-40 flex-1">
          <Search
            aria-hidden="true"
            className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-subtle"
          />
          <Input
            aria-label={t('recipes.search')}
            placeholder={t('recipes.search')}
            className="truncate pl-8"
            value={q}
            onChange={(e) => onSearch(e.target.value)}
          />
        </div>
        {select(
          'country',
          sorted(
            dishes.map((d) => d.country),
            lang,
          )
            .map((c) => ({ value: c, label: countryName(c, lang) }))
            .sort((a, b) => a.label.localeCompare(b.label, lang)),
        )}
        {found.size > 1 &&
          select(
            'status',
            (Object.keys(STATUS_TONE) as Status[])
              .filter((s) => found.has(s))
              .map((s) => ({ value: s, label: t(`status.${s}`) })),
          )}
        {found.size === 1 &&
          found.has('failed') &&
          select('status', [{ value: 'failed', label: t('status.failed') }])}
        {select('tag', same(dishes.flatMap((d) => d.tags)))}
        {select('equipment', same(dishes.flatMap((d) => d.equipment)))}
        {select(
          'minutes',
          TIMES.map((n) => ({ value: String(n), label: t('filter.upTo', { n }) })),
        )}
        {select(
          'effort',
          EFFORTS.slice(0, 2).map((x) => ({ value: x, label: t(`filter.effort.${x}`) })),
        )}
        {filtered && (
          <Tip title={t('filter.clear')}>
            <Button
              size="icon"
              variant="ghost"
              className="text-primary"
              aria-label={t('filter.clear')}
              onClick={() => setFilters(NO_FILTER)}
            >
              <X />
            </Button>
          </Tip>
        )}
        <span className="px-1 text-sm whitespace-nowrap text-muted tabular" data-testid="dish-count">
          {t(rows.length === 1 ? 'filter.countOne' : 'filter.count', { n: rows.length })}
        </span>
        <div className="inline-flex [&>button+button]:-ml-px [&>button:first-child]:rounded-r-none [&>button:last-child]:rounded-l-none">
          {(['table', 'cards'] as const).map((v) => (
            <Button
              key={v}
              size="icon"
              aria-label={t(`view.${v}`)}
              aria-pressed={view === v}
              className={cn(view === v && 'bg-primary-soft text-primary')}
              onClick={() => setView(v)}
            >
              {v === 'table' ? <Table /> : <LayoutGrid />}
            </Button>
          ))}
        </div>
        {actions}
      </div>
      {view === 'table' ? (
        <SortableTable<Dish>
          rows={rows}
          rowKey={(d) => d.id}
          onRowClick={onOpen}
          onRowContextMenu={(d, e) => context(d)(e)}
          empty={<EmptyState icon={empty.icon}>{none}</EmptyState>}
          columns={columns}
        />
      ) : rows.length === 0 ? (
        <EmptyState icon={empty.icon}>{none}</EmptyState>
      ) : (
        <ul className="grid grid-cols-2 gap-4 lg:grid-cols-3 xl:grid-cols-4">
          {rows.map((d) => (
            <li
              key={d.id}
              data-testid="dish-card"
              className="flex min-w-0 flex-col overflow-hidden rounded-[20px] border border-border bg-surface"
              onContextMenu={context(d)}
            >
              <button
                type="button"
                className="flex flex-1 flex-col text-left"
                aria-label={t('disc.see', { name: d.name })}
                onClick={() => onOpen(d)}
              >
                <Thumb url={d.photo_url} className="h-36 w-full rounded-none [&_svg]:size-10" />
                <span className="flex flex-col gap-1 p-4 pb-2">
                  <span className="text-sm leading-5 font-semibold break-words">{d.name}</span>
                  {d.original_name && <span className="text-xs text-muted">{d.original_name}</span>}
                  <span className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
                    {d.country && (
                      <span className="inline-flex items-center gap-1.5">
                        <Flag code={d.country} />
                        {countryName(d.country, lang)}
                      </span>
                    )}
                    {d.minutes !== null && (
                      <span className="inline-flex items-center gap-1 tabular">
                        <Clock className="size-3.5" aria-hidden="true" />
                        {t('recipes.minutes', { n: d.minutes })}
                        {d.effort && ` · ${t(`effort.${d.effort}`)}`}
                      </span>
                    )}
                    {foundOn && d.created_at && (
                      <span className="tabular">
                        {t('disc.foundOnDate', { date: formatDate(d.created_at, lang) })}
                      </span>
                    )}
                    {details?.(d)}
                  </span>
                </span>
              </button>
              <div className="flex items-center gap-2 px-4 pb-4">
                {d.status !== 'discovery' && (
                  <Badge tone={STATUS_TONE[d.status]}>{t(`status.${d.status}`)}</Badge>
                )}
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="ml-auto text-primary"
                      aria-label={t('week.addDish', { dish: d.name })}
                    >
                      <CalendarPlus />
                      <span className="hidden sm:inline">{t('week.addShort')}</span>
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <AddToWeekItems dish={d.week} />
                  </DropdownMenuContent>
                </DropdownMenu>
                {onReject && (
                  <Button
                    size="icon-sm"
                    variant="danger-ghost"
                    aria-label={`${t('wk.reject')} ${d.name}`}
                    onClick={() => onReject(d)}
                  >
                    <X />
                  </Button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      {footer}
      {/* A right click on a dish, at the pointer. Not modal: a right click on another dish goes straight to its menu. */}
      <DropdownMenu modal={false} open={menu !== null} onOpenChange={(o) => !o && setMenu(null)}>
        <DropdownMenuTrigger asChild>
          <span
            aria-hidden="true"
            className="pointer-events-none fixed size-0"
            style={{ left: menu?.x, top: menu?.y }}
          />
        </DropdownMenuTrigger>
        {menu && (
          <DropdownMenuContent key={`${menu.x}-${menu.y}`} align="start" data-testid="dish-menu">
            <AddToWeekItems dish={menu.dish.week} />
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => onOpen(menu.dish)}>
              <Pencil aria-hidden="true" />
              {t('common.open')}
            </DropdownMenuItem>
            {onReject && (
              <DropdownMenuItem onSelect={() => onReject(menu.dish)}>
                <X aria-hidden="true" />
                {t('wk.reject')}
              </DropdownMenuItem>
            )}
            {onDelete && (
              <DropdownMenuItem className="text-danger" onSelect={() => onDelete(menu.dish)}>
                <Trash2 aria-hidden="true" />
                {t('common.delete')}
              </DropdownMenuItem>
            )}
          </DropdownMenuContent>
        )}
      </DropdownMenu>
    </div>
  );
}
