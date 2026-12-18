import { useRef } from 'react';

let next = 0;
const newKey = () => `row-${++next}`;

/** Stable React keys for an editable list without ids: follow additions and removals by position. */
export function useRowKeys(length: number) {
  const keys = useRef<string[]>([]);
  while (keys.current.length < length) keys.current.push(newKey());
  if (keys.current.length > length) keys.current.length = length;
  return {
    keys: keys.current,
    remove: (index: number) => {
      keys.current.splice(index, 1);
    },
  };
}
