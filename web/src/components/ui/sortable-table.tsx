import { ChevronDown, ChevronsUpDown, ChevronUp } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useT } from '@/i18n';
import { cn } from '@/lib/utils';
import { Checkbox } from './input';

/** A column of checkboxes, « all » in the header. */
export interface Selection<T> {
  ticked: ReadonlySet<string | number>;
  onChange: (ticked: ReadonlySet<string | number>) => void;
  label: (row: T) => string;
}

export interface Column<T> {
  key: string;
  label: string;
  /** Real value used to sort (number, date string, text): never the displayed text. */
  value: (row: T) => string | number | null;
  render?: (row: T) => React.ReactNode;
  className?: string;
}

/** Every table is sortable by each column: 1st click ascending, 2nd descending, on all the rows. */
export function SortableTable<T>({
  rows,
  columns,
  rowKey,
  initialSort,
  initialDir = 1,
  onRowClick,
  onRowContextMenu,
  empty,
  selection,
}: {
  rows: T[];
  columns: Column<T>[];
  rowKey: (row: T) => string | number;
  initialSort?: string;
  initialDir?: 1 | -1;
  onRowClick?: (row: T) => void;
  onRowContextMenu?: (row: T, e: React.MouseEvent) => void;
  empty?: React.ReactNode;
  selection?: Selection<T>;
}) {
  const t = useT();
  const all = !!selection && rows.length > 0 && rows.every((r) => selection.ticked.has(rowKey(r)));
  const [sort, setSort] = useState<{ key: string; dir: 1 | -1 }>({
    key: initialSort ?? columns[0].key,
    dir: initialDir,
  });
  const sorted = useMemo(() => {
    const col = columns.find((c) => c.key === sort.key) ?? columns[0];
    return [...rows].sort((a, b) => {
      const va = col.value(a);
      const vb = col.value(b);
      if (va === vb) return 0;
      if (va === null) return 1;
      if (vb === null) return -1;
      if (typeof va === 'number' && typeof vb === 'number') return (va - vb) * sort.dir;
      return (
        String(va).localeCompare(String(vb), undefined, { sensitivity: 'base', numeric: true }) * sort.dir
      );
    });
  }, [rows, columns, sort]);
  return (
    <div className="overflow-x-auto rounded-lg border border-border bg-surface shadow-sm">
      <table className="w-full table-fixed border-collapse text-sm">
        <thead>
          <tr className="bg-band">
            {selection && (
              <th className="h-9 w-11 border-b border-border px-3 text-left">
                <Checkbox
                  aria-label={t('common.selectAll')}
                  className="block"
                  checked={all}
                  ref={(box) => {
                    if (box) box.indeterminate = selection.ticked.size > 0 && !all;
                  }}
                  onChange={() => selection.onChange(new Set(all ? [] : rows.map(rowKey)))}
                />
              </th>
            )}
            {columns.map((c) => {
              const active = sort.key === c.key;
              // The arrow of a centred column is out of the flow: the title alone is centred, like its values.
              const centred = c.className?.includes('text-center');
              const Icon = active ? (sort.dir === 1 ? ChevronUp : ChevronDown) : ChevronsUpDown;
              return (
                <th
                  key={c.key}
                  aria-sort={active ? (sort.dir === 1 ? 'ascending' : 'descending') : undefined}
                  className={cn(
                    'h-9 border-b border-border px-3 text-left text-2xs font-semibold tracking-[0.06em] text-band-foreground uppercase',
                    c.className,
                  )}
                >
                  {c.label && (
                    <button
                      type="button"
                      className="group relative inline-flex items-center gap-1 rounded-sm uppercase hover:text-foreground"
                      onClick={() =>
                        setSort((s) => ({ key: c.key, dir: s.key === c.key ? (s.dir === 1 ? -1 : 1) : 1 }))
                      }
                    >
                      {c.label}
                      <Icon
                        aria-hidden="true"
                        className={cn(
                          'size-3',
                          centred && 'absolute left-full ml-1',
                          active ? 'text-primary' : 'opacity-0 group-hover:opacity-50',
                        )}
                      />
                    </button>
                  )}
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {sorted.length === 0 && empty && (
            <tr>
              <td colSpan={columns.length + (selection ? 1 : 0)}>{empty}</td>
            </tr>
          )}
          {sorted.map((row) => (
            <tr
              key={rowKey(row)}
              className={cn(
                'group/row border-b border-border/70 transition-colors last:border-0',
                onRowClick && 'cursor-pointer hover:bg-primary-softer',
              )}
              onClick={
                // Ticking a row does not open it.
                onRowClick
                  ? (e) => !(e.target as Element).closest('[data-tick]') && onRowClick(row)
                  : undefined
              }
              onContextMenu={onRowContextMenu ? (e) => onRowContextMenu(row, e) : undefined}
            >
              {selection && (
                <td data-tick className="h-11 px-3 align-middle pointer-coarse:h-13">
                  <Checkbox
                    aria-label={t('common.select', { name: selection.label(row) })}
                    className="block"
                    checked={selection.ticked.has(rowKey(row))}
                    onChange={() => {
                      const next = new Set(selection.ticked);
                      if (!next.delete(rowKey(row))) next.add(rowKey(row));
                      selection.onChange(next);
                    }}
                  />
                </td>
              )}
              {columns.map((c) => (
                <td key={c.key} className={cn('h-11 px-3 align-middle pointer-coarse:h-13', c.className)}>
                  {c.render ? c.render(row) : c.value(row)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
