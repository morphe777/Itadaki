import { useMemo, useState } from 'react';
import { cn } from '@/lib/utils';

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
  onRowClick,
}: {
  rows: T[];
  columns: Column<T>[];
  rowKey: (row: T) => string | number;
  initialSort?: string;
  onRowClick?: (row: T) => void;
}) {
  const [sort, setSort] = useState<{ key: string; dir: 1 | -1 }>({
    key: initialSort ?? columns[0].key,
    dir: 1,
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
    <table className="w-full table-fixed border-collapse text-sm">
      <thead>
        <tr className="border-b border-border text-left">
          {columns.map((c) => (
            <th key={c.key} className={cn('px-2 py-2 font-medium', c.className)}>
              <button
                type="button"
                className="inline-flex items-center gap-1 hover:text-primary"
                onClick={() =>
                  setSort((s) => ({ key: c.key, dir: s.key === c.key ? (s.dir === 1 ? -1 : 1) : 1 }))
                }
              >
                {c.label}
                <span aria-hidden="true" className="w-3 text-primary">
                  {sort.key === c.key ? (sort.dir === 1 ? '▲' : '▼') : ''}
                </span>
              </button>
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {sorted.map((row) => (
          <tr
            key={rowKey(row)}
            className={cn(
              'border-b border-border/60',
              onRowClick && 'cursor-pointer hover:bg-primary-soft/50',
            )}
            onClick={onRowClick ? () => onRowClick(row) : undefined}
          >
            {columns.map((c) => (
              <td key={c.key} className={cn('px-2 py-2 align-top', c.className)}>
                {c.render ? c.render(row) : c.value(row)}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
