import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { type AppConfig, api, type CurrentWeek, type Meta, type ShoppingList, type Week } from './api';
import { useQueue, withQueue } from './queue';
import { addDays } from './utils';

export function useMeta() {
  return useQuery({ queryKey: ['meta'], queryFn: () => api.get<Meta>('/meta') });
}

export function useConfig() {
  return useQuery({ queryKey: ['config'], queryFn: () => api.get<AppConfig>('/config') });
}

/** R-WEEK-12 */
export const useCurrentWeek = () =>
  useQuery({ queryKey: ['current-week'], queryFn: () => api.get<CurrentWeek>('/weeks/current') });

export type Which = 'now' | 'next';

/** The two weeks of a phone and of the kitchen: the one being eaten, and the one to plan (or the one after, on the day
 * a week starts). */
export function useTwoWeeks(): { now?: string; next?: string; current?: CurrentWeek } {
  const current = useCurrentWeek().data;
  if (!current) return {};
  const { going_on: now, start_date } = current;
  return { now, next: start_date === now ? addDays(now, 7) : start_date, current };
}

/** While the engine runs, its state is read again every 2 s (R-ENG-02): a reload picks the follow-up up again. */
export const whileRunning = (q: { state: { data?: Week } }) =>
  q.state.data?.last_run?.status === 'running' || q.state.data?.engine_review.status === 'running'
    ? 2000
    : false;

/** A week that is only read, so that it can be shown without network (R-OFF-01); made the first time, like on the
 * other pages. */
export function useReadWeek(start: string | undefined, enabled = true) {
  return useQuery({
    queryKey: ['week', start],
    queryFn: async () =>
      (await api.get<Week | null>(`/weeks/by-date/${start}`)) ??
      (await api.post<Week>(`/weeks/by-date/${start}`)),
    enabled: enabled && !!start,
    refetchInterval: whileRunning,
  });
}

/** The list of a week, with what this device still has to send. */
export function useShopping(week: number | undefined) {
  const waiting = useQueue();
  const list = useQuery({
    queryKey: ['shopping', week],
    queryFn: () => api.get<ShoppingList>(`/weeks/${week}/shopping`),
    enabled: !!week,
  });
  return { ...list, data: list.data && withQueue(list.data, waiting) };
}

export function useSaveConfig() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (cfg: AppConfig) => api.put<AppConfig>('/config', cfg),
    onSuccess: (cfg) => {
      qc.setQueryData(['config'], cfg);
      qc.invalidateQueries({ queryKey: ['meta'] });
      qc.invalidateQueries({ queryKey: ['equipment-missing'] }); // R-EQUIP-05
    },
  });
}

/** The value once it has stopped changing for `ms` milliseconds. */
export function useDebounced<T>(value: T, ms: number): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return settled;
}

/** R-DIALOG-01: true once the values of a form differ from those it opened with. */
export function useChanged(values: unknown): boolean {
  const now = JSON.stringify(values);
  const first = useRef(now);
  return now !== first.current;
}
